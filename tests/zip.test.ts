import { describe, expect, it } from "bun:test";
import { crc32 } from "node:zlib";
import { createZip, ZipLimitError, type ZipFileEntry } from "../src/export/zip";

describe("createZip", () => {
  it("writes stored entries that the central directory locates and checksums", async () => {
    const files = [
      { path: "feedback.json", text: JSON.stringify({ title: "Feedback" }) },
      { path: "screenshots/снимок-1.png", text: "not really a png" },
      { path: "recordings/empty.webm", text: "" },
    ];

    const zip = await createZip(files.map((file) => ({ path: file.path, blob: new Blob([file.text]) })));
    const entries = await readCentralDirectory(zip);

    expect(zip.type).toBe("application/zip");
    expect(entries.map((entry) => entry.path)).toEqual(files.map((file) => file.path));
    for (const [index, entry] of entries.entries()) {
      const expected = new TextEncoder().encode(files[index]!.text);
      expect(entry.method).toBe(0);
      expect(entry.localMethod).toBe(0);
      expect(entry.compressedSize).toBe(entry.size);
      expect(entry.localSizes).toEqual([entry.size, entry.size]);
      expect(entry.localPath).toBe(entry.path);
      expect(new TextDecoder().decode(entry.data)).toBe(files[index]!.text);
      expect(entry.size).toBe(expected.byteLength);
      expect(entry.crc).toBe(crc32(expected));
      expect(entry.localCrc).toBe(entry.crc);
    }
  });

  it("is readable by an independent ZIP reader with UTF-8 names and valid CRCs", async () => {
    const files = [{ path: "feedback.json", text: "{}" }, { path: "screenshots/снимок-1.png", text: "пиксели 🖼" }];
    const zip = await createZip(files.map((file) => ({ path: file.path, blob: new Blob([file.text]) })));
    const script = [
      "import json, sys, zipfile",
      "z = zipfile.ZipFile(sys.argv[1])",
      "print(json.dumps({'bad': z.testzip(), 'entries': [[i.filename, i.flag_bits & 0x800, z.read(i).decode()] for i in z.infolist()]}))",
    ].join("\n");
    const path = `${process.env.TMPDIR ?? "/tmp"}/feetbag-zip-${process.pid}-${Date.now()}.zip`;
    await Bun.write(path, zip);
    try {
      if (!Bun.which("python3")) throw new Error("python3 is required for the ZIP interoperability test (see CONTRIBUTING.md)");
      const result = Bun.spawnSync(["python3", "-I", "-c", script, path]);
      expect(result.stderr.toString()).toBe("");
      expect(JSON.parse(result.stdout.toString())).toEqual({ bad: null, entries: files.map((file) => [file.path, 0x800, file.text]) });
    } finally {
      await Bun.file(path).delete();
    }
  });

  it("rejects archives at or beyond classic ZIP limits before reading any entry", async () => {
    let reads = 0;
    const stub = (size: number) => ({ size, type: "", arrayBuffer: async () => { reads += 1; throw new Error("validated"); } }) as unknown as Blob;
    const entry = (path: string, size = 0): ZipFileEntry => ({ path, blob: stub(size) });
    const entries = (length: number) => Array.from({ length }, (_, index) => entry(`${index}`));
    // 0xffff/0xffffffff are ZIP64 sentinels; the second entry's header starts at 31 + size.
    const rejected: [string, ZipFileEntry[]][] = [
      ["entry count 65535 ", entries(0xffff)],
      ["entry name is 65536 bytes", [entry("a"), entry("é".repeat(0x8000))]],
      ["entry size of huge.webm is 4294967295 bytes", [entry("a"), entry("huge.webm", 0xffffffff)]],
      ["local header offset of b", [entry("a", 0xffffffff - 31), entry("b")]],
      ["central directory offset", [entry("a", 0xffffffff - 31)]],
      ["central directory offset", [entry("a", 0xfffffffe)]], // Below the entry size sentinel.
    ];
    for (const [fragment, files] of rejected) {
      const error = await createZip(files).then(() => null, (error: unknown) => error);
      expect(error, fragment).toBeInstanceOf(ZipLimitError);
      expect((error as Error).message).toContain(fragment);
    }
    expect(reads).toBe(0);

    // The largest accepted values pass validation and only then reach the (stubbed) byte read.
    const accepted = [entries(0xfffe), [entry("é".repeat(0x7fff) + "a")], [entry("a", 0xffffffff - 32)]];
    for (const files of accepted) {
      reads = 0;
      await expect(createZip(files)).rejects.toThrow("validated");
      expect(reads).toBe(1);
    }
  });

  it("writes a valid archive with no entries", async () => {
    const zip = await createZip([]);

    expect(zip.size).toBe(22);
    expect(await readCentralDirectory(zip)).toEqual([]);
  });

  it("preserves shared binary Blob slices and checksums across repeated exports", async () => {
    const bytes = Uint8Array.from({ length: 131_079 }, (_, index) => (index * 31 + 17) & 255);
    const original = new Blob([bytes]);
    const slice = original.slice(7, 65_543);
    const expected = bytes.slice(7, 65_543);
    bytes.fill(0); // A Blob owns immutable bytes, independent of the source buffer.
    const files = [{ path: "first.bin", blob: slice }, { path: "second.bin", blob: slice }];
    const [first, second] = await Promise.all([createZip(files), createZip(files)]);
    expect(await first.arrayBuffer()).toEqual(await second.arrayBuffer());
    for (const entry of await readCentralDirectory(first)) {
      expect(entry.data).toEqual(expected);
      expect(entry.crc).toBe(crc32(expected));
      expect(entry.localCrc).toBe(entry.crc);
      expect(entry.size).toBe(expected.length);
    }
  });
});

async function readCentralDirectory(zip: Blob) {
  const data = new Uint8Array(await zip.arrayBuffer());
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const decoder = new TextDecoder();
  const end = data.byteLength - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  const count = view.getUint16(end + 10, true);
  expect(view.getUint16(end + 8, true)).toBe(count);
  const centralSize = view.getUint32(end + 12, true);
  let offset = view.getUint32(end + 16, true);
  expect(offset + centralSize).toBe(end);

  const entries = [];
  for (let index = 0; index < count; index += 1) {
    expect(view.getUint32(offset, true)).toBe(0x02014b50);
    const nameLength = view.getUint16(offset + 28, true);
    const size = view.getUint32(offset + 24, true);
    const local = view.getUint32(offset + 42, true);
    expect(view.getUint32(local, true)).toBe(0x04034b50);
    const localNameLength = view.getUint16(local + 26, true);
    // Bit 11 declares UTF-8 names; without it readers must decode CP437.
    expect(view.getUint16(offset + 8, true) & 0x0800).toBe(0x0800);
    expect(view.getUint16(local + 6, true) & 0x0800).toBe(0x0800);
    const dataStart = local + 30 + localNameLength + view.getUint16(local + 28, true);
    entries.push({
      path: decoder.decode(data.subarray(offset + 46, offset + 46 + nameLength)),
      localPath: decoder.decode(data.subarray(local + 30, local + 30 + localNameLength)),
      method: view.getUint16(offset + 10, true),
      localMethod: view.getUint16(local + 8, true),
      compressedSize: view.getUint32(offset + 20, true),
      localSizes: [view.getUint32(local + 18, true), view.getUint32(local + 22, true)],
      crc: view.getUint32(offset + 16, true),
      localCrc: view.getUint32(local + 14, true),
      size,
      data: data.slice(dataStart, dataStart + size),
    });
    offset += 46 + nameLength + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
  }
  return entries;
}
