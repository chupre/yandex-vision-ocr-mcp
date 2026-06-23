/**
 * Live integration tests against the real Yandex Vision OCR API.
 *
 * These are skipped unless credentials + a sample file are provided, so CI stays
 * fully offline. Run them manually:
 *
 *   YANDEX_FOLDER_ID=... YANDEX_API_KEY=... \
 *   YOCR_LIVE_IMAGE=./sample.png \
 *   YOCR_LIVE_PDF=./sample.pdf \
 *   npx vitest run tests/live.test.ts
 */
import { describe, it, expect } from "vitest";
import { YandexOcrClient } from "../src/client.js";
import { loadContent } from "../src/io.js";

const folderId = process.env.YANDEX_FOLDER_ID;
const apiKey = process.env.YANDEX_API_KEY;
const iamToken = process.env.YANDEX_IAM_TOKEN;
const credentialsPresent = Boolean(folderId && (apiKey || iamToken));

const itIfLive = credentialsPresent ? it : it.skip;
const makeClient = () => new YandexOcrClient({ folderId, apiKey, iamToken });

describe.skipIf(!credentialsPresent)("live Yandex OCR", () => {
  itIfLive("recognizes printed text in an image", async () => {
    const imagePath = process.env.YOCR_LIVE_IMAGE;
    expect(imagePath, "set YOCR_LIVE_IMAGE to a local image").toBeTruthy();
    const content = await loadContent({ path: imagePath! });
    const result = await makeClient().recognizeText({
      contentBase64: content.contentBase64,
      mimeType: content.mimeType,
      languageCodes: ["*"],
      model: "page",
    });
    expect(result.pages.length).toBeGreaterThan(0);
    expect(result.fullText.length).toBeGreaterThan(0);
  }, 60_000);

  itIfLive("recognizes text in a PDF (async)", async () => {
    const pdfPath = process.env.YOCR_LIVE_PDF;
    expect(pdfPath, "set YOCR_LIVE_PDF to a local pdf").toBeTruthy();
    const content = await loadContent({ path: pdfPath! });
    const result = await makeClient().recognizeTextAsync({
      contentBase64: content.contentBase64,
      mimeType: content.mimeType,
      languageCodes: ["*"],
      model: "page",
    });
    expect(result.fullText.length).toBeGreaterThan(0);
  }, 120_000);
});
