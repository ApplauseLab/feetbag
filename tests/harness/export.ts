import { waitUntil } from "./wait";
import { clickButton } from "./widget";

export async function downloadExport() {
  await waitUntil(() => [...document.querySelectorAll<HTMLButtonElement>("button")].some((button) => button.textContent === "Download" && !button.disabled));
  clickButton("Download");
}

export async function exportPayload() {
  return (await exportPackage()).payload;
}

export async function exportPackage() {
  let downloadedBlob: Blob | null = null;
  const createObjectURL = URL.createObjectURL;
  URL.createObjectURL = (blob: Blob) => {
    if (blob.type === "application/zip") downloadedBlob = blob;
    return `blob:test-${blob.type}-${blob.size}`;
  };
  try {
    document.querySelector<HTMLFormElement>("form")?.requestSubmit();
    await downloadExport();
    await waitUntil(() => downloadedBlob?.type === "application/zip");
    const zip = await unzip(downloadedBlob!);
    return { payload: JSON.parse(textFile(zip, "feedback.json")), zip };
  } finally {
    URL.createObjectURL = createObjectURL;
  }
}

export async function unzip(blob: Blob) {
  const data = new Uint8Array(await blob.arrayBuffer());
  const decoder = new TextDecoder();
  const files = new Map<string, Uint8Array>();
  let offset = 0;
  while (offset < data.byteLength) {
    const view = new DataView(data.buffer, data.byteOffset + offset);
    if (view.getUint32(0, true) !== 0x04034b50) break;
    const compressedSize = view.getUint32(18, true);
    const nameLength = view.getUint16(26, true);
    const extraLength = view.getUint16(28, true);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLength + extraLength;
    const name = decoder.decode(data.slice(nameStart, nameStart + nameLength));
    files.set(name, data.slice(dataStart, dataStart + compressedSize));
    offset = dataStart + compressedSize;
  }
  return files;
}

export function textFile(files: Map<string, Uint8Array>, path: string) {
  const file = files.get(path);
  if (!file) throw new Error(`Missing zip file: ${path}`);
  return new TextDecoder().decode(file);
}
