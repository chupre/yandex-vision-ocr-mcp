#!/usr/bin/env node

import "dotenv/config";

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { AxiosHttp, YandexOcrClient } from "./client.js";
import { createServer } from "./server.js";
import { createOcrTools } from "./tools.js";

async function main(): Promise<void> {
  const apiKey = process.env.YANDEX_API_KEY;
  const iamToken = process.env.YANDEX_IAM_TOKEN;
  const folderId = process.env.YANDEX_FOLDER_ID;

  // Credentials are validated lazily on the first tool call, so the server can
  // boot (and advertise its tools) even if the env isn't configured yet.
  const client = new YandexOcrClient({ apiKey, iamToken, folderId, http: new AxiosHttp() });

  const server = createServer(createOcrTools(client));
  server.onerror = (error) => {
    console.error("[yandex-vision-ocr-mcp] server error:", error);
  };

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
