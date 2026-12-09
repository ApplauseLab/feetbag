import { expect, type Download, type Page, type TestInfo } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { crc32 } from "node:zlib";

export function demoUrl(path: string, session: string) {
  return `${path}?runtime=local&feedbackSession=${encodeURIComponent(session)}`;
}

export function uniqueSession(testInfo: TestInfo) {
  return `e2e-${testInfo.workerIndex}-${testInfo.testId}-${testInfo.retry}`;
}

export async function openDemo(page: Page, path: string, session: string) {
  await page.goto(demoUrl(path, session));
  await expect(page.getByRole("button", { name: "Feetbag", exact: true })).toBeVisible();
}

export function panel(page: Page) {
  return page.getByRole("dialog", { name: "Feedback capture" });
}

export async function openPanel(page: Page) {
  await page.getByRole("button", { name: "Feetbag", exact: true }).click();
  await expect(panel(page)).toBeVisible();
}

export async function commentOnElement(page: Page, target: ReturnType<Page["getByRole"]>, comment: string) {
  await panel(page).getByRole("button", { name: "Add element" }).click();
  await expect(page.locator(".afw-picker-help")).toBeVisible();
  await target.click();
  const input = panel(page).locator("#feedback-element-comment");
  await expect(input).toBeFocused();
  await input.fill(comment);
  await panel(page).getByRole("button", { name: "Add comment" }).click();
  await expect(panel(page).getByText(comment)).toBeVisible();
}

export async function exportZip(page: Page, buttonName: string | RegExp) {
  await panel(page).getByRole("button", { name: buttonName }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    panel(page).getByRole("button", { name: "Download", exact: true }).click(),
  ]);
  return readZipDownload(download);
}

export async function readZipDownload(download: Download) {
  const path = await download.path();
  const files = parseStoredZip(new Uint8Array(await readFile(path)));
  return { filename: download.suggestedFilename(), files, json: <T = any>(name = "feedback.json") => JSON.parse(text(files, name)) as T };
}

function text(files: Map<string, Uint8Array>, name: string) {
  const file = files.get(name);
  if (!file) throw new Error(`ZIP is missing ${name}; entries: ${[...files.keys()].join(", ")}`);
  return new TextDecoder().decode(file);
}

// Feetbag writes uncompressed (stored) entries, so each file is validated by its CRC instead of inflated.
function parseStoredZip(data: Uint8Array) {
  const files = new Map<string, Uint8Array>();
  const decoder = new TextDecoder();
  let offset = 0;
  while (offset + 4 <= data.byteLength) {
    const view = new DataView(data.buffer, data.byteOffset + offset);
    if (view.getUint32(0, true) !== 0x04034b50) break;
    const method = view.getUint16(8, true);
    const crc = view.getUint32(14, true);
    const size = view.getUint32(18, true);
    const nameLength = view.getUint16(26, true);
    const extraLength = view.getUint16(28, true);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLength + extraLength;
    const name = decoder.decode(data.subarray(nameStart, nameStart + nameLength));
    const body = data.slice(dataStart, dataStart + size);
    if (method !== 0) throw new Error(`Unexpected compression method ${method} for ${name}`);
    if (crc32(body) >>> 0 !== crc) throw new Error(`CRC mismatch for ${name}`);
    files.set(name, body);
    offset = dataStart + size;
  }
  const endOffset = data.byteLength - 22;
  const end = new DataView(data.buffer, data.byteOffset + endOffset);
  if (end.getUint32(0, true) !== 0x06054b50) throw new Error("ZIP end-of-central-directory record not found");
  if (end.getUint16(10, true) !== files.size) throw new Error(`ZIP declares ${end.getUint16(10, true)} entries but has ${files.size}`);
  return files;
}
