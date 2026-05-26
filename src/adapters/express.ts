import express, { type Request, type Response, type NextFunction, type Express } from 'express';
import multer from 'multer';
import * as cookie from 'cookie';
import type { HttpMethods } from '../server.js';
import { parseConfiguredSizeToBytes, parseContentLength } from './types.js';
import type { FrameworkAdapter, FrameworkAdapterSetupOptions, FrameworkRequest, FrameworkResponse } from './types.js';

export class ExpressAdapter implements FrameworkAdapter {
    private app: Express;

    constructor(app: Express) {
        this.app = app;
    }

    public setupDependencies(path: string, setupOptions: FrameworkAdapterSetupOptions = {}): void {
        const app = this.app;
        const maxBodySize = setupOptions.maxBodySize ?? "1mb";
        const multer_options = setupOptions.options as multer.Options | undefined;

        const cookieParser = (req: Request, _res: Response, next: NextFunction) => {
            const raw_cookies = req.headers.cookie;
            if (!raw_cookies) {
                next();
                return;
            }
            req.cookies = cookie.parse(raw_cookies) || {};
            next();
        };

        if (!app.get("enders-sync-dependencies-loaded")) {
            app.use(cookieParser);
            app.set("enders-sync-dependencies-loaded", true);
        }

        const bodyLimitBytes = parseConfiguredSizeToBytes(setupOptions.maxBodySize, "1mb", "maxBodySize");
        const fileLimitBytes = parseConfiguredSizeToBytes(setupOptions.maxFileSize, "1mb", "maxFileSize");

        // Fast-fail optimization: Check size before parsing
        app.use(path, (req: Request, res: Response, next: NextFunction) => {
            const contentLength = req.headers['content-length'];
            const parsedContentLength = parseContentLength(contentLength);
            const contentType = req.headers['content-type'];
            const isMultipart = typeof contentType === "string" && contentType.toLowerCase().startsWith("multipart/form-data");
            
            if (contentLength !== undefined && parsedContentLength === undefined) {
                const err = new Error("Bad Request: Invalid Content-Length header") as any;
                err.status = 400;
                err.statusCode = 400;
                return next(err);
            }

            if (!isMultipart && parsedContentLength !== undefined && parsedContentLength > bodyLimitBytes) {
                const err = new Error("Payload Too Large: Request body exceeds the configured limit") as any;
                err.status = 413;
                err.statusCode = 413;
                return next(err);
            }
            next();
        });
        
        // Automatically parse JSON for the RPC routes with the limit
        app.use(path, express.json({ limit: maxBodySize }));
        app.use(path, express.urlencoded({ limit: maxBodySize, extended: true }));

        // Support multipart/form-data for file uploads
        const upload = multer({
            ...multer_options,
            limits: {
                ...(multer_options?.limits || {}),
                fieldSize: bodyLimitBytes,
                fileSize: fileLimitBytes
            }
        });
        app.use(path, upload.single("file"));
    }

    public registerRoute(
        method: HttpMethods,
        path: string,
        handler: (req: FrameworkRequest, res: FrameworkResponse) => Promise<void>
    ): void {
        (this.app as any)[method](path, async (req: Request, res: Response) => {
            let mappedFile: import('./types.js').FrameworkFile | undefined = undefined;
            if (req.file) {
                mappedFile = {
                    fieldname: req.file.fieldname,
                    originalname: req.file.originalname,
                    encoding: req.file.encoding,
                    mimetype: req.file.mimetype,
                    buffer: req.file.buffer,
                    size: req.file.size
                };
            }

            const frameworkReq: FrameworkRequest = {
                body: req.body,
                query: req.query,
                headers: req.headers,
                cookies: req.cookies || {},
                file: mappedFile,
                raw: req
            };

            const frameworkRes: FrameworkResponse = {
                status: (code: number) => {
                    res.status(code);
                    return frameworkRes;
                },
                json: (data: any) => res.json(data),
                raw: res
            };

            await handler(frameworkReq, frameworkRes);
        });
    }
}
