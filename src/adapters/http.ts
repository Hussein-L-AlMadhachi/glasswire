import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { parse as parseQueryString } from 'node:querystring';
import type { HttpMethods } from '../server.js';

import busboy from 'busboy';
import { parseConfiguredSizeToBytes, parseContentLength } from './types.js';
import type { FrameworkAdapter, FrameworkAdapterSetupOptions, FrameworkRequest, FrameworkResponse } from './types.js';

type RouteHandler = (req: FrameworkRequest, res: FrameworkResponse) => Promise<void>;

interface Route {
    handler: RouteHandler;
    bodyLimitBytes: number;
    fileLimitBytes: number;
}

interface SetupConfig {
    path: string;
    bodyLimitBytes: number;
    fileLimitBytes: number;
}

class HttpAdapterError extends Error {
    statusCode: number;

    constructor(statusCode: number, message: string) {
        super(message);
        this.statusCode = statusCode;
    }
}

const defaultBodyLimitBytes = parseConfiguredSizeToBytes(undefined, "1mb", "maxBodySize");
const defaultFileLimitBytes = parseConfiguredSizeToBytes(undefined, "1mb", "maxFileSize");

function routeKey(method: string, path: string): string {
    return method + " " + path;
}

function matchesPrefix(path: string, prefix: string): boolean {
    if (prefix === "" || prefix === "/") return true;
    if (path === prefix) return true;
    return path.startsWith(prefix.endsWith("/") ? prefix : prefix + "/");
}

function headerValue(value: string | string[] | undefined): string | undefined {
    if (Array.isArray(value)) return value[0];
    return value;
}

function decodeCookieValue(value: string): string {
    if (value.indexOf("%") === -1) return value;

    try {
        return decodeURIComponent(value);
    } catch {
        return value;
    }
}

function parseCookies(cookieHeader: string | string[] | undefined): Record<string, string> {
    const cookies: Record<string, string> = Object.create(null);

    if (Array.isArray(cookieHeader)) {
        for (const header of cookieHeader) parseCookieHeader(header, cookies);
        return cookies;
    }

    if (cookieHeader) parseCookieHeader(cookieHeader, cookies);
    return cookies;
}

function parseCookieHeader(cookieHeader: string, cookies: Record<string, string>): void {
    let start = 0;

    while (start < cookieHeader.length) {
        const equalsIndex = cookieHeader.indexOf("=", start);
        if (equalsIndex === -1) return;

        const semicolonIndex = cookieHeader.indexOf(";", equalsIndex + 1);
        const end = semicolonIndex === -1 ? cookieHeader.length : semicolonIndex;
        const name = cookieHeader.slice(start, equalsIndex).trim();

        if (name.length > 0) {
            cookies[name] = decodeCookieValue(cookieHeader.slice(equalsIndex + 1, end).trim());
        }

        start = end + 1;
        while (cookieHeader.charCodeAt(start) === 32) start++;
    }
}

function contentTypeMatches(contentType: string | undefined, expected: string): boolean {
    if (!contentType) return false;

    const separatorIndex = contentType.indexOf(";");
    const mediaType = separatorIndex === -1 ? contentType : contentType.slice(0, separatorIndex);
    return mediaType.trim().toLowerCase() === expected;
}

function isJsonContent(contentType: string | undefined): boolean {
    if (!contentType) return false;

    const separatorIndex = contentType.indexOf(";");
    const mediaType = (separatorIndex === -1 ? contentType : contentType.slice(0, separatorIndex)).trim().toLowerCase();
    return mediaType === "application/json" || mediaType.endsWith("+json");
}

function sendJson(res: ServerResponse, data: any): void {
    if (!res.getHeader("content-type")) {
        res.setHeader("content-type", "application/json; charset=utf-8");
    }

    const payload = JSON.stringify(data) ?? "null";
    res.end(payload);
}

function sendError(res: ServerResponse, statusCode: number, error: string): void {
    res.statusCode = statusCode;
    sendJson(res, { error });
}

function createFrameworkResponse(res: ServerResponse): FrameworkResponse {
    const frameworkRes: FrameworkResponse = {
        status: (code: number) => {
            res.statusCode = code;
            return frameworkRes;
        },
        json: (data: any) => sendJson(res, data),
        raw: res
    };

    return frameworkRes;
}

async function readBody(req: IncomingMessage, limitBytes: number, isMultipart: boolean): Promise<Buffer> {
    const contentLength = req.headers["content-length"];
    const parsedContentLength = parseContentLength(contentLength);

    if (contentLength !== undefined && parsedContentLength === undefined) {
        throw new HttpAdapterError(400, "Bad Request: Invalid Content-Length header");
    }

    if (parsedContentLength === 0) return Buffer.alloc(0);

    if (!isMultipart && parsedContentLength !== undefined && parsedContentLength > limitBytes) {
        throw new HttpAdapterError(413, "Payload Too Large: Request body exceeds the configured limit");
    }

    if (parsedContentLength === undefined && req.headers["transfer-encoding"] === undefined) {
        return Buffer.alloc(0);
    }

    return new Promise<Buffer>((resolve, reject) => {
        const chunks: Buffer[] = [];
        let receivedBytes = 0;
        let finished = false;

        const fail = (error: Error) => {
            if (finished) return;
            finished = true;
            reject(error);
        };

        req.on("data", (chunk: Buffer) => {
            receivedBytes += chunk.length;

            if (!isMultipart && receivedBytes > limitBytes) {
                fail(new HttpAdapterError(413, "Payload Too Large: Request body exceeds the configured limit"));
                return;
            }

            chunks.push(chunk);
        });

        req.on("end", () => {
            if (finished) return;
            finished = true;
            resolve(chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks, receivedBytes));
        });

        req.on("error", (error) => {
            if (finished) return;
            finished = true;
            reject(error);
        });
    });
}

async function parseBody(req: IncomingMessage, limitBytes: number, fileLimitBytes: number): 
    Promise<{ body: any, file?: import('./types.js').FrameworkFile }> {

    const contentType = headerValue(req.headers["content-type"]);
    const isMultipart = contentTypeMatches(contentType, "multipart/form-data");
    
    if (isMultipart) {
        return new Promise((resolve, reject) => {
            let bb;
            try {
                bb = busboy({
                    headers: req.headers,
                    limits: {
                        fieldSize: limitBytes,
                        fileSize: fileLimitBytes
                    }
                });
            } catch (err) {
                reject(new HttpAdapterError(400, "Bad Request: Invalid multipart payload"));
                return;
            }

            const body: any = {};
            let file: import('./types.js').FrameworkFile | undefined;
            let finished = false;

            const fail = (error: Error) => {
                if (finished) return;
                finished = true;
                reject(error);
                req.destroy();
            };

            bb.on('field', (name: string, val: any) => {
                body[name] = val;
            });

            bb.on('file', (name: string, fileStream: any, info: any) => {
                const chunks: Buffer[] = [];
                let fileBytes = 0;

                fileStream.on('data', (data: Buffer) => {
                    fileBytes += data.length;
                    chunks.push(data);
                });

                fileStream.on('end', () => {
                    if (!file) {
                        file = {
                            fieldname: name,
                            originalname: info.filename,
                            encoding: info.encoding,
                            mimetype: info.mimeType,
                            buffer: Buffer.concat(chunks, fileBytes),
                            size: fileBytes
                        };
                    }
                });
            });

            bb.on('finish', () => {
                if (finished) return;
                finished = true;
                if (file) {
                    resolve({ body, file });
                } else {
                    resolve({ body });
                }
            });

            bb.on('error', fail);
            req.pipe(bb);
        });
    }

    const rawBody = await readBody(req, limitBytes, isMultipart);
    if (rawBody.length === 0) return { body: {} };

    if (isJsonContent(contentType)) {
        try {
            return { body: JSON.parse(rawBody.toString("utf8")) };
        } catch {
            throw new HttpAdapterError(400, "Bad Request: Invalid JSON body");
        }
    }

    if (contentTypeMatches(contentType, "application/x-www-form-urlencoded")) {
        return { body: parseQueryString(rawBody.toString("utf8")) };
    }

    return { body: rawBody };
}

export class NodeHttpAdapter implements FrameworkAdapter {
    private readonly routes = new Map<string, Route>();
    private readonly setupConfigs: SetupConfig[] = [];

    public readonly handler = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
        const rawUrl = req.url || "/";
        const queryIndex = rawUrl.indexOf("?");
        const path = queryIndex === -1 ? rawUrl : rawUrl.slice(0, queryIndex);
        const method = (req.method || "").toLowerCase();
        const route = this.routes.get(routeKey(method, path));

        if (!route) {
            sendError(res, 404, "Not Found");
            return;
        }

        try {
            const { body, file } = await parseBody(req, route.bodyLimitBytes, route.fileLimitBytes);
            const query = queryIndex === -1 || queryIndex === rawUrl.length - 1
                ? {}
                : parseQueryString(rawUrl.slice(queryIndex + 1));
            const frameworkReq: FrameworkRequest = {
                body,
                query,
                headers: req.headers,
                cookies: parseCookies(req.headers.cookie),
                file,
                raw: req
            };

            await route.handler(frameworkReq, createFrameworkResponse(res));
        } catch (error) {
            if (res.headersSent) return;

            if (error instanceof HttpAdapterError) {
                sendError(res, error.statusCode, error.message);
                if (error.statusCode === 413) req.destroy();
                return;
            }

            sendError(res, 500, "Internal server error 500");
        }
    };

    constructor(server?: Server) {
        if (server) server.on("request", this.handler);
    }

    public setupDependencies(path: string, setupOptions: FrameworkAdapterSetupOptions = {}): void {
        this.setupConfigs.push({
            path,
            bodyLimitBytes: parseConfiguredSizeToBytes(setupOptions.maxBodySize, "1mb", "maxBodySize"),
            fileLimitBytes: parseConfiguredSizeToBytes(setupOptions.maxFileSize, "1mb", "maxFileSize")
        });
    }

    public registerRoute(method: HttpMethods, path: string, handler: RouteHandler): void {
        this.routes.set(routeKey(method, path), {
            handler,
            bodyLimitBytes: this.limitForPath(path, 'bodyLimitBytes', defaultBodyLimitBytes),
            fileLimitBytes: this.limitForPath(path, 'fileLimitBytes', defaultFileLimitBytes)
        });
    }

    private limitForPath(path: string, key: 'bodyLimitBytes' | 'fileLimitBytes', defaultLimit: number): number {
        let limitBytes = defaultLimit;
        let matchedPrefixLength = -1;

        for (const config of this.setupConfigs) {
            if (config.path.length > matchedPrefixLength && matchesPrefix(path, config.path)) {
                limitBytes = config[key];
                matchedPrefixLength = config.path.length;
            }
        }

        return limitBytes;
    }
}
