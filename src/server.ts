import { parseContentLength, parseSizeToBytes } from './adapters/types.js';
import type { FrameworkAdapter, FrameworkAdapterSetupOptions, FrameworkRequest, FrameworkResponse, FrameworkFile } from './adapters/types.js';

export { parseConfiguredSizeToBytes, parseContentLength } from './adapters/types.js';
export type { FrameworkAdapter, FrameworkAdapterSetupOptions, FrameworkRequest, FrameworkResponse, FrameworkFile } from './adapters/types.js';

const api_version = 2
const least_supported_client_version = "0.3.1"

export type RPCRequest = {
    method: string;
    params: any[];
    version: number;
};

export type RPCResponse = {
    success: boolean;
    data?: any;
    error?: string;
    code:number;
    noResponse?: boolean;
};

export interface Metadata {
    auth: Record<string, string | number>;
    req?: FrameworkRequest,
    res?: FrameworkResponse,
    file?: FrameworkFile | undefined;
    noResponse?: boolean;
}

function normalizeRPCRequestData(requestData: any): { success: boolean; data?: RPCRequest, error?: string } {
    const normalized = { ...requestData };
    
    if (typeof normalized.params === 'string') {
        try {
            normalized.params = JSON.parse(normalized.params);
        } catch (e) {
            return { success: false, error: "Invalid JSON in RPC params" };
        }
    }
    if (typeof normalized.version === 'string') {
        normalized.version = Number(normalized.version);
    }
    
    return { success: true, data: normalized as RPCRequest };
}



export type HttpMethods = "post" | "get" | "put" | "delete" | "patch";

export type RPCHandler = (
    auth_metadata: Metadata,
    ...params: any[]
) => any | Promise<any>;

export interface RPCLimits {
    bodySize?: number | string;
    fileSize?: number | string;
}

export interface RPCRegistrationOptions {
    limits?: RPCLimits;
}

export interface RPCAdapterSetupOptions extends FrameworkAdapterSetupOptions {
    /**
     * Disable automatic adapter.setupDependencies(...) call.
     */
    skipSetupDependencies?: boolean;
}

export type RPCHandlerObject = { 
    func: RPCHandler

    method: HttpMethods,
    validator: RPCValidator,
    options?: RPCRegistrationOptions | undefined
};


export interface ValidatorReturn {
    success: boolean;
    metadata?: Metadata;
}

export type RPCValidator = (req: FrameworkRequest, params: any[]) => ValidatorReturn;
export type RPCErrorHandler = (params: Record<string, string>) => string;

function assertValidOptionalSize(size: number | string | undefined, label: string): void {
    if (size !== undefined && parseSizeToBytes(size) === undefined) {
        throw new Error(`Invalid ${label}: expected a non-negative size with an optional b, kb, mb, or gb unit`);
    }
}

function validateRPCRegistrationOptions(options?: RPCRegistrationOptions): void {
    assertValidOptionalSize(options?.limits?.bodySize, "RPC bodySize");
    assertValidOptionalSize(options?.limits?.fileSize, "RPC fileSize");
}



export class RPCError {

    error_label: string;
    error_params: Record<string, string> = {};
    status_code: number;

    constructor(status_code: number, error_label: string, params: Record<string, string> = {} ) {
        this.error_label = error_label;
        this.error_params = params;
        this.status_code = status_code;
    }

}





export class RPC {

    private error_handlers_registry: Map<string, RPCErrorHandler> = new Map();
    public functions: Map<string, RPCHandlerObject>;
    
    private adapter?: FrameworkAdapter;
    private path?: string;

    constructor() {
        this.functions = new Map();
    }

    public setAdapter(adapter: FrameworkAdapter, path: string) {
        this.adapter = adapter;
        this.path = path;

        // Register any functions that were added before the app was set
        for (const [rpc_name, handler_object] of this.functions.entries()) {
            this.registerRoute(handler_object.method, rpc_name);
        }
    }

    private registerRoute(method: HttpMethods, rpc_name: string) {
        if (!this.adapter || !this.path) return;

        this.adapter.registerRoute(method, `${this.path}/${rpc_name}`, async (req: FrameworkRequest, res: FrameworkResponse) => {
            try {
                let requestData: RPCRequest = { ...(req.body || {}) };

                // Handle GET request where body is typically empty
                if (method === 'get' && Object.keys(requestData).length === 0) {
                    requestData = { ...(req.query as any) };
                    requestData.method = rpc_name;
                    const normResult = normalizeRPCRequestData(requestData);
                    if (!normResult.success || !normResult.data) {
                        return res.status(400).json({ error: normResult.error });
                    }
                    requestData = normResult.data;
                    if (!requestData.params) requestData.params = [];
                    if (!requestData.version) requestData.version = 0;
                } else {
                    requestData.method = rpc_name;
                    const normResult = normalizeRPCRequestData(requestData);
                    if (!normResult.success || !normResult.data) {
                        return res.status(400).json({ error: normResult.error });
                    }
                    requestData = normResult.data;
                }

                if (!requestData || Object.keys(requestData).length === 0) {
                    res.status(400).json({ error: "Invalid request data" });
                    return;
                }

                if (requestData.version !== api_version) {
                    res.status(400).json({
                        error: `Invalid API version: make sure you are using the version of the client >= ${least_supported_client_version}`
                    });
                    return;
                }

                const result: RPCResponse = await this.handler(requestData, req, res);
                if (result.noResponse) return;
                res.status(result.code).json(result);

            } catch (error) {
                res.status(500).json({ error: `Internal server error 500` });
            }
        });
    }



    // users fire RPC errors and give them labels and params
    public async handleError( label:string , error_handler:RPCErrorHandler ) {
        this.error_handlers_registry.set(label, error_handler);
    }



    public async handler(requestData: RPCRequest, req: FrameworkRequest, res: FrameworkResponse): Promise<RPCResponse> {

        const methodName = requestData.method;
        const params = requestData.params;

        if (!methodName) {
            return {
                success: false,
                code: 400,
                error: 'bad request: the request need to have "method" and "params"'
            };
        }

        if (typeof methodName !== 'string') {
            return {
                success: false,
                code: 404,
                error: "bad request: RPC function doesn't exist"
            };
        }

        if (params && !Array.isArray(params)) {
            return {
                success: false,
                error: "bad request: RPC params should be a list",
                code: 400
            };
        }

        // obtaining RPC method from lookup
        const functionHandler = this.functions.get(methodName);
        if (!functionHandler) {
            return {
                success: false,
                error: `RPC function '${methodName}' not found`,
                code: 400
            };
        }

        const bodyLimitBytes = parseSizeToBytes(functionHandler.options?.limits?.bodySize);
        if (bodyLimitBytes !== undefined) {
            const contentLength = req.headers?.["content-length"];
            const parsedContentLength = parseContentLength(contentLength);

            if (contentLength !== undefined && parsedContentLength === undefined) {
                return {
                    success: false,
                    error: "Invalid Content-Length header",
                    code: 400
                };
            }

            const requestBodySize = Buffer.byteLength(JSON.stringify(req.body || {}), "utf8");

            if (requestBodySize > bodyLimitBytes) {
                return {
                    success: false,
                    error: "Payload Too Large: Request body exceeds the RPC limit",
                    code: 413
                };
            }
        }

        const fileLimitBytes = parseSizeToBytes(functionHandler.options?.limits?.fileSize);
        if (fileLimitBytes !== undefined && req.file && req.file.size > fileLimitBytes) {
            return {
                success: false,
                error: "Payload Too Large: Uploaded file exceeds the RPC limit",
                code: 413
            };
        }

        // running auth validator that is specified by the user
        const validation = functionHandler.validator(req, params || []);
        if (validation.success === false) {
            return {
                success: false,
                error: "authorization failed",
                code: 403
           };
        }

        // passing requests to metadata
        const metadata = validation.metadata || { auth: {} };
        metadata.req = req;
        metadata.res = res;
        if (req.file) {
            metadata.file = req.file;
        }

        // RPC call
        try {
            const result = await functionHandler.func(metadata, ...(params || []));

            return {
                success: true,
                data: result,
                code: 200,
                noResponse: metadata.noResponse === true
            };

        } catch (error) {
            if (error instanceof RPCError) {
                
                const error_handler = this.error_handlers_registry.get(error.error_label);
                if ( !error_handler ) {
                    console.error(`unhandled exception for label "${error.error_label}"`);

                    return {
                        success: false,
                        error: "Error 500: operation failed",
                        code: 500,
                        noResponse: metadata.noResponse === true
                    };
                }
                const error_msg = error_handler( error.error_params );

                return {
                    success: false,
                    error: error_msg,
                    code: error.status_code,
                    noResponse: metadata.noResponse === true
                };

            } else {
                console.error(error);
                
                return {
                    success: false,
                    error: "Error 500: operation failed",
                    code: 500,
                    noResponse: metadata.noResponse === true
                };
            }
        }

    }



    public dump(): string[] {
        return Array.from(this.functions.keys());
    }



    public add(
        functionHandler: RPCHandler,
        validator:RPCValidator,
        optional_name: string | null = null,
        options?: RPCRegistrationOptions
    ): void {
        validateRPCRegistrationOptions(options);

        let func_name;

        if (optional_name) {
            func_name = optional_name;
        } else {
            func_name = functionHandler.name;
        }

        const handler_object : RPCHandlerObject = {
            method: "post",
            func : functionHandler,
            validator: validator,
            options
        }

        if (!func_name) {
            throw new Error('Function must have a name');
        }
        this.functions.set(func_name, handler_object);
        this.registerRoute("post", func_name);
    }



    public addRPC(
        method: HttpMethods,
        functionHandler: RPCHandler,
        validator:RPCValidator,
        optional_name: string | null = null,
        options?: RPCRegistrationOptions
    ) {
        validateRPCRegistrationOptions(options);

        let func_name;

        if (optional_name) {
            func_name = optional_name;
        } else {
            func_name = functionHandler.name;
        }

        const handler_object : RPCHandlerObject = {
            method: method,
            func : functionHandler,
            validator: validator,
            options
        }

        if (!func_name) {
            throw new Error('Function must have a name');
        }
        this.functions.set(func_name, handler_object);
        this.registerRoute(method, func_name);
    }

}





export function createRPC(
    adapter: FrameworkAdapter,
    path: string,
    setupOptions: RPCAdapterSetupOptions = {}
): RPC {
    const rpc = new RPC();
    if (!setupOptions.skipSetupDependencies) {
        adapter.setupDependencies(path, setupOptions);
    }
    rpc.setAdapter(adapter, path);

    adapter.registerRoute('post', `${path}/call`, async (req: FrameworkRequest, res: FrameworkResponse) => {

        try {
            let requestData: RPCRequest = { ...(req.body || {}) } as RPCRequest;

            const normResult = normalizeRPCRequestData(requestData);
            if (!normResult.success || !normResult.data) {
                console.error('Invalid JSON in request body');
                return res.status(400).json({ error: normResult.error });
            }
            requestData = normResult.data;

            if (!requestData || Object.keys(requestData).length === 0) {
                return res.status(400).json({ error: "Invalid request data" });
            }

            if (requestData.version !== api_version) {
                return res.status(400).json({
                    error: `Invalid API version: make sure you are using the version of the client >= ${least_supported_client_version}`
                });
            }

            const result: RPCResponse = await rpc.handler(requestData, req, res);
            if (result.noResponse) return;
            res.status(result.code).json(result);

        } catch (error) {
            res.status(500).json({ error: `Internal server error 500` });
        }

    });

    return rpc;
}

