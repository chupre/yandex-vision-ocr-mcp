import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Operation, OcrResult, RecognizeResponse, TextAnnotation } from "../src/types.js";

/** A realistic printed-text annotation (two lines, single block). */
export const PRINTED_ANNOTATION: TextAnnotation = {
  width: "1000",
  height: "500",
  rotate: "ANGLE_0",
  fullText: "Hello World\nYandex OCR",
  blocks: [
    {
      layoutType: "LAYOUT_TYPE_TEXT",
      lines: [
        { text: "Hello World", words: [{ text: "Hello" }, { text: "World" }] },
        { text: "Yandex OCR", words: [{ text: "Yandex" }, { text: "OCR" }] },
      ],
    },
  ],
};

/** Synchronous response wrapping {@link PRINTED_ANNOTATION}. */
export const PRINTED_RESPONSE: RecognizeResponse = {
  textAnnotation: PRINTED_ANNOTATION,
  page: "1",
};

/** Markdown-model annotation (has a `markdown` field). */
export const MARKDOWN_ANNOTATION: TextAnnotation = {
  fullText: "PENGUINS CROSSING\nSLOW",
  markdown: "**PENGUINS**. CROSSING\n## SLOW",
};

/** Annotation without `fullText`, forcing block/line reconstruction. */
export const WORDS_ONLY_ANNOTATION: TextAnnotation = {
  blocks: [
    { lines: [{ words: [{ text: "Joined" }, { text: "from" }, { text: "words" }] }] },
  ],
};

/** Two separate page responses (async / multi-page). */
export const TWO_PAGE_RESPONSES: RecognizeResponse[] = [
  { textAnnotation: { fullText: "Page 1 text" }, page: "1" },
  { textAnnotation: { fullText: "Page 2 text" }, page: "2" },
];

/** The normalized {@link OcrResult} expected from {@link PRINTED_RESPONSE}. */
export const PRINTED_RESULT: OcrResult = {
  fullText: "Hello World\nYandex OCR",
  pages: [{ page: "1", annotation: PRINTED_ANNOTATION }],
};

/** An async operation that is not yet done. */
export const PENDING_OPERATION: Operation = {
  id: "e0q7f7g1abc123xyz",
  description: "OCR recognition operation",
  done: false,
};

/** Minimal PNG header so MIME inference + magic-byte detection both work. */
export const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const PDF_MAGIC = Buffer.from("%PDF-1.4\n", "ascii");
export const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);

/** Create a temp directory with sample files; returns paths + cleanup fn. */
export function makeTempFiles(): {
  dir: string;
  pngPath: string;
  pdfPath: string;
  txtPath: string;
  emptyPath: string;
  cleanup: () => void;
} {
  const dir = mkdtempSync(join(tmpdir(), "yocr-"));
  const pngPath = join(dir, "sample.png");
  const pdfPath = join(dir, "sample.pdf");
  const txtPath = join(dir, "notes.txt");
  const emptyPath = join(dir, "empty.png");
  writeFileSync(pngPath, Buffer.concat([PNG_MAGIC, Buffer.from([0, 0, 0, 0])]));
  writeFileSync(pdfPath, PDF_MAGIC);
  writeFileSync(txtPath, Buffer.from("not an image"));
  writeFileSync(emptyPath, Buffer.alloc(0));
  return { dir, pngPath, pdfPath, txtPath, emptyPath, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}
