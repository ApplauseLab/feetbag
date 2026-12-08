/** Pass the two private CRC functions exposed by temporary benchmark-only bundles. */
export function measureCrc(before: (data: Uint8Array) => number, after: (data: Uint8Array) => number, fileMiB = 64) {
  const bytes = new Uint8Array(fileMiB * 2 ** 20);
  for (let index = 0; index < bytes.length; index++) bytes[index] = (index * 31 + 17) & 255;
  const results = [];
  for (let repeat = 0; repeat < 3; repeat++) {
    for (const [variant, crc] of [["before", before], ["after", after]] as const) {
      crc(bytes.subarray(0, 256 * 1024));
      const start = performance.now();
      const checksum = crc(bytes);
      results.push({ variant, repeat, elapsedMs: performance.now() - start, checksum });
    }
  }
  return { userAgent: navigator.userAgent, fileMiB, results };
}
