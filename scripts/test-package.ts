// Verifies the packed npm tarball the way a clean consumer meets it: file surface,
// export resolution, declarations, browser bundling, and a Chromium mount smoke.
// Usage: bun run test:package [--keep-tarball <dir>]
import { chromium, type Browser } from "@playwright/test";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const tsc = join(root, "node_modules/.bin/tsc");
const packageName = "@applauselab/feetbag";
const origin = "https://consumer.feetbag.test";
const loaderBundleLimit = 16 * 1024;

// Exactly what consumers receive. Declarations are emitted per source module.
const requiredFiles = [
  "package.json",
  "README.md",
  "LICENSE",
  "THIRD_PARTY_NOTICES.md",
  "CHANGELOG.md",
  "dist/index.js",
  "dist/runtime/index.js",
  "dist/index.d.ts",
  "dist/loader.d.ts",
];
const allowedPattern = /^dist\/(?:[\w-]+\/)*[\w-]+\.d\.ts$/;

class PackageCheckError extends Error {}

function fail(message: string): never {
  throw new PackageCheckError(message);
}

async function spawn(command: string[], cwd: string) {
  const child = Bun.spawn(command, { cwd, stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1" } });
  const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  return { stdout, output: `${stdout}${stderr}`, code };
}

async function run(command: string[], cwd: string): Promise<string> {
  const { stdout, output, code } = await spawn(command, cwd);
  if (code !== 0) fail(`\`${command.join(" ")}\` exited with ${code} in ${cwd}\n${output}`.trimEnd());
  return stdout;
}

async function step<T>(name: string, action: () => Promise<T>): Promise<T> {
  const result = await action();
  console.log(`✓ ${name}`);
  return result;
}

function keepTarballDir(): string | null {
  const index = process.argv.indexOf("--keep-tarball");
  if (index === -1) return null;
  const dir = process.argv[index + 1];
  if (!dir) fail("--keep-tarball requires a directory");
  return resolve(dir);
}

interface PackResult {
  readonly filename: string;
  readonly shasum: string;
  readonly integrity: string;
  readonly files: ReadonlyArray<{ readonly path: string }>;
}

const consumerSources = {
  "loader-entry.ts": `import {
  mountFeedbackWidget,
  type FeedbackReportPayload,
  type LiveFeedbackWidgetConfig,
  type MountedFeedbackWidget,
} from "${packageName}";

const config: LiveFeedbackWidgetConfig = {
  projectKey: "consumer-smoke",
  environment: "package-test",
  runtimeUrl: new URL("/feetbag-runtime/index.js", location.href).href,
  loadTimeoutMs: 10_000,
  onLoadError: (error: unknown) => console.error("feetbag load error", error),
};
const widget: MountedFeedbackWidget = mountFeedbackWidget(config);
const describe = (payload: FeedbackReportPayload): string => \`\${payload.schemaVersion}:\${payload.title}\`;
Object.assign(window, { feetbagWidget: widget, describeFeedback: describe });
`,
  "runtime-entry.ts": `import {
  mountFeedbackWidget,
  type FeedbackReportPayload,
  type FeedbackWidgetConfig,
  type MountedFeedbackWidget,
} from "${packageName}/runtime";

const config: FeedbackWidgetConfig = { projectKey: "consumer-smoke", environment: "package-test", theme: "blue" };
const widget: MountedFeedbackWidget = mountFeedbackWidget(config);
const priority = (payload: FeedbackReportPayload): string => payload.priority;
Object.assign(window, { feetbagWidget: widget, feedbackPriority: priority });
`,
};

function consumerTsconfig(moduleResolution: "Bundler" | "NodeNext") {
  return {
    compilerOptions: {
      target: "ES2022",
      module: moduleResolution === "NodeNext" ? "NodeNext" : "ESNext",
      moduleResolution,
      lib: ["ES2022", "DOM", "DOM.Iterable"],
      types: [],
      strict: true,
      noEmit: true,
      skipLibCheck: false,
    },
    include: ["src/*.ts"],
  };
}

async function typecheckCommand(consumer: string, moduleResolution: "Bundler" | "NodeNext") {
  const config = join(consumer, `tsconfig.${moduleResolution.toLowerCase()}.json`);
  await writeFile(config, JSON.stringify(consumerTsconfig(moduleResolution), null, 2));
  return [tsc, "--project", config];
}

// Known limitation: emitted declarations use extensionless relative imports
// (src/ imports omit extensions), which NodeNext rejects with TS2834/TS2835 in the
// package declarations. The only accepted consequence is TS2353 on the consumer's
// LiveFeedbackWidgetConfig literal, whose unresolved base type drops projectKey.
// Anything else (another code, another file, a tsc crash) fails the check.
const nodeNextLimitation = /^node_modules\/@applauselab\/feetbag\/dist\/(?:index|loader)\.d\.ts\(\d+,\d+\): error (TS2834|TS2835): Relative import paths need explicit file extensions/;
const nodeNextConsequence = /^(?:.*\/)?src\/loader-entry\.ts\(\d+,\d+\): error (TS2353): .*'LiveFeedbackWidgetConfig'\.$/;

async function probeNodeNext(consumer: string) {
  const command = await typecheckCommand(consumer, "NodeNext");
  const { output, code } = await spawn(command, consumer);
  if (code === 0) {
    console.log("✓ type-check both entries (moduleResolution NodeNext) - now passes; make it a hard gate in scripts/test-package.ts");
    return;
  }
  const lines = output.split("\n").map(line => line.trim()).filter(Boolean);
  const codes = new Set<string>();
  const unexpected = lines.filter(line => {
    const match = nodeNextLimitation.exec(line) ?? nodeNextConsequence.exec(line);
    if (match) codes.add(match[1]!);
    return !match;
  });
  if (code !== 2 || unexpected.length || !(codes.has("TS2834") || codes.has("TS2835"))) {
    fail(`NodeNext type-check failed beyond the known extensionless-import limitation (tsc exit ${code}).\n${unexpected.length ? unexpected.join("\n") : output}`.trimEnd());
  }
  console.log(`⚠ type-check (moduleResolution NodeNext) fails only with the known extensionless-import limitation (${[...codes].sort().join(", ")}); see README "Package support"`);
}

async function smokeBrowser(consumer: string, installed: string) {
  let browser: Browser;
  try {
    browser = await chromium.launch();
  } catch (error) {
    fail(`Chromium is unavailable; run \`bun run test:e2e:install\`.\n${error instanceof Error ? error.message : String(error)}`);
  }
  const assets: Record<string, string> = {
    "/loader-entry.js": join(consumer, "out/loader-entry.js"),
    "/runtime-entry.js": join(consumer, "out/runtime-entry.js"),
    "/feetbag-runtime/index.js": join(installed, "dist/runtime/index.js"),
  };
  try {
    for (const entry of ["runtime-entry", "loader-entry"]) {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
      await page.route(`${origin}/**`, async route => {
        const { pathname } = new URL(route.request().url());
        if (pathname === "/") {
          return route.fulfill({ contentType: "text/html", body: `<!doctype html><title>Consumer</title><script type="module" src="/${entry}.js"></script>` });
        }
        const asset = assets[pathname];
        if (!asset) return route.fulfill({ status: 404, body: "not found" });
        return route.fulfill({ contentType: "text/javascript", body: await readFile(asset, "utf8") });
      });
      await page.goto(`${origin}/`);
      try {
        await page.locator(".afw-trigger").waitFor({ state: "visible", timeout: 15_000 });
      } catch {
        fail(`${entry} did not mount the widget (.afw-trigger not visible).${errors.length ? `\nPage errors:\n${errors.join("\n")}` : ""}`);
      }
      if (errors.length) fail(`${entry} logged errors:\n${errors.join("\n")}`);
      await page.close();
      console.log(`  ${entry}: widget mounted`);
    }
  } finally {
    await browser.close();
  }
}

async function main() {
  const keepDir = keepTarballDir();
  const temp = await mkdtemp(join(tmpdir(), "feetbag-package-"));
  try {
    await step("build", () => run([process.execPath, "run", "build"], root));

    // npm pack runs only prepack/prepare/postpack (prepublishOnly is publish-only);
    // --ignore-scripts guarantees the packed bytes are the build just verified.
    const packDir = join(temp, "pack");
    await mkdir(packDir);
    const pack = await step("pack tarball", async () => {
      const [result] = JSON.parse(await run(["npm", "pack", "--json", "--ignore-scripts", "--pack-destination", packDir], root)) as PackResult[];
      if (!result) fail("npm pack returned no tarball");
      return result;
    });
    const tarball = join(packDir, pack.filename);
    const tarballBytes = await readFile(tarball);
    const sha256 = createHash("sha256").update(tarballBytes).digest("hex");

    await step("tarball contains exactly the published surface", async () => {
      const paths = pack.files.map(file => file.path);
      const missing = requiredFiles.filter(path => !paths.includes(path));
      const unexpected = paths.filter(path => !requiredFiles.includes(path) && !allowedPattern.test(path));
      if (missing.length || unexpected.length) {
        fail(`Unexpected tarball contents.\nMissing: ${missing.join(", ") || "none"}\nUnexpected: ${unexpected.join(", ") || "none"}`);
      }
      const manifest = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as {
        main: string;
        types: string;
        exports: Record<string, Record<string, string>>;
      };
      const referenced = [
        ["main", manifest.main],
        ["types", manifest.types],
        ...Object.entries(manifest.exports).flatMap(([entry, conditions]) =>
          Object.entries(conditions).map(([condition, path]) => [`exports["${entry}"].${condition}`, path])),
      ] as const;
      const dangling = referenced.filter(([, path]) => !paths.includes(path.replace(/^\.\//, "")));
      if (dangling.length) fail(`package.json references files missing from the tarball:\n${dangling.map(([field, path]) => `${field} -> ${path}`).join("\n")}`);
    });

    const consumer = join(temp, "consumer");
    const installed = join(consumer, "node_modules", packageName);
    await step("install tarball into a clean consumer", async () => {
      await mkdir(join(consumer, "src"), { recursive: true });
      await writeFile(join(consumer, "package.json"), JSON.stringify({ name: "feetbag-consumer", private: true, type: "module" }, null, 2));
      await run([process.execPath, "add", tarball], consumer);
      for (const [name, source] of Object.entries(consumerSources)) await writeFile(join(consumer, "src", name), source);
    });

    await step("type-check both entries (moduleResolution Bundler, skipLibCheck false)", async () => {
      await run(await typecheckCommand(consumer, "Bundler"), consumer);
    });
    await probeNodeNext(consumer);

    await step("bundle both entries for the browser", async () => {
      await run([process.execPath, "build", "src/loader-entry.ts", "src/runtime-entry.ts", "--outdir", "out", "--target", "browser", "--format", "esm"], consumer);
      const loader = await readFile(join(consumer, "out/loader-entry.js"), "utf8");
      const runtime = await readFile(join(consumer, "out/runtime-entry.js"), "utf8");
      const loaderSize = Buffer.byteLength(loader);
      if (loaderSize > loaderBundleLimit) fail(`Loader bundle is ${loaderSize} bytes (limit ${loaderBundleLimit}); the live loader must stay thin.`);
      if (loader.includes("afw-trigger")) fail("Loader bundle contains widget runtime code; the live loader must only import the runtime at run time.");
      if (!runtime.includes("afw-trigger")) fail("Pinned-runtime bundle does not contain the widget runtime.");
      const license = (await readFile(join(root, "LICENSE"), "utf8")).trim();
      const installedRuntime = await readFile(join(installed, "dist/runtime/index.js"), "utf8");
      if (!installedRuntime.startsWith(`/*!\n${license}`)) fail("Packed dist/runtime/index.js does not start with the licence notice header.");
      if (!runtime.includes(license.split("\n")[0]!) || !runtime.includes("Permission is hereby granted")) {
        fail("Consumer pinned-runtime bundle dropped the licence notice header.");
      }
      console.log(`  loader bundle ${loaderSize} bytes, pinned-runtime bundle ${Buffer.byteLength(runtime)} bytes`);
    });

    await step("mount both bundled entries in Chromium", () => smokeBrowser(consumer, installed));

    if (keepDir) {
      await mkdir(keepDir, { recursive: true });
      await copyFile(tarball, join(keepDir, pack.filename));
      console.log(`Kept tested tarball: ${join(keepDir, pack.filename)}`);
    }
    console.log(`\nPackage OK: ${pack.filename}\n  sha256    ${sha256}\n  shasum    ${pack.shasum}\n  integrity ${pack.integrity}`);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

try {
  await main();
} catch (error) {
  console.error(`\n✗ Package check failed: ${error instanceof PackageCheckError ? error.message : error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
}
