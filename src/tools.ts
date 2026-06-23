import type { YandexOcrClient } from "./client.js";
import { OcrError, ErrorCode } from "./errors.js";
import { formatResult } from "./format.js";
import { loadContent, normalizeLanguages } from "./io.js";
import { OCR_MODELS, type OcrModel, type OutputFormat } from "./types.js";

/** A single MCP tool: its declaration schema + the handler that runs it. */
export interface OcrTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** Returns the text content to surface back to the LLM. */
  run: (args: Record<string, unknown>) => Promise<string>;
}

const FORMAT_SCHEMA = {
  type: "string",
  enum: ["text", "markdown", "json"],
  default: "text",
  description:
    "Output format. 'text' (default) returns recognized plain text. 'markdown' returns the model's Markdown output when available (markdown/math-markdown models), otherwise plain text. 'json' returns the full textAnnotation (blocks/lines/words/tables/markdown).",
} as const;

const MODEL_SCHEMA = {
  type: "string",
  enum: [...OCR_MODELS],
  default: "page",
  description:
    "Recognition model. 'page' (default): single-column printed text. 'page-column-sort': multi-column text. 'handwritten': mixed handwritten + printed (ru/en). 'table': tables (ru/en). 'markdown': printed text with Markdown output. 'math-markdown': math formulas (LaTeX in Markdown).",
} as const;

const COMMON_INPUT_PROPS = {
  path: {
    type: "string",
    description:
      "Absolute or relative path to a local file to read and OCR. Provide this OR 'base64'.",
  },
  base64: {
    type: "string",
    description:
      "Base64-encoded file content. May be a data URI ('data:<mime>;base64,...'). Provide this OR 'path'.",
  },
  mimeType: {
    type: "string",
    description: "Explicit MIME type override (e.g. 'image/jpeg'). Inferred from the file when omitted.",
  },
  languages: {
    type: "array",
    items: { type: "string", enum: ["ru", "en"] },
    default: ["ru"],
    description:
      "Recognition languages (selectable). Use ['ru'], ['en'], or ['ru','en'] for mixed text. Defaults to ['ru']. This Yandex OCR endpoint does not support auto-detect.",
  },
} as const;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pickFormat(args: Record<string, unknown>): OutputFormat {
  const value = args["format"];
  if (value === undefined || value === null) return "text";
  if (value === "text" || value === "markdown" || value === "json") return value;
  throw new OcrError(
    `'format' must be one of: text, markdown, json (got '${value}').`,
    ErrorCode.InvalidInput,
  );
}

function pickModel(args: Record<string, unknown>): OcrModel {
  const value = args["model"];
  if (value === undefined || value === null) return "page";
  if (typeof value === "string" && (OCR_MODELS as readonly string[]).includes(value)) {
    return value as OcrModel;
  }
  throw new OcrError(
    `'model' must be one of: ${OCR_MODELS.join(", ")} (got '${value}').`,
    ErrorCode.InvalidInput,
  );
}

/**
 * Build the OCR tools bound to a given {@link YandexOcrClient}. Keeping tool
 * construction in one place lets the server stay thin and the tools be tested
 * in isolation.
 */
export function createOcrTools(client: YandexOcrClient): OcrTool[] {
  const recognizeTextTool: OcrTool = {
    name: "recognize_text",
    description:
      "Recognize text in an image (JPEG/PNG) or a single-page PDF using Yandex Vision OCR (synchronous). Picks the recognition model via 'model' (default 'page' for printed text; 'handwritten', 'table', 'markdown', etc.). Provide a local file 'path' or 'base64' content. For multi-page/large PDFs, use recognize_pdf instead.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        ...COMMON_INPUT_PROPS,
        model: MODEL_SCHEMA,
        format: FORMAT_SCHEMA,
      },
    },
    async run(args) {
      assertArgs(args);
      const content = await loadContent({
        path: optString(args, "path"),
        base64: optString(args, "base64"),
        mimeType: optString(args, "mimeType"),
      });
      const result = await client.recognizeText({
        contentBase64: content.contentBase64,
        mimeType: content.mimeType,
        languageCodes: normalizeLanguages(optStringArray(args, "languages")),
        model: pickModel(args),
      });
      return formatResult(result, pickFormat(args));
    },
  };

  const recognizePdfTool: OcrTool = {
    name: "recognize_pdf",
    description:
      "Recognize text in a PDF document (single or multi-page) using Yandex Vision OCR via asynchronous recognition (recognizeTextAsync + getRecognition polling). Use this for PDFs and large files. Provide a local file 'path' or 'base64' content, and pick a 'model' (default 'page').",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        ...COMMON_INPUT_PROPS,
        model: MODEL_SCHEMA,
        format: FORMAT_SCHEMA,
      },
    },
    async run(args) {
      assertArgs(args);
      const content = await loadContent({
        path: optString(args, "path"),
        base64: optString(args, "base64"),
        mimeType: optString(args, "mimeType"),
        allowed: ["application/pdf"],
      });
      const result = await client.recognizeTextAsync({
        contentBase64: content.contentBase64,
        mimeType: content.mimeType,
        languageCodes: normalizeLanguages(optStringArray(args, "languages")),
        model: pickModel(args),
      });
      return formatResult(result, pickFormat(args));
    },
  };

  return [recognizeTextTool, recognizePdfTool];
}

function assertArgs(args: unknown): asserts args is Record<string, unknown> {
  if (!isObject(args)) {
    throw new OcrError("Tool arguments must be an object.", ErrorCode.InvalidInput);
  }
}

function optString(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    throw new OcrError(`'${key}' must be a string.`, ErrorCode.InvalidInput);
  }
  return value;
}

function optStringArray(args: Record<string, unknown>, key: string): string[] | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new OcrError(`'${key}' must be an array of strings.`, ErrorCode.InvalidInput);
  }
  return value as string[];
}
