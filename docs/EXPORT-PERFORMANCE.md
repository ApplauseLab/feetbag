# ZIP Export: Measured Costs And Decision

Measured **2026-12-08**, macOS arm64, Bun 1.4.0, local Chrome 158. Baseline is
`src/export/zip.ts` at `d16b4f0` (also unchanged by the subsequent draft squash).
The comparison is this change: retain source Blobs as ZIP entry parts instead of
`ArrayBuffer.slice()` copies, and calculate CRC with an indexed byte loop instead
of a `for…of` iterator. ZIP layout, filenames, checksums, and public interfaces are unchanged.

## Decision

Ship the small copy/CRC improvement. Keep the existing snapshot-to-Blob interface;
do not introduce worker ownership, progress/cancellation, streaming downloads, or
browser-specific file handles in this maintenance change. This is a measured
reduction in cost, **not** a claim that large exports are memory-bounded or nonblocking.

## Reproduce In Bun

Each sample runs in a fresh process. Four workloads × three samples per variant;
tables show medians. Inputs are deterministic, nonempty byte patterns in immutable
Blobs. Stored ZIP entries are uncompressed, so compressibility does not affect output.
A 256 KiB warm-up precedes input construction; construction and explicit pre-run GC
are excluded from elapsed time. The runner instruments the existing private CRC call
in memory rather than maintaining a second implementation.

```sh
git show d16b4f0:src/export/zip.ts > "$TMPDIR/feetbag-zip-before.ts"
bun tests/benchmarks/zip-export.ts "$TMPDIR/feetbag-zip-before.ts" --matrix
bun tests/benchmarks/zip-export.ts src/export/zip.ts --matrix
```

A single sample accepts file count and MiB per file, for example:

```sh
bun tests/benchmarks/zip-export.ts src/export/zip.ts 4 16
```

### Elapsed And CRC Time (milliseconds)

| Files × MiB | Baseline elapsed | Changed elapsed | Baseline CRC | Changed CRC |
| --- | ---: | ---: | ---: | ---: |
| 1 × 16 | 217.6 | 98.1 | 208.6 | 92.9 |
| 1 × 64 | 838.9 | 370.0 | 797.4 | 353.6 |
| 4 × 16 | 640.7 | 619.3 | 599.7 | 599.2 |
| 1 × 128 | 2361.2 | 739.4 | 2192.9 | 704.7 |

The multi-entry CRC result did not materially improve in this Bun run: JIT/runtime
and workload shape matter. Do not extrapolate a uniform speedup from one large file.

### Whole-Process RSS (MiB)

| Files × MiB | Baseline before export | Baseline high-water | Changed before export | Changed high-water |
| --- | ---: | ---: | ---: | ---: |
| 1 × 16 | 69.9 | 130.5 | 60.5 | 77.0 |
| 1 × 64 | 165.8 | 420.2 | 156.5 | 221.0 |
| 4 × 16 | 134.0 | 420.5 | 124.6 | 221.2 |
| 1 × 128 | 294.0 | 970.9 | 284.5 | 413.0 |

RSS includes the engine, input Blobs, retained allocations, and output. High-water
is `process.resourceUsage().maxRSS / 1024` on this Bun/macOS run; it is not isolated
JavaScript heap usage or browser memory. Source construction can set a prior peak,
so the runner emits both before/after high-water values as well as current RSS.
Blob backing storage and GC differ by runtime: these figures establish this
process's behavior, not a browser RAM guarantee.

## Chrome Main-Thread CRC

Playwriter invoked the two actual CRC functions in Chrome 158, exposing them only
in temporary benchmark bundles. The same 64 MiB byte array was checksummed three
times per variant, alternating baseline/changed with a 256 KiB warm-up each time.
The helper is `tests/benchmarks/zip-browser.ts::measureCrc`.

| Variant | Samples (ms) | Median (ms) | CRC-32 |
| --- | --- | ---: | ---: |
| Baseline | 1336.0, 1378.0, 1382.1 | 1378.0 | 2515512073 |
| Changed | 388.8, 417.0, 398.8 | 398.8 | 2515512073 |

To reproduce, transpile each source to a temporary browser module after replacing
`function crc32(data:` with `export function crc32(data:`. Build the browser helper,
serve/route those three modules on a local test origin, and call:

```js
import { crc32 as before } from "./before.js";
import { crc32 as after } from "./after.js";
import { measureCrc } from "./zip-browser.js";
console.log(measureCrc(before, after, 64));
```

No production CRC export is added. A separate background-tab full-export timing
attempt was discarded: browser scheduling/Blob-read delays varied from hundreds
of milliseconds to tens of seconds, making those timings unsuitable for comparison.
The synchronous CRC measurements avoid that asynchronous scheduling ambiguity.
Browser heap metrics were not used as a proxy for Blob-backed resident memory.

## Remaining Cost And Scope

- The writer still reads each attachment into an `ArrayBuffer` for CRC. It no
  longer retains an additional sliced buffer for every entry; the output parts
  refer to the original immutable Blobs. Browser/runtime Blob construction can
  still materialize or copy backing storage.
- The export snapshot retains input Blobs, and the final ZIP is a Blob. This is
  not a bounded-memory streaming pipeline. GC timing can overlap multiple temporary
  byte buffers; there is no promise that only one buffer is resident at a time.
- CRC remains synchronous O(total bytes) work on the calling thread. Roughly
  399 ms for 64 MiB in the measured Chrome run is still visibly blocking. A product
  requirement for sub-50 ms tasks at that size calls for bounded work slices or a
  worker, with explicit cancellation/lifetime tests and transfer/backpressure design.
- ZIP entries use method 0 (stored), with no compression or ZIP64 support. Size
  and offset fields are 32-bit; entry counts and UTF-8 name lengths are 16-bit.
  Names set the UTF-8 flag (bit 11). The writer rejects archives that reach these
  limits (all-ones counts, sizes and offsets are ZIP64 sentinels) with
  `ZipLimitError` from Blob sizes, before reading any bytes. Browser
  memory/storage limits may be reached much earlier. “Multiple artifacts” does
  not mean unlimited archive size.
- Streaming download support, ZIP64, compression, and worker
  scheduling are separate product/format work. They are not prerequisites for
  removing the confirmed redundant copies, and are not represented as implemented.

Correctness remains covered by central-directory/local-header parsing, independent
`node:zlib` CRC-32 comparison, Python `zipfile` decoding, limit rejection, empty/UTF-8 entries, binary Blob slices and repeated
exports, snapshot tests, and Chromium download/export flows. Timing measurements
are manual evidence, not flaky performance assertions in CI.
