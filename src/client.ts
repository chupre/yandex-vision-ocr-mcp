import axios, { type AxiosInstance } from "axios";
import { OcrError, ErrorCode } from "./errors.js";
import type {
  LanguageCode,
  OcrModel,
  OcrPage,
  OcrResult,
  Operation,
  TextAnnotation,
} from "./types.js";

/** HTTP abstraction so the client can be unit-tested without a network. */
export interface Http {
  post<T>(url: string, body: unknown, config: HttpRequestConfig): Promise<HttpResponse<T>>;
  get<T>(url: string, config: HttpRequestConfig): Promise<HttpResponse<T>>;
}

export interface HttpRequestConfig {
  headers: Record<string, string>;
  timeoutMs?: number;
}

export interface HttpResponse<T> {
  status: number;
  data: T;
}

/**
 * Default {@link Http} implementation backed by axios. We do not force
 * `responseType: 'json'` because the async `getRecognition` endpoint can return
 * multiple JSON objects concatenated as a single text body; with the default
 * response type that arrives as a string we split manually.
 */
export class AxiosHttp implements Http {
  private readonly axios: AxiosInstance;

  constructor(timeoutMs = 120_000) {
    this.axios = axios.create({ timeout: timeoutMs });
  }

  async post<T>(url: string, body: unknown, config: HttpRequestConfig): Promise<HttpResponse<T>> {
    const res = await this.axios.post<T>(url, body, {
      headers: { "Content-Type": "application/json", ...config.headers },
      timeout: config.timeoutMs,
    });
    return { status: res.status, data: res.data };
  }

  async get<T>(url: string, config: HttpRequestConfig): Promise<HttpResponse<T>> {
    const res = await this.axios.get<T>(url, {
      headers: config.headers,
      timeout: config.timeoutMs,
    });
    return { status: res.status, data: res.data };
  }
}

export interface YandexOcrConfig {
  /** API key (preferred for service usage). Mutually exclusive with iamToken. */
  apiKey?: string;
  /** IAM token (short-lived). Mutually exclusive with apiKey. */
  iamToken?: string;
  /** Yandex Cloud folder ID. Sent as the `x-folder-id` header. */
  folderId?: string;
  /** Override the OCR service base URL (testing). */
  baseURL?: string;
  /** Async-poll interval for large documents (ms). */
  pollIntervalMs?: number;
  /** Max number of async-poll attempts before giving up. */
  maxPollAttempts?: number;
  /** HTTP transport (defaults to axios). */
  http?: Http;
}

export interface RecognizeInput {
  contentBase64: string;
  mimeType: string;
  languageCodes: LanguageCode[];
  /** Recognition model. Defaults to `page`. */
  model?: OcrModel;
}

const DEFAULT_BASE_URL = "https://ocr.api.cloud.yandex.net/ocr/v1";

/**
 * Yandex Vision OCR client.
 *
 * - {@link recognizeText} — synchronous recognition (images, single-page PDF).
 * - {@link recognizeTextAsync} — asynchronous recognition via `recognizeTextAsync`
 *   + `getRecognition` polling (multi-page PDFs, large files).
 */
export class YandexOcrClient {
  private readonly http: Http;
  private readonly apiKey?: string;
  private readonly iamToken?: string;
  private readonly folderId?: string;
  private readonly baseURL: string;
  private readonly pollIntervalMs: number;
  private readonly maxPollAttempts: number;

  constructor(config: YandexOcrConfig = {}) {
    this.apiKey = config.apiKey;
    this.iamToken = config.iamToken;
    this.folderId = config.folderId;
    this.baseURL = config.baseURL ?? DEFAULT_BASE_URL;
    this.pollIntervalMs = config.pollIntervalMs ?? 2000;
    this.maxPollAttempts = config.maxPollAttempts ?? 60;
    this.http = config.http ?? new AxiosHttp();
  }

  /**
   * Validate credentials lazily so the MCP server can boot and advertise tools
   * even before credentials are configured. A clear error is raised on the
   * first actual API call instead.
   *
   * `folderId` is optional: the API key already scopes requests to a folder.
   * A `x-folder-id` header is only sent when one is explicitly provided, and it
   * must match the key's folder or the API returns HTTP 400.
   */
  private ensureConfig(): void {
    if (!this.apiKey && !this.iamToken) {
      throw new OcrError(
        "Missing credentials: set YANDEX_API_KEY or YANDEX_IAM_TOKEN.",
        ErrorCode.Config,
      );
    }
    if (this.apiKey && this.iamToken) {
      throw new OcrError(
        "Provide either YANDEX_API_KEY or YANDEX_IAM_TOKEN, not both.",
        ErrorCode.Config,
      );
    }
  }

  private authHeaders(): Record<string, string> {
    const headers: Record<string, string> = {};
    if (this.folderId) headers["x-folder-id"] = this.folderId;
    if (this.apiKey) headers["Authorization"] = `Api-Key ${this.apiKey}`;
    if (this.iamToken) headers["Authorization"] = `Bearer ${this.iamToken}`;
    return headers;
  }

  /** Recognize text on an image or single-page PDF synchronously. */
  async recognizeText(input: RecognizeInput): Promise<OcrResult> {
    this.ensureConfig();
    const res = await this.send<unknown>(() =>
      this.http.post<unknown>(
        `${this.baseURL}/recognizeText`,
        toBody(input),
        { headers: this.authHeaders() },
      ),
    );
    return toResult(res.data);
  }

  /**
   * Recognize text asynchronously. Submits the document to `recognizeTextAsync`
   * and polls `getRecognition` until the result is ready. Use this for
   * multi-page PDFs and large files.
   */
  async recognizeTextAsync(input: RecognizeInput): Promise<OcrResult> {
    this.ensureConfig();
    const submit = await this.send<Operation>(() =>
      this.http.post<Operation>(
        `${this.baseURL}/recognizeTextAsync`,
        toBody(input),
        { headers: this.authHeaders() },
      ),
    );
    const operationId = (submit.data as Record<string, unknown>)?.id as string | undefined;
    if (!operationId) {
      throw new OcrError("recognizeTextAsync returned no operation id.", ErrorCode.Api);
    }
    return this.pollRecognition(operationId);
  }

  private async pollRecognition(operationId: string): Promise<OcrResult> {
    const url = `${this.baseURL}/getRecognition?operationId=${encodeURIComponent(operationId)}`;
    let lastError: unknown;
    for (let attempt = 0; attempt < this.maxPollAttempts; attempt++) {
      let outcome: PollOutcome;
      try {
        const res = await this.http.get<unknown>(url, { headers: this.authHeaders() });
        outcome = tryExtractResult(res.data);
      } catch (err) {
        // A not-yet-ready operation may 4xx transiently; keep polling.
        lastError = err;
        outcome = { status: "pending" };
      }

      if (outcome.status === "ready") return outcome.result;
      if (outcome.status === "error") {
        throw new OcrError(outcome.message, ErrorCode.Api);
      }
      await delay(this.pollIntervalMs);
    }
    throw new OcrError(
      `Timed out waiting for operation ${operationId} after ${this.maxPollAttempts} attempts.`,
      ErrorCode.Timeout,
      { cause: lastError },
    );
  }

  private async send<T>(run: () => Promise<HttpResponse<T>>): Promise<HttpResponse<T>> {
    try {
      return await run();
    } catch (err) {
      throw toOcrError(err);
    }
  }
}

type PollOutcome =
  | { status: "ready"; result: OcrResult }
  | { status: "pending" }
  | { status: "error"; message: string };

/**
 * Convert a standard MIME type into the value Yandex OCR expects. Images use an
 * uppercase format name (e.g. `JPG`); PDFs use `application/pdf`.
 *
 * Discovered from a known-good integration: the gateway rejects `image/jpeg`
 * with HTTP 400 and requires `JPG` / `PNG` / `WEBP` / `HEIC` / `HEIF`.
 */
export function toYandexMimeType(mimeType: string): string {
  const normalized = mimeType.toLowerCase();
  switch (normalized) {
    case "image/jpeg":
    case "image/jpg":
      return "JPG";
    case "image/png":
      return "PNG";
    case "image/webp":
      return "WEBP";
    case "image/heic":
      return "HEIC";
    case "image/heif":
      return "HEIF";
    case "application/pdf":
      return "application/pdf";
    default:
      return normalized;
  }
}

/** Build the JSON request body shared by `recognizeText` / `recognizeTextAsync`. */
function toBody(input: RecognizeInput): Record<string, unknown> {
  return {
    mimeType: toYandexMimeType(input.mimeType),
    languageCodes: input.languageCodes,
    model: input.model ?? "page",
    content: input.contentBase64,
  };
}

/** Build the {@link OcrResult} from a synchronous response. */
function toResult(data: unknown): OcrResult {
  const annotation = findAnnotation(data);
  if (!annotation) {
    throw new OcrError("Yandex OCR returned an empty textAnnotation.", ErrorCode.Api);
  }
  return finalize([{ page: findPage(data), annotation: withFallbackText(annotation, data) }]);
}

/**
 * Try to interpret a polling response. Returns a {@link PollOutcome}:
 *  - `ready`   — recognition finished, with the normalized result.
 *  - `pending` — not ready yet (the caller should keep polling).
 *  - `error`   — the operation failed (fatal; the caller should stop).
 *
 * Handles a string body (multiple JSON objects concatenated, as produced by
 * `getRecognition` for multi-page documents), a bare `{ textAnnotation, page }`,
 * an array of them, and an operation object (`{ done, response, error }`).
 */
function tryExtractResult(data: unknown): PollOutcome {
  if (typeof data === "string") {
    const objects = splitConcatenatedJson(data);
    if (objects.length === 0) return { status: "pending" };
    return tryExtractResult(objects);
  }

  if (Array.isArray(data)) {
    const pages = (data as unknown[])
      .map((item): OcrPage | null => {
        const annotation = findAnnotation(item);
        if (!annotation) return null;
        const page: OcrPage = { annotation: withFallbackText(annotation, item) };
        const pageNumber = findPage(item);
        if (pageNumber !== undefined) page.page = pageNumber;
        return page;
      })
      .filter((p): p is OcrPage => p !== null);
    return pages.length > 0 ? { status: "ready", result: finalize(pages) } : { status: "pending" };
  }

  if (typeof data === "object" && data !== null) {
    const obj = data as Record<string, unknown>;
    if (obj["error"] !== undefined) {
      return { status: "error", message: `OCR operation failed: ${JSON.stringify(obj["error"])}` };
    }
    // Operation-style response: `{ done, response }`.
    if ("done" in obj && !findAnnotation(obj)) {
      const op = data as Operation;
      if (op.done) {
        const inner = op.response as unknown;
        if (inner !== undefined && inner !== null) return tryExtractResult(inner);
      }
      return { status: "pending" };
    }
    // Plain recognize response: `{ textAnnotation, page }` (possibly nested under `result`).
    const annotation = findAnnotation(obj);
    if (annotation) {
      return {
        status: "ready",
        result: finalize([{ page: findPage(obj), annotation: withFallbackText(annotation, obj) }]),
      };
    }
  }
  return { status: "pending" };
}

/** Locate the `textAnnotation`, accepting both top-level and `result.textAnnotation`. */
function findAnnotation(obj: unknown): TextAnnotation | undefined {
  if (!obj || typeof obj !== "object") return undefined;
  const o = obj as Record<string, unknown>;
  if (o["textAnnotation"]) return o["textAnnotation"] as TextAnnotation;
  const result = o["result"] as Record<string, unknown> | undefined;
  if (result && typeof result === "object" && result["textAnnotation"]) {
    return result["textAnnotation"] as TextAnnotation;
  }
  return undefined;
}

/** Locate a `page` field, accepting both top-level and `result.page`. */
function findPage(obj: unknown): number | string | undefined {
  if (!obj || typeof obj !== "object") return undefined;
  const o = obj as Record<string, unknown>;
  if (o["page"] !== undefined) return o["page"] as number | string;
  const result = o["result"] as Record<string, unknown> | undefined;
  return result?.["page"] as number | string | undefined;
}

/** Inject a top-level `text` field into the annotation's `fullText` when missing. */
function withFallbackText(annotation: TextAnnotation, container: unknown): TextAnnotation {
  if (annotation.fullText && annotation.fullText.trim()) return annotation;
  if (!container || typeof container !== "object") return annotation;
  const o = container as Record<string, unknown>;
  const result = o["result"] as Record<string, unknown> | undefined;
  const direct = (result?.["text"] ?? o["text"]) as string | undefined;
  if (typeof direct === "string" && direct.trim()) {
    return { ...annotation, fullText: direct };
  }
  return annotation;
}

/** Flatten page annotations into the normalized {@link OcrResult}. */
function finalize(pages: OcrPage[]): OcrResult {
  const nonEmpty = pages.filter((p) => p.annotation);
  const fullText = nonEmpty
    .map((p) => (p.annotation.fullText ?? reconstructText(p.annotation)).trim())
    .filter((text) => text.length > 0)
    .join("\n\n");
  const markdownParts = nonEmpty
    .map((p) => p.annotation.markdown?.trim() ?? "")
    .filter((md) => md.length > 0);
  return {
    fullText,
    ...(markdownParts.length > 0 ? { markdown: markdownParts.join("\n\n") } : {}),
    pages: nonEmpty,
  };
}

/** Reconstruct plain text from blocks/lines/words when `fullText` is missing. */
function reconstructText(annotation: TextAnnotation): string {
  const lines: string[] = [];
  for (const block of annotation.blocks ?? []) {
    for (const line of block.lines ?? []) {
      const text = (line.text ?? joinWords(line.words ?? [])).trim();
      if (text) lines.push(text);
    }
    if (lines.length > 0 && lines[lines.length - 1] !== "") lines.push("");
  }
  return lines.join("\n");
}

function joinWords(words: Array<{ text?: string }>): string {
  return words.map((w) => w.text ?? "").join(" ");
}

/**
 * Parse a string body containing one or more concatenated JSON objects
 * (e.g. `{"a":1}{"b":2}`) into an array. Robust to whitespace between objects.
 */
function splitConcatenatedJson(text: string): unknown[] {
  const objects: unknown[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === "{") {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0 && start >= 0) {
        try {
          objects.push(JSON.parse(text.slice(start, i + 1)));
        } catch {
          /* ignore malformed object */
        }
        start = -1;
      }
    }
  }
  return objects;
}

/** Map axios/transport errors into a single {@link OcrError}. */
export function toOcrError(err: unknown): OcrError {
  if (err instanceof OcrError) return err;
  const anyErr = err as {
    message?: string;
    code?: string;
    response?: { status?: number; data?: unknown; statusText?: string };
  };
  const status = anyErr.response?.status;
  const data = anyErr.response?.data as
    | { message?: string; error?: { message?: string } | string }
    | undefined;
  const apiMessage = typeof data?.error === "string" ? data.error : data?.error?.message;
  const message = data?.message ?? apiMessage ?? anyErr.message ?? "Unknown error";
  if (anyErr.code === "ECONNABORTED" || anyErr.code === "ETIMEDOUT") {
    return new OcrError(message, ErrorCode.Timeout, { statusCode: status, cause: err });
  }
  if (status !== undefined && status >= 400 && status < 500) {
    return new OcrError(message, ErrorCode.Http, { statusCode: status, cause: err });
  }
  return new OcrError(message, ErrorCode.Api, { statusCode: status, cause: err });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
