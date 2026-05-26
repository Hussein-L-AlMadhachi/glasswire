import type { HttpMethods } from '../server.js';

export function parseSizeToBytes(size?: number | string): number | undefined {
    if (size === undefined) return undefined;

    if (typeof size === "number") {
        if (!Number.isFinite(size) || size < 0) return undefined;
        return Math.floor(size);
    }

    const rawSize = size.trim().toLowerCase();
    if (rawSize.length === 0) return undefined;

    let numericPart = "";
    let unitPart = "";
    let hasDecimalPoint = false;
    let readingUnit = false;

    for (const char of rawSize) {
        const isDigit = char >= "0" && char <= "9";

        if (!readingUnit && isDigit) {
            numericPart += char;
            continue;
        }

        if (!readingUnit && char === "." && !hasDecimalPoint) {
            hasDecimalPoint = true;
            numericPart += char;
            continue;
        }

        if (char >= "a" && char <= "z") {
            readingUnit = true;
            unitPart += char;
            continue;
        }

        return undefined;
    }

    if (numericPart.length === 0 || numericPart === ".") return undefined;

    const value = Number(numericPart);
    if (!Number.isFinite(value) || value < 0) return undefined;

    if (unitPart === "" || unitPart === "b") return Math.floor(value);
    if (unitPart === "kb") return Math.floor(value * 1024);
    if (unitPart === "mb") return Math.floor(value * 1024 * 1024);
    if (unitPart === "gb") return Math.floor(value * 1024 * 1024 * 1024);

    return undefined;
}

export function parseConfiguredSizeToBytes(size: number | string | undefined, defaultSize: number | string, label: string): number {
    const selectedSize = size ?? defaultSize;
    const parsedSize = parseSizeToBytes(selectedSize);

    if (parsedSize === undefined) {
        throw new Error(`Invalid ${label}: expected a non-negative size with an optional b, kb, mb, or gb unit`);
    }

    return parsedSize;
}

export function parseContentLength(contentLength: string | string[] | undefined): number | undefined {
    if (Array.isArray(contentLength)) return undefined;

    const rawContentLength = contentLength;
    if (rawContentLength === undefined) return undefined;

    const trimmedContentLength = rawContentLength.trim();
    if (trimmedContentLength.length === 0) return undefined;

    for (const char of trimmedContentLength) {
        if (char < "0" || char > "9") return undefined;
    }

    const value = Number(trimmedContentLength);
    if (!Number.isFinite(value)) return undefined;

    return value;
}

export interface FrameworkFile {
    fieldname: string;
    originalname: string;
    encoding: string;
    mimetype: string;
    buffer: Buffer;
    size: number;
}

export interface FrameworkRequest {
    body: any;
    query: any;
    headers: Record<string, string | string[] | undefined>;
    cookies: Record<string, string>;
    file?: FrameworkFile | undefined;
    raw: any; // The original request object
}

export interface FrameworkResponse {
    status(code: number): this;
    json(data: any): void;
    raw: any; // The original response object
}

export interface FrameworkAdapterSetupOptions {
    maxBodySize?: number | string;
    maxFileSize?: number | string;
    options?: any;
}

export interface FrameworkAdapter {
    /**
     * Registers a route in the framework.
     */
    registerRoute(
        method: HttpMethods,
        path: string,
        handler: (req: FrameworkRequest, res: FrameworkResponse) => Promise<void>
    ): void;

    /**
     * Setup dependencies like body parsing, size limits, file uploads, etc.
     */
    setupDependencies(path: string, setupOptions?: FrameworkAdapterSetupOptions): void;
}
