import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { ListToolsRequestSchema, CallToolRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { OcrError } from "./errors.js";
import type { OcrTool } from "./tools.js";

export const SERVER_NAME = "yandex-vision-ocr-mcp";
export const SERVER_VERSION = "0.1.0";

/**
 * Create an MCP {@link Server} exposing the provided OCR tools over the
 * low-level request/response API (stable across SDK releases).
 */
export function createServer(tools: OcrTool[]): Server {
  const server = new Server(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { capabilities: { tools: {} } },
  );

  const byName = new Map(tools.map((t) => [t.name, t]));

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name;
    const tool = byName.get(name);
    if (!tool) {
      return {
        isError: true,
        content: [{ type: "text", text: `Unknown tool: ${name}` }],
      };
    }

    const args = request.params.arguments ?? {};
    try {
      const text = await tool.run(args);
      return { content: [{ type: "text", text: text.length > 0 ? text : "(no text recognized)" }] };
    } catch (err) {
      const message = err instanceof OcrError ? err.summarize() : unexpectedMessage(err);
      return {
        isError: true,
        content: [{ type: "text", text: message }],
      };
    }
  });

  return server;
}

function unexpectedMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return `yandex-vision-ocr error (unexpected): ${message}`;
}
