import { describe, it, expect, afterEach } from "vitest";
import { inferMimeType, loadContent, normalizeLanguages, SUPPORTED_MIME_TYPES } from "../src/io.js";
import { OcrError } from "../src/errors.js";
import { PNG_MAGIC, PDF_MAGIC, JPEG_MAGIC, makeTempFiles } from "./fixtures.js";

describe("inferMimeType", () => {
  it("detects PNG from magic bytes", () => {
    expect(inferMimeType("nope.bin", PNG_MAGIC)).toBe("image/png");
  });

  it("detects PDF from magic bytes", () => {
    expect(inferMimeType("nope.bin", PDF_MAGIC)).toBe("application/pdf");
  });

  it("detects JPEG from magic bytes", () => {
    expect(inferMimeType("nope.bin", JPEG_MAGIC)).toBe("image/jpeg");
  });

  it("falls back to file extension when bytes are ambiguous", () => {
    expect(inferMimeType("photo.webp", Buffer.from([0]))).toBe("image/webp");
  });

  it("returns undefined when nothing matches", () => {
    expect(inferMimeType("blob.dat", Buffer.from([0x00, 0x01]))).toBeUndefined();
  });
});

describe("loadContent", () => {
  let cleanup: () => void = () => undefined;

  afterEach(() => cleanup());

  it("reads a local file and infers its MIME type", async () => {
    const files = makeTempFiles();
    cleanup = files.cleanup;
    const loaded = await loadContent({ path: files.pngPath });
    expect(loaded.mimeType).toBe("image/png");
    expect(loaded.contentBase64).not.toBe("");
  });

  it("honours an explicit mimeType override", async () => {
    const files = makeTempFiles();
    cleanup = files.cleanup;
    const loaded = await loadContent({ path: files.pngPath, mimeType: "image/png" });
    expect(loaded.mimeType).toBe("image/png");
  });

  it("accepts raw base64 with an explicit mimeType", async () => {
    const loaded = await loadContent({ base64: Buffer.from(PNG_MAGIC).toString("base64"), mimeType: "image/png" });
    expect(loaded.mimeType).toBe("image/png");
  });

  it("accepts a data URI and derives the MIME type", async () => {
    const b64 = Buffer.from(PNG_MAGIC).toString("base64");
    const loaded = await loadContent({ base64: `data:image/png;base64,${b64}` });
    expect(loaded.mimeType).toBe("image/png");
  });

  it("requires path OR base64", async () => {
    await expect(loadContent({})).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("rejects providing both path and base64", async () => {
    await expect(loadContent({ path: "/tmp/x.png", base64: "abc" })).rejects.toMatchObject({
      code: "invalid_input",
    });
  });

  it("rejects an unreadable file", async () => {
    await expect(loadContent({ path: "/no/such/file.png" })).rejects.toMatchObject({
      code: "invalid_input",
    });
  });

  it("rejects an empty file", async () => {
    const files = makeTempFiles();
    cleanup = files.cleanup;
    await expect(loadContent({ path: files.emptyPath })).rejects.toMatchObject({
      code: "invalid_input",
    });
  });

  it("rejects an unsupported MIME type", async () => {
    const files = makeTempFiles();
    cleanup = files.cleanup;
    // .txt has no magic bytes and is not a supported type
    await expect(loadContent({ path: files.txtPath })).rejects.toMatchObject({
      code: "invalid_input",
    });
  });

  it("enforces the allowed subset (PDF tool)", async () => {
    const files = makeTempFiles();
    cleanup = files.cleanup;
    await expect(
      loadContent({ path: files.pngPath, allowed: ["application/pdf"] }),
    ).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("lists every supported MIME type", () => {
    expect(SUPPORTED_MIME_TYPES).toContain("application/pdf");
    expect(SUPPORTED_MIME_TYPES).toContain("image/jpeg");
  });
});

describe("normalizeLanguages", () => {
  it("defaults to Russian", () => {
    expect(normalizeLanguages()).toEqual(["ru"]);
  });

  it("normalizes a single string to an array", () => {
    expect(normalizeLanguages("ru")).toEqual(["ru"]);
  });

  it("trims and lowercases codes", () => {
    expect(normalizeLanguages(["  RU ", "EN"])).toEqual(["ru", "en"]);
  });

  it("maps the unsupported '*' auto-detect to the default language", () => {
    expect(normalizeLanguages(["*"])).toEqual(["ru"]);
  });

  it("falls back to the default when given empty values", () => {
    expect(normalizeLanguages(["", "  "])).toEqual(["ru"]);
  });
});

describe("OcrError shape", () => {
  it("exposes code, statusCode and a summarize() helper", () => {
    const err = new OcrError("boom", "http_error", { statusCode: 401 });
    expect(err.code).toBe("http_error");
    expect(err.statusCode).toBe(401);
    expect(err.summarize()).toContain("[HTTP 401]");
    expect(err.name).toBe("OcrError");
  });
});
