/** Manual benchmark, not a test: each matrix sample runs in a fresh Bun process. */
import { resolve } from "node:path";

const args = process.argv.slice(2);
const sourcePath = resolve(args[0] ?? "src/export/zip.ts");
if (args[1] === "--matrix") {
  for (const [count, mib] of [[1, 16], [1, 64], [4, 16], [1, 128]]) {
    for (let repeat = 0; repeat < 3; repeat++) {
      const child = Bun.spawn([process.execPath, import.meta.path, sourcePath, String(count), String(mib)], { stdout: "pipe", stderr: "inherit" });
      const output = await new Response(child.stdout).text();
      if (await child.exited !== 0) throw new Error("Benchmark subprocess failed");
      process.stdout.write(output);
    }
  }
} else {
  const count = Number(args[1] ?? 1);
  const mib = Number(args[2] ?? 64);
  const source = await Bun.file(sourcePath).text();
  const crcLine = "const crc = crc32(data);";
  if (!source.includes(crcLine)) throw new Error("CRC instrumentation point changed; update benchmark");
  // Instrument only the private CRC call, without keeping a second ZIP implementation.
  const instrumented = source.replace(crcLine, "const start = performance.now(); const crc = crc32(data); globalThis.__zipCrcTime(performance.now() - start);");
  const js = new Bun.Transpiler({ loader: "ts" }).transformSync(instrumented);
  const { createZip } = await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);
  let crcMs = 0;
  Object.assign(globalThis, { __zipCrcTime: (ms: number) => { crcMs += ms; } });
  await createZip([{ path: "warmup", blob: new Blob([new Uint8Array(256 * 1024)]) }]);
  const files = Array.from({ length: count }, (_, index) => {
    const bytes = new Uint8Array(mib * 1024 * 1024);
    for (let offset = 0; offset < bytes.length; offset++) bytes[offset] = (offset * 31 + index * 17) & 255;
    return { path: `recordings/sample-${index}.webm`, blob: new Blob([bytes]) };
  });
  Bun.gc(true);
  const before = process.memoryUsage();
  const peakBefore = process.resourceUsage().maxRSS;
  crcMs = 0;
  const start = performance.now();
  let timerDelayMs = 0;
  const timer = new Promise<void>((done) => setTimeout(() => { timerDelayMs = performance.now() - start; done(); }, 0));
  const zip: Blob = await createZip(files);
  const elapsedMs = performance.now() - start;
  const after = process.memoryUsage();
  const peakAfter = process.resourceUsage().maxRSS;
  await timer;
  console.log(JSON.stringify({ runtime: `Bun ${Bun.version}`, platform: `${process.platform}/${process.arch}`, source: sourcePath, count, fileMiB: mib, inputMiB: count * mib, outputBytes: zip.size, elapsedMs, crcMs, timerDelayMs, rssBeforeMiB: before.rss / 2 ** 20, rssAfterMiB: after.rss / 2 ** 20, highWaterBeforeMiB: peakBefore / 1024, highWaterAfterMiB: peakAfter / 1024 }));
}
