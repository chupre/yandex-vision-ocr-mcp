/**
 * Type definitions for the Yandex Vision OCR API.
 *
 * Yandex OCR uses a gRPC-over-JSON REST gateway, so numeric fields (page
 * dimensions, indices) are serialized as strings. They are typed as
 * `number | string` throughout to be defensive.
 *
 * Reference (provided by docs):
 *  - recognizeText       (sync)     — single image / single-page PDF
 *  - recognizeTextAsync  (async)    — image / multi-page PDF → operation id
 *  - getRecognition      (polling)  — fetch the async result by operationId
 */

export type OutputFormat = "text" | "markdown" | "json";

/** OCR recognition models. `page` is the default for printed text. */
export const OCR_MODELS = [
  "page",
  "page-column-sort",
  "handwritten",
  "table",
  "markdown",
  "math-markdown",
] as const;

export type OcrModel = (typeof OCR_MODELS)[number];

export type LanguageCode = string;

export interface Vertex {
  x?: number | string;
  y?: number | string;
}

export interface Polygon {
  vertices?: Vertex[];
}

export interface TextSegment {
  startIndex?: number | string;
  length?: number | string;
}

export interface DetectedLanguage {
  languageCode?: string;
}

export interface Entity {
  name?: string;
  text?: string;
}

export interface OcrWord {
  text?: string;
  boundingBox?: Polygon;
  entityIndex?: number | string;
  textSegments?: TextSegment[];
}

export interface OcrLine {
  text?: string;
  words?: OcrWord[];
  boundingBox?: Polygon;
  textSegments?: TextSegment[];
  orientation?: string;
}

export interface OcrBlock {
  boundingBox?: Polygon;
  lines?: OcrLine[];
  languages?: DetectedLanguage[];
  textSegments?: TextSegment[];
  layoutType?: string;
}

export interface TableCell {
  boundingBox?: Polygon;
  rowIndex?: number | string;
  columnIndex?: number | string;
  columnSpan?: number | string;
  rowSpan?: number | string;
  text?: string;
  textSegments?: TextSegment[];
}

export interface Table {
  boundingBox?: Polygon;
  rowCount?: number | string;
  columnCount?: number | string;
  cells?: TableCell[];
}

export interface Picture {
  boundingBox?: Polygon;
  score?: number | string;
}

/** The full OCR result for a single page. */
export interface TextAnnotation {
  width?: number | string;
  height?: number | string;
  blocks?: OcrBlock[];
  entities?: Entity[];
  tables?: Table[];
  fullText?: string;
  rotate?: string;
  /** Markdown output — only populated by the `markdown` / `math-markdown` models. */
  markdown?: string;
  pictures?: Picture[];
}

/** Response shape of `recognizeText` and `getRecognition` (single page). */
export interface RecognizeResponse {
  textAnnotation?: TextAnnotation;
  page?: number | string;
}

/** Asynchronous operation returned by `recognizeTextAsync`. */
export interface Operation {
  id?: string;
  description?: string;
  createdAt?: string;
  createdBy?: string;
  modifiedAt?: string;
  done?: boolean;
  error?: unknown;
  response?: unknown;
}

/**
 * Normalized result the client exposes. Multi-page results are flattened into
 * `pages`; `fullText` is every page's text joined by a blank line.
 */
export interface OcrPage {
  /** 1-based page number when known. */
  page?: number | string;
  annotation: TextAnnotation;
}

export interface OcrResult {
  fullText: string;
  /** Present when at least one page produced Markdown. */
  markdown?: string;
  pages: OcrPage[];
}
