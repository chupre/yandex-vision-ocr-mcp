import type { OcrResult, OutputFormat } from "./types.js";

/**
 * Serialize an OCR result for delivery to an LLM.
 *
 * - `text`     → `fullText`, the plain recognized text (default).
 * - `markdown` → the model's `markdown` output when available (only the
 *                `markdown` / `math-markdown` models populate it), otherwise
 *                falls back to `fullText`.
 * - `json`     → the raw page annotations (full `textAnnotation` objects with
 *                blocks/lines/words/tables/entities/markdown).
 */
export function formatResult(result: OcrResult | undefined, format: OutputFormat): string {
  if (!result) return "";

  if (format === "json") {
    const annotations = result.pages.map((p) => p.annotation);
    return JSON.stringify(annotations.length === 1 ? annotations[0] : annotations, null, 2);
  }

  if (format === "markdown") {
    return (result.markdown ?? result.fullText ?? "").trim();
  }

  return (result.fullText ?? "").trim();
}
