import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { OcrError, ErrorCode } from "./errors.js";

/**
 * Supported input MIME types. The Yandex OCR gateway accepts JPEG, PNG, WEBP,
 * HEIC, HEIF (images) and PDF. BMP/TIFF are not supported by the service.
 */
export const SUPPORTED_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "application/pdf",
] as const;

export type SupportedMimeType = (typeof SUPPORTED_MIME_TYPES)[number];

const EXT_TO_MIME: Record<string, SupportedMimeType> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".pdf": "application/pdf",
};

const MAGIC: Array<{ bytes: number[]; mime: SupportedMimeType }> = [
  { bytes: [0xff, 0xd8, 0xff], mime: "image/jpeg" },
  { bytes: [0x89, 0x50, 0x4e, 0x47], mime: "image/png" },
  { bytes: [0x25, 0x50, 0x44, 0x46], mime: "application/pdf" }, // %PDF
  { bytes: [0x52, 0x49, 0x46, 0x46], mime: "image/webp" }, // RIFF....WEBP
];

/** Detect a MIME type from file content (magic bytes), falling back to extension. */
export function inferMimeType(filename: string, buffer?: Buffer): SupportedMimeType | undefined {
  if (buffer) {
    for (const candidate of MAGIC) {
      if (candidate.bytes.every((b, i) => buffer[i] === b)) {
        return candidate.mime;
      }
    }
  }
  const ext = extname(filename).toLowerCase();
  return EXT_TO_MIME[ext];
}

/** Parse a data-URI (`data:<mime>;base64,....`) into its parts, if applicable. */
function parseDataUri(value: string): { mime: string; base64: string } | undefined {
  const match = /^data:([\w./+-]+);base64,(.+)$/s.exec(value.trim());
  if (!match || !match[1] || !match[2]) return undefined;
  return { mime: match[1], base64: match[2] };
}

export interface LoadContentInput {
  /** Path to a local file. */
  path?: string;
  /** Raw base64 content, optionally a `data:` URI. */
  base64?: string;
  /** Explicit MIME type override. */
  mimeType?: string;
  /** Restrict to a subset of MIME types (e.g. only PDFs). */
  allowed?: readonly SupportedMimeType[];
}

export interface LoadedContent {
  contentBase64: string;
  mimeType: SupportedMimeType;
  /** Best-effort file name (for nicer error messages). */
  name: string;
}

/**
 * Resolve an LLM-supplied input into base64 content + a validated MIME type.
 *
 * Exactly one of `path` or `base64` must be provided. When `path` is used the
 * file is read from disk and its type is inferred; when `base64` is used the
 * caller may pass an explicit `mimeType` (or a `data:` URI).
 */
export async function loadContent(input: LoadContentInput): Promise<LoadedContent> {
  const { path, base64, mimeType, allowed } = input;

  if (!path && !base64) {
    throw new OcrError(
      "Provide either 'path' (local file) or 'base64' (base64-encoded content).",
      ErrorCode.InvalidInput,
    );
  }
  if (path && base64) {
    throw new OcrError(
      "Provide 'path' OR 'base64', not both.",
      ErrorCode.InvalidInput,
    );
  }

  if (path) {
    let buffer: Buffer;
    try {
      buffer = await readFile(path);
    } catch (err) {
      throw new OcrError(
        `Could not read file: ${path}`,
        ErrorCode.InvalidInput,
        { cause: err },
      );
    }
    if (buffer.length === 0) {
      throw new OcrError(`File is empty: ${path}`, ErrorCode.InvalidInput);
    }
    const inferred = inferMimeType(path, mimeType ? undefined : buffer) ?? inferMimeType(path);
    const resolved = (mimeType ?? inferred) as SupportedMimeType;
    return finalize(path, buffer.toString("base64"), resolved, allowed);
  }

  // base64 branch
  const trimmed = (base64 ?? "").trim();
  if (trimmed.length === 0) {
    throw new OcrError("'base64' is empty.", ErrorCode.InvalidInput);
  }
  const dataUri = parseDataUri(trimmed);
  const raw = dataUri?.base64 ?? trimmed;
  const resolved = (mimeType ?? dataUri?.mime) as SupportedMimeType | undefined;
  return finalize("inline-content", raw, resolved, allowed);
}

function finalize(
  name: string,
  contentBase64: string,
  mimeType: SupportedMimeType | undefined,
  allowed?: readonly SupportedMimeType[],
): LoadedContent {
  if (!mimeType) {
    throw new OcrError(
      "Could not determine the MIME type. Pass 'mimeType' explicitly.",
      ErrorCode.InvalidInput,
    );
  }
  if (!SUPPORTED_MIME_TYPES.includes(mimeType)) {
    throw new OcrError(
      `Unsupported MIME type '${mimeType}'. Supported: ${SUPPORTED_MIME_TYPES.join(", ")}.`,
      ErrorCode.InvalidInput,
    );
  }
  if (allowed && !allowed.includes(mimeType)) {
    throw new OcrError(
      `Expected ${allowed.join(" or ")} but got '${mimeType}'.`,
      ErrorCode.InvalidInput,
    );
  }
  return { contentBase64, mimeType, name };
}

/** Default language used when none is provided. */
export const DEFAULT_LANGUAGE = "ru";

/**
 * Normalize the `languages` argument to an array of language codes.
 *
 * The Yandex OCR REST gateway requires explicit ISO 639-1 codes and does NOT
 * accept `*` (auto-detect). `*` is therefore mapped to the default language so
 * callers that request auto-detection still get a working request.
 */
export function normalizeLanguages(languages?: string | string[]): string[] {
  const toCodes = (arr: string[]): string[] =>
    arr.map((l) => l.trim().toLowerCase()).filter((l) => l && l !== "*");

  if (!languages) return [DEFAULT_LANGUAGE];
  const arr = Array.isArray(languages) ? languages : [languages];
  const codes = toCodes(arr);
  return codes.length > 0 ? codes : [DEFAULT_LANGUAGE];
}
