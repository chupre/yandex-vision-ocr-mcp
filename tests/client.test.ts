import { describe, it, expect, beforeEach } from "vitest";
import { YandexOcrClient, type Http, type HttpRequestConfig, type HttpResponse } from "../src/client.js";
import {
  PRINTED_RESPONSE,
  PRINTED_RESULT,
  PRINTED_ANNOTATION,
  PENDING_OPERATION,
} from "./fixtures.js";
import type { Operation } from "../src/types.js";

/**
 * A scriptable in-memory HTTP transport. Push responses (or errors) onto the
 * queues in the order you expect them to be consumed.
 */
class FakeHttp implements Http {
  posts: Array<{ url: string; body: unknown; headers: Record<string, string> }> = [];
  gets: Array<{ url: string; headers: Record<string, string> }> = [];
  private postResponses: Array<HttpResponse<unknown> | Error> = [];
  private getResponses: Array<HttpResponse<unknown> | Error> = [];

  queuePost<T>(data: T, status = 200): void {
    this.postResponses.push({ status, data });
  }
  queueGet<T>(data: T, status = 200): void {
    this.getResponses.push({ status, data });
  }
  queueGetError(err: Error): void {
    this.getResponses.push(err);
  }
  queuePostError(err: Error): void {
    this.postResponses.push(err);
  }

  async post<T>(url: string, body: unknown, config: HttpRequestConfig): Promise<HttpResponse<T>> {
    this.posts.push({ url, body, headers: config.headers });
    return this.next(this.postResponses, url) as Promise<HttpResponse<T>>;
  }
  async get<T>(url: string, config: HttpRequestConfig): Promise<HttpResponse<T>> {
    this.gets.push({ url, headers: config.headers });
    return this.next(this.getResponses, url) as Promise<HttpResponse<T>>;
  }

  private async next(queue: Array<HttpResponse<unknown> | Error>, url: string): Promise<HttpResponse<unknown>> {
    const value = queue.shift();
    if (value === undefined) throw new Error(`No queued response for ${url}`);
    if (value instanceof Error) throw value;
    return value;
  }
}

const baseInput = {
  contentBase64: "AAAA",
  mimeType: "image/png" as const,
  languageCodes: ["*"],
};

function makeClient(http: FakeHttp) {
  return new YandexOcrClient({
    apiKey: "test-key",
    folderId: "folder-1",
    http,
    pollIntervalMs: 0,
    maxPollAttempts: 5,
  });
}

describe("YandexOcrClient config validation", () => {
  it("constructs without throwing when creds are absent", () => {
    expect(() => new YandexOcrClient({})).not.toThrow();
  });

  it("rejects missing credentials on first call (lazy)", async () => {
    const client = new YandexOcrClient({ folderId: "f" });
    await expect(client.recognizeText(baseInput)).rejects.toMatchObject({ code: "config_error" });
  });

  it("rejects both apiKey and iamToken", async () => {
    const client = new YandexOcrClient({ apiKey: "k", iamToken: "t", folderId: "f" });
    await expect(client.recognizeText(baseInput)).rejects.toMatchObject({ code: "config_error" });
  });

  it("does not require a folderId (optional)", async () => {
    const http = new FakeHttp();
    const client = new YandexOcrClient({ apiKey: "k", http });
    http.queuePost(PRINTED_RESPONSE);
    await client.recognizeText(baseInput);
    // No folderId → the x-folder-id header must NOT be sent (a wrong header 400s).
    expect(http.posts[0]!.headers["x-folder-id"]).toBeUndefined();
    expect(http.posts[0]!.headers["Authorization"]).toBe("Api-Key k");
  });
});

describe("YandexOcrClient.recognizeText", () => {
  let http: FakeHttp;
  let client: YandexOcrClient;

  beforeEach(() => {
    http = new FakeHttp();
    client = makeClient(http);
  });

  it("posts to /recognizeText and unwraps fullText", async () => {
    http.queuePost(PRINTED_RESPONSE);
    const result = await client.recognizeText(baseInput);
    expect(result).toEqual(PRINTED_RESULT);
    expect(http.posts).toHaveLength(1);
    expect(http.posts[0]!.url).toBe("https://ocr.api.cloud.yandex.net/ocr/v1/recognizeText");
  });

  it("sends auth + folder headers, and NOT a folderId in the body", async () => {
    http.queuePost(PRINTED_RESPONSE);
    await client.recognizeText(baseInput);

    const headers = http.posts[0]!.headers;
    expect(headers["x-folder-id"]).toBe("folder-1");
    expect(headers["Authorization"]).toBe("Api-Key test-key");

    const body = http.posts[0]!.body as Record<string, unknown>;
    expect(body["folderId"]).toBeUndefined();
    expect(body["content"]).toBe("AAAA");
    expect(body["mimeType"]).toBe("PNG"); // standard MIME is converted to the format name
    expect(body["languageCodes"]).toEqual(["*"]);
    expect(body["model"]).toBe("page");
  });

  it("converts application/pdf mimeType as-is", async () => {
    http.queuePost(PRINTED_RESPONSE);
    await client.recognizeText({ ...baseInput, mimeType: "application/pdf" });
    expect((http.posts[0]!.body as Record<string, unknown>)["mimeType"]).toBe("application/pdf");
  });

  it("always sends model, defaulting to 'page'", async () => {
    http.queuePost(PRINTED_RESPONSE);
    await client.recognizeText(baseInput);
    expect((http.posts[0]!.body as Record<string, unknown>)["model"]).toBe("page");
  });

  it("includes the selected model in the body", async () => {
    http.queuePost(PRINTED_RESPONSE);
    await client.recognizeText({ ...baseInput, model: "handwritten" });
    expect((http.posts[0]!.body as Record<string, unknown>)["model"]).toBe("handwritten");
  });

  it("throws an OcrError when textAnnotation is empty", async () => {
    http.queuePost({ textAnnotation: undefined, page: "1" });
    await expect(client.recognizeText(baseInput)).rejects.toMatchObject({ code: "api_error" });
  });

  it("reconstructs fullText from blocks/lines/words when missing", async () => {
    http.queuePost({
      textAnnotation: { blocks: [{ lines: [{ words: [{ text: "A" }, { text: "B" }] }] }] },
      page: "1",
    });
    const result = await client.recognizeText(baseInput);
    expect(result.fullText).toBe("A B");
  });

  it("maps timeout transport errors", async () => {
    http.queuePostError(
      Object.assign(new Error("Request failed"), {
        code: "ECONNABORTED",
        response: { status: 408, data: { message: "timeout" } },
      }),
    );
    await expect(client.recognizeText(baseInput)).rejects.toMatchObject({ code: "timeout" });
  });

  it("maps 4xx transport errors", async () => {
    http.queuePostError(
      Object.assign(new Error("Bad request"), {
        response: { status: 400, data: { message: "bad" } },
      }),
    );
    const err = await client.recognizeText(baseInput).catch((e) => e);
    expect(err.code).toBe("http_error");
    expect(err.statusCode).toBe(400);
  });
});

describe("YandexOcrClient.recognizeTextAsync", () => {
  it("submits to /recognizeTextAsync and polls /getRecognition until done", async () => {
    const http = new FakeHttp();
    const client = makeClient(http);

    http.queuePost(PENDING_OPERATION); // { id, done: false }
    // First poll: still processing → bare operation object with no textAnnotation.
    http.queueGet({ id: PENDING_OPERATION.id, done: false });
    // Second poll: ready → a recognize response.
    http.queueGet(PRINTED_RESPONSE);

    const result = await client.recognizeTextAsync(baseInput);
    expect(result.fullText).toBe("Hello World\nYandex OCR");
    expect(http.posts[0]!.url).toBe("https://ocr.api.cloud.yandex.net/ocr/v1/recognizeTextAsync");
    expect(http.gets).toHaveLength(2);
    expect(http.gets[0]!.url).toContain("/getRecognition?operationId=e0q7f7g1abc123xyz");
  });

  it("accepts a multi-page array from getRecognition", async () => {
    const http = new FakeHttp();
    const client = makeClient(http);
    http.queuePost(PENDING_OPERATION);
    http.queueGet([
      { textAnnotation: { fullText: "Page 1 text" }, page: "1" },
      { textAnnotation: { fullText: "Page 2 text" }, page: "2" },
    ]);
    const result = await client.recognizeTextAsync(baseInput);
    expect(result.fullText).toBe("Page 1 text\n\nPage 2 text");
    expect(result.pages).toHaveLength(2);
  });

  it("accepts a completed operation wrapping the result", async () => {
    const http = new FakeHttp();
    const client = makeClient(http);
    http.queuePost(PENDING_OPERATION);
    const op: Operation = { id: PENDING_OPERATION.id, done: true, response: PRINTED_RESPONSE };
    http.queueGet(op);
    const result = await client.recognizeTextAsync(baseInput);
    expect(result.pages[0]!.annotation).toEqual(PRINTED_ANNOTATION);
  });

  it("retries when getRecognition errors transiently", async () => {
    const http = new FakeHttp();
    const client = makeClient(http);
    http.queuePost(PENDING_OPERATION);
    http.queueGetError(new Error("not ready"));
    http.queueGet(PRINTED_RESPONSE);
    const result = await client.recognizeTextAsync(baseInput);
    expect(result.fullText).toBe("Hello World\nYandex OCR");
  });

  it("rejects when an operation reports an error", async () => {
    const http = new FakeHttp();
    const client = makeClient(http);
    http.queuePost(PENDING_OPERATION);
    http.queueGet({ done: true, error: { message: "boom" } });
    await expect(client.recognizeTextAsync(baseInput)).rejects.toMatchObject({ code: "api_error" });
  });

  it("times out when polling never completes", async () => {
    const http = new FakeHttp();
    const client = new YandexOcrClient({
      apiKey: "test-key",
      folderId: "folder-1",
      http,
      pollIntervalMs: 0,
      maxPollAttempts: 2,
    });
    http.queuePost(PENDING_OPERATION);
    http.queueGet({ id: "x", done: false });
    http.queueGet({ id: "x", done: false });
    await expect(client.recognizeTextAsync(baseInput)).rejects.toMatchObject({ code: "timeout" });
  });
});
