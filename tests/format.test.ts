import { describe, it, expect } from "vitest";
import { formatResult } from "../src/format.js";
import type { OcrResult } from "../src/types.js";
import { PRINTED_RESULT } from "./fixtures.js";

const MULTI_PAGE: OcrResult = {
  fullText: "Page 1 text\n\nPage 2 text",
  pages: [
    { page: "1", annotation: { fullText: "Page 1 text" } },
    { page: "2", annotation: { fullText: "Page 2 text" } },
  ],
};

const MARKDOWN_RESULT: OcrResult = {
  fullText: "PENGUINS CROSSING\nSLOW",
  markdown: "**PENGUINS**. CROSSING\n## SLOW",
  pages: [{ page: "1", annotation: { fullText: "PENGUINS CROSSING\nSLOW", markdown: "**PENGUINS**. CROSSING\n## SLOW" } }],
};

describe("formatResult", () => {
  describe("text format", () => {
    it("returns fullText", () => {
      expect(formatResult(PRINTED_RESULT, "text")).toBe("Hello World\nYandex OCR");
    });

    it("returns empty string when fullText is empty", () => {
      expect(formatResult({ fullText: "", pages: [] }, "text")).toBe("");
    });

    it("returns empty string for undefined result", () => {
      expect(formatResult(undefined, "text")).toBe("");
    });

    it("joins multiple pages with a blank line", () => {
      expect(formatResult(MULTI_PAGE, "text")).toBe("Page 1 text\n\nPage 2 text");
    });
  });

  describe("markdown format", () => {
    it("returns the markdown field when present", () => {
      expect(formatResult(MARKDOWN_RESULT, "markdown")).toBe("**PENGUINS**. CROSSING\n## SLOW");
    });

    it("falls back to fullText when markdown is not produced", () => {
      expect(formatResult(PRINTED_RESULT, "markdown")).toBe("Hello World\nYandex OCR");
    });
  });

  describe("json format", () => {
    it("returns the raw textAnnotation for a single page", () => {
      const parsed = JSON.parse(formatResult(PRINTED_RESULT, "json"));
      expect(parsed.fullText).toBe("Hello World\nYandex OCR");
      expect(parsed.blocks[0].lines).toHaveLength(2);
    });

    it("returns an array for multiple pages", () => {
      const parsed = JSON.parse(formatResult(MULTI_PAGE, "json"));
      expect(Array.isArray(parsed)).toBe(true);
      expect(parsed).toHaveLength(2);
    });
  });
});
