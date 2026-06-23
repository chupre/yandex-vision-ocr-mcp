import { describe, it, expect, beforeEach } from "vitest";
import { createOcrTools } from "../src/tools.js";
import type { YandexOcrClient, RecognizeInput } from "../src/client.js";
import { PRINTED_RESULT, makeTempFiles, PNG_MAGIC } from "./fixtures.js";

/** Minimal stub satisfying the methods `createOcrTools` actually calls. */
function makeClientStub(impl: Partial<YandexOcrClient>): YandexOcrClient {
  return impl as unknown as YandexOcrClient;
}

function runTool(name: string, tools: ReturnType<typeof createOcrTools>, args: Record<string, unknown>) {
  const tool = tools.find((t) => t.name === name);
  if (!tool) throw new Error(`tool ${name} not found`);
  return tool.run(args);
}

describe("createOcrTools", () => {
  it("exposes the two tools", () => {
    const tools = createOcrTools(makeClientStub({}));
    expect(tools.map((t) => t.name).sort()).toEqual(["recognize_pdf", "recognize_text"]);
  });

  it("each tool declares a JSON-schema inputSchema with model + language enums", () => {
    const tools = createOcrTools(makeClientStub({}));
    for (const tool of tools) {
      expect(tool.inputSchema["type"]).toBe("object");
      const props = tool.inputSchema["properties"] as Record<string, unknown>;
      const model = props["model"] as { enum?: string[] };
      expect(model.enum).toContain("handwritten");
      expect(model.enum).toContain("markdown");
      const languages = props["languages"] as { items?: { enum?: string[] } };
      expect(languages.items?.enum).toEqual(["ru", "en"]);
    }
  });
});

describe("recognize_text tool", () => {
  let calls: RecognizeInput[];
  let tools: ReturnType<typeof createOcrTools>;

  beforeEach(() => {
    calls = [];
    tools = createOcrTools(
      makeClientStub({
        recognizeText: async (input) => {
          calls.push(input);
          return PRINTED_RESULT;
        },
      }),
    );
  });

  it("reads a local file and returns formatted text", async () => {
    const files = makeTempFiles();
    try {
      const out = await runTool("recognize_text", tools, { path: files.pngPath });
      expect(out).toBe("Hello World\nYandex OCR");
      expect(calls[0]!.mimeType).toBe("image/png");
      expect(calls[0]!.model).toBe("page");
    } finally {
      files.cleanup();
    }
  });

  it("accepts base64 input + explicit mimeType", async () => {
    const out = await runTool("recognize_text", tools, {
      base64: Buffer.from(PNG_MAGIC).toString("base64"),
      mimeType: "image/png",
    });
    expect(out).toBe("Hello World\nYandex OCR");
  });

  it("forwards the model selection (e.g. handwritten)", async () => {
    await runTool("recognize_text", tools, {
      base64: Buffer.from(PNG_MAGIC).toString("base64"),
      mimeType: "image/png",
      model: "handwritten",
    });
    expect(calls[0]!.model).toBe("handwritten");
  });

  it("honours the json format", async () => {
    const out = await runTool("recognize_text", tools, {
      base64: Buffer.from(PNG_MAGIC).toString("base64"),
      mimeType: "image/png",
      format: "json",
    });
    expect(JSON.parse(out).fullText).toBe("Hello World\nYandex OCR");
  });

  it("forwards language codes", async () => {
    await runTool("recognize_text", tools, {
      base64: Buffer.from(PNG_MAGIC).toString("base64"),
      mimeType: "image/png",
      languages: ["ru", "EN"],
    });
    expect(calls[0]!.languageCodes).toEqual(["ru", "en"]);
  });

  it("rejects missing input", async () => {
    await expect(runTool("recognize_text", tools, {})).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("rejects an invalid model", async () => {
    await expect(
      runTool("recognize_text", tools, {
        base64: Buffer.from(PNG_MAGIC).toString("base64"),
        mimeType: "image/png",
        model: "nope",
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("recognize_pdf tool", () => {
  it("rejects non-PDF input", async () => {
    const tools = createOcrTools(makeClientStub({ recognizeTextAsync: async () => PRINTED_RESULT }));
    await expect(
      runTool("recognize_pdf", tools, {
        base64: Buffer.from(PNG_MAGIC).toString("base64"),
        mimeType: "image/png",
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("accepts a PDF and routes to recognizeTextAsync", async () => {
    let called = false;
    const tools = createOcrTools(
      makeClientStub({
        recognizeTextAsync: async (input) => {
          called = true;
          expect(input.mimeType).toBe("application/pdf");
          return PRINTED_RESULT;
        },
      }),
    );
    const out = await runTool("recognize_pdf", tools, {
      base64: Buffer.from("%PDF-1.4\n").toString("base64"),
      mimeType: "application/pdf",
    });
    expect(called).toBe(true);
    expect(out).toBe("Hello World\nYandex OCR");
  });

  it("forwards the model selection", async () => {
    const calls: RecognizeInput[] = [];
    const tools = createOcrTools(
      makeClientStub({
        recognizeTextAsync: async (input) => {
          calls.push(input);
          return PRINTED_RESULT;
        },
      }),
    );
    await runTool("recognize_pdf", tools, {
      base64: Buffer.from("%PDF-1.4\n").toString("base64"),
      mimeType: "application/pdf",
      model: "markdown",
    });
    expect(calls[0]!.model).toBe("markdown");
  });
});
