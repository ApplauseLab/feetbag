// Hosted bundles must carry licence notices even when served without npm metadata.
const root = new URL("../", import.meta.url);
const runtime = Bun.file(new URL("dist/runtime/index.js", root));
const [license, notices, source] = await Promise.all([
  Bun.file(new URL("LICENSE", root)).text(),
  Bun.file(new URL("THIRD_PARTY_NOTICES.md", root)).text(),
  runtime.text(),
]);
await Bun.write(runtime, `/*!\n${license}\n${notices}\n*/\n${source}`);
