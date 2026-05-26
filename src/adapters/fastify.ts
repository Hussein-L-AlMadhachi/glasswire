import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import fastifyMultipart from '@fastify/multipart';
import fastifyCookie from '@fastify/cookie';
import type { HttpMethods } from '../server.js';
import { parseConfiguredSizeToBytes, parseContentLength } from './types.js';
import type { FrameworkAdapter, FrameworkAdapterSetupOptions, FrameworkRequest, FrameworkResponse } from './types.js';

export class FastifyAdapter implements FrameworkAdapter {
    private app: FastifyInstance;

    constructor(app: FastifyInstance) {
        this.app = app;
    }

    public setupDependencies(path: string, setupOptions: FrameworkAdapterSetupOptions = {}): void {
        const app = this.app;
        const multipart_options = setupOptions.options;

        const bodyLimitBytes = parseConfiguredSizeToBytes(setupOptions.maxBodySize, "1mb", "maxBodySize");
        const fileLimitBytes = parseConfiguredSizeToBytes(setupOptions.maxFileSize, "1mb", "maxFileSize");

        if (!app.hasDecorator('enders-sync-dependencies-loaded')) {
            app.register(fastifyCookie);
            app.decorate('enders-sync-dependencies-loaded', true);
        }

        app.register(fastifyMultipart, {
            ...multipart_options,
            limits: {
                ...(multipart_options?.limits || {}),
                fieldSize: bodyLimitBytes,
                fileSize: fileLimitBytes
            },
            attachFieldsToBody: true
        });

        app.addHook('preValidation', async (req, reply) => {
            const contentLength = req.headers['content-length'];

            if (!req.url.startsWith(path)) return;

            const parsedContentLength = parseContentLength(contentLength);
            const contentType = req.headers['content-type'];
            const isMultipart = typeof contentType === "string" && contentType.toLowerCase().startsWith("multipart/form-data");

            if (contentLength !== undefined && parsedContentLength === undefined) {
                reply.status(400).send({ error: "Bad Request: Invalid Content-Length header" });
                return reply;
            }

            if (!isMultipart && parsedContentLength !== undefined && parsedContentLength > bodyLimitBytes) {
                reply.status(413).send({ error: "Payload Too Large: Request body exceeds the configured limit" });
                return reply;
            }
        });
    }

    public registerRoute(
        method: HttpMethods,
        path: string,
        handler: (req: FrameworkRequest, res: FrameworkResponse) => Promise<void>
    ): void {
        this.app[method](path, async (req: FastifyRequest, reply: FastifyReply) => {
            let body = req.body;
            let file: any = undefined;
            let mappedFile: import('./types.js').FrameworkFile | undefined = undefined;

            if (body && typeof body === 'object') {
                const fileField = (body as any).file;
                if (fileField && Array.isArray(fileField) && fileField.length > 0) {
                    file = fileField[0];
                } else if (fileField) {
                    file = fileField;
                }

                if (file) {
                    let fileBuffer: Buffer | undefined = undefined;

                    if (Buffer.isBuffer(file.value)) {
                        fileBuffer = file.value;
                    } else if (typeof file.toBuffer === "function") {
                        fileBuffer = await file.toBuffer();
                    } else if (Buffer.isBuffer(file.buffer)) {
                        fileBuffer = file.buffer;
                    }

                    if (!fileBuffer) {
                        reply.status(400).send({ error: "Invalid uploaded file" });
                        return;
                    }

                    mappedFile = {
                        fieldname: file.fieldname || 'file',
                        originalname: file.filename || 'unknown',
                        encoding: file.encoding || '7bit',
                        mimetype: file.mimetype || 'application/octet-stream',
                        buffer: fileBuffer,
                        size: fileBuffer.length
                    };
                }

                const newBody: any = {};
                for (const key of Object.keys(body as any)) {
                    if (key !== 'file') {
                        const val = (body as any)[key];
                        newBody[key] = val && typeof val === 'object' && 'value' in val ? val.value : val;
                    }
                }
                body = newBody;
            }

            const frameworkReq: FrameworkRequest = {
                body: body,
                query: req.query,
                headers: req.headers as Record<string, string | string[] | undefined>,
                cookies: (req.cookies as Record<string, string>) || {},
                file: mappedFile,
                raw: req
            };

            const frameworkRes: FrameworkResponse = {
                status: (code: number) => {
                    reply.status(code);
                    return frameworkRes;
                },
                json: (data: any) => {
                    reply.send(data);
                },
                raw: reply
            };

            await handler(frameworkReq, frameworkRes);
        });
    }
}
