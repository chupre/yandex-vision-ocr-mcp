import { describe, it, expect } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/server.js";
import { createOcrTools } from "../src/tools.js";
import type { YandexOcrClient } from "../src/client.js";
import { PRINTED_RESULT, PNG_MAGIC } from "./fixtures.js";

/**
 * Full round-trip over the MCP protocol (in-memory transport) to verify the
 * server correctly advertises and invokes the OCR tools.
 */
async function connect(stub: Partial<YandexOcrClient>) {
  const server = createServer(createOcrTools(stub as unknown as YandexOcrClient));
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);

  const client = new Client({ name: "test-client", version: "0.0.0" });
  await client.connect(clientTransport);
  return { client, server };
}

describe("MCP server integration", () => {
  it("lists the OCR tools with valid schemas", async () => {
    const { client } = await connect({});
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["recognize_pdf", "recognize_text"]);
    for (const tool of tools) {
      expect(tool.inputSchema["type"]).toBe("object");
    }
  });

  it("returns recognized text for a successful call", async () => {
    const { client } = await connect({ recognizeText: async () => PRINTED_RESULT });
    const result = await client.callTool({
      name: "recognize_text",
      arguments: { base64: Buffer.from(PNG_MAGIC).toString("base64"), mimeType: "image/png" },
    });
    expect(result.isError).toBeFalsy();
    expect((result.content[0] as { text: string }).text).toBe("Hello World\nYandex OCR");
  });

  it("surfaces tool errors as isError=true (not an exception)", async () => {
    const { client } = await connect({});
    const result = await client.callTool({
      name: "recognize_text",
      arguments: { path: "/does/not/exist.png" },
    });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toMatch(/invalid_input/);
  });

  it("returns an error for an unknown tool", async () => {
    const { client } = await connect({});
    const result = await client.callTool({ name: "nope", arguments: {} });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toMatch(/Unknown tool/);
  });
});
