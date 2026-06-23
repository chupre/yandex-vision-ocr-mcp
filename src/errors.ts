/**
 * Typed errors for the Yandex Vision OCR MCP server.
 *
 * Every recoverable failure is converted into an {@link OcrError} so that the
 * MCP layer can surface a clean `isError` tool result instead of crashing the
 * transport. The {@link ErrorCode} values map loosely to user-actionable
 * categories.
 */

export const ErrorCode = {
  Config: "config_error",
  InvalidInput: "invalid_input",
  Http: "http_error",
  Timeout: "timeout",
  Api: "api_error",
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export class OcrError extends Error {
  override readonly name = "OcrError";
  readonly code: ErrorCode;
  readonly statusCode?: number;

  constructor(message: string, code: ErrorCode, opts?: { statusCode?: number; cause?: unknown }) {
    super(message, opts?.cause !== undefined ? { cause: opts.cause } : undefined);
    this.code = code;
    if (opts?.statusCode !== undefined) this.statusCode = opts.statusCode;
  }

  /** Compact, single-line representation suitable for an MCP tool result. */
  summarize(): string {
    const status = this.statusCode ? ` [HTTP ${this.statusCode}]` : "";
    return `yandex-vision-ocr error (${this.code})${status}: ${this.message}`;
  }
}
