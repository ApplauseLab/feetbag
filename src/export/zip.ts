export interface ZipFileEntry {
  readonly path: string;
  readonly blob: Blob;
}

/** The archive would exceed classic (non-ZIP64) field widths and be unreadable. */
export class ZipLimitError extends Error {
  override name = "ZipLimitError";
}

export async function createZip(files: ZipFileEntry[]) {
  const encoder = new TextEncoder();
  const names = files.map((file) => encoder.encode(file.path));
  assertZipLimits(files, names);
  const localParts: BlobPart[] = [];
  const centralParts: ArrayBuffer[] = [];
  let offset = 0;

  for (const [index, file] of files.entries()) {
    const name = names[index]!;
    const data = new Uint8Array(await file.blob.arrayBuffer());
    const crc = crc32(data);
    const localHeader = zipLocalHeader(name, crc, data.byteLength);
    // CRC needs a temporary byte view, but the archive can retain the immutable
    // source Blob instead of keeping a second full-size ArrayBuffer per entry.
    localParts.push(localHeader, file.blob);
    centralParts.push(zipCentralHeader(name, crc, data.byteLength, offset));
    offset += localHeader.byteLength + data.byteLength;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.byteLength, 0);
  const end = zipEndRecord(files.length, centralSize, offset);
  return new Blob([...localParts, ...centralParts, end], { type: "application/zip" });
}

const MAX_16 = 0xffff;
const MAX_32 = 0xffffffff;

// Checked from Blob sizes before any bytes are read, so oversized exports fail fast.
// All-ones counts, sizes and offsets are ZIP64 sentinels, so the classic maximum is one less.
function assertZipLimits(files: ZipFileEntry[], names: Uint8Array[]) {
  if (files.length >= MAX_16) throw new ZipLimitError(`ZIP entry count ${files.length} reaches the classic limit (max ${MAX_16 - 1}).`);
  let offset = 0;
  let centralSize = 0;
  for (const [index, { path, blob }] of files.entries()) {
    const name = names[index]!;
    if (name.byteLength > MAX_16) throw new ZipLimitError(`ZIP entry name is ${name.byteLength} bytes (max ${MAX_16}): ${path.slice(0, 80)}`);
    if (blob.size >= MAX_32) throw new ZipLimitError(`ZIP entry size of ${path} is ${blob.size} bytes (max ${MAX_32 - 1}).`);
    if (offset >= MAX_32) throw new ZipLimitError(`ZIP local header offset of ${path} reaches the classic limit (max ${MAX_32 - 1}).`);
    offset += 30 + name.byteLength + blob.size;
    centralSize += 46 + name.byteLength;
  }
  if (offset >= MAX_32) throw new ZipLimitError(`ZIP central directory offset reaches the classic limit (max ${MAX_32 - 1}).`);
  if (centralSize >= MAX_32) throw new ZipLimitError(`ZIP central directory size reaches the classic limit (max ${MAX_32 - 1}).`);
}

// General-purpose bit 11: entry names are UTF-8, not CP437.
const UTF8_NAMES = 0x0800;

function zipLocalHeader(name: Uint8Array, crc: number, size: number) {
  const buffer = new ArrayBuffer(30 + name.byteLength);
  const view = new DataView(buffer);
  view.setUint32(0, 0x04034b50, true);
  view.setUint16(4, 20, true);
  view.setUint16(6, UTF8_NAMES, true);
  view.setUint16(8, 0, true);
  view.setUint16(10, 0, true);
  view.setUint16(12, 0, true);
  view.setUint32(14, crc, true);
  view.setUint32(18, size, true);
  view.setUint32(22, size, true);
  view.setUint16(26, name.byteLength, true);
  view.setUint16(28, 0, true);
  new Uint8Array(buffer, 30).set(name);
  return buffer;
}

function zipCentralHeader(name: Uint8Array, crc: number, size: number, offset: number) {
  const buffer = new ArrayBuffer(46 + name.byteLength);
  const view = new DataView(buffer);
  view.setUint32(0, 0x02014b50, true);
  view.setUint16(4, 20, true);
  view.setUint16(6, 20, true);
  view.setUint16(8, UTF8_NAMES, true);
  view.setUint16(10, 0, true);
  view.setUint16(12, 0, true);
  view.setUint16(14, 0, true);
  view.setUint32(16, crc, true);
  view.setUint32(20, size, true);
  view.setUint32(24, size, true);
  view.setUint16(28, name.byteLength, true);
  view.setUint16(30, 0, true);
  view.setUint16(32, 0, true);
  view.setUint16(34, 0, true);
  view.setUint16(36, 0, true);
  view.setUint32(38, 0, true);
  view.setUint32(42, offset, true);
  new Uint8Array(buffer, 46).set(name);
  return buffer;
}

function zipEndRecord(fileCount: number, centralSize: number, centralOffset: number) {
  const buffer = new ArrayBuffer(22);
  const view = new DataView(buffer);
  view.setUint32(0, 0x06054b50, true);
  view.setUint16(4, 0, true);
  view.setUint16(6, 0, true);
  view.setUint16(8, fileCount, true);
  view.setUint16(10, fileCount, true);
  view.setUint32(12, centralSize, true);
  view.setUint32(16, centralOffset, true);
  view.setUint16(20, 0, true);
  return buffer;
}

function crc32(data: Uint8Array) {
  let crc = 0xffffffff;
  for (let index = 0; index < data.length; index++) crc = crc32Table[(crc ^ data[index]!) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const crc32Table = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
