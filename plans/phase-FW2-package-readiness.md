# Phase FW2 - Package Readiness

Historical plan. Registry and hosting defaults are superseded by the public npm,
explicit self-hosting configuration in [README](../README.md). GSAP has since
been replaced with native browser animation.

Prepare `@applauselab/feetbag` to be consumed from GitHub Packages by any Applause staging app while allowing Feetbag runtime updates without host app redeploys. The vanilla `mountFeedbackWidget(config)` interface remains the host-facing seam.

## Decisions

| Area | Decision | Rationale |
| --- | --- | --- |
| Package registry | Publish `@applauselab/feetbag` to GitHub Packages under `https://npm.pkg.github.com`. | GitHub Packages expects the npm scope to match the GitHub owner namespace. The remote is `ApplauseLab/feetbag`, so the package scope is `@applauselab`. |
| Public interface | Keep `mountFeedbackWidget(config)` as the package-root entrypoint, implemented by a tiny live loader. | Host apps still learn one function, but the implementation can move behind a hosted runtime manifest. |
| Hosted runtime | Deploy browser ESM runtime assets to private S3 and update channel manifests on demand. | AWS matches the existing ApplauseLab infrastructure, keeps the bucket private, and supports rollbacks by repointing a manifest. |
| Pinned fallback | Export the bundled widget at `@applauselab/feetbag/runtime`. | Sensitive hosts can pin runtime behavior and avoid CSP/runtime-loading risk. |
| Module format | Ship ESM only from `dist/index.js` and `dist/runtime/index.js`. | The repo already uses ESM and modern browser APIs. Adding CommonJS would create a compatibility surface that no current consumer needs. |
| Type declarations | Emit `.d.ts` declarations into `dist/`. | Consumers need typed config and payload contracts without importing TypeScript source. |
| Build tool | Use Bun for the JavaScript bundle and TypeScript for declarations. | This avoids adding a bundler dependency while producing publishable JavaScript and declaration files. |
| Runtime dependencies | Bundle `gsap` into the runtime artifact. | The hosted runtime must be self-contained because remote ESM imports cannot rely on each host app's bundler or import map. |
| Published contents | Publish only `dist/`, `README.md`, and `package.json` metadata. | Keeps the package small and avoids shipping tests, plans, opencode files, and local docs. |
| Automation | Add a `prepublishOnly` verification script. | Prevents accidental publish of untested or unbuilt artifacts. |

## 0.1 Why ESM Only

Feetbag is a browser widget built around modern DOM, canvas, media capture, and ESM host apps. The package should be easy to import from Vite, Next client components, and plain script bundlers. Shipping CommonJS would add another interface with no current caller, which reduces locality and increases verification cost.

## 0.2 Why Use A Live Loader

The package is useful because host apps do not need to learn the annotation editor, recording implementation, element picker, or ZIP export details. `mountFeedbackWidget(config)` remains the external seam. The package-root module becomes a small adapter that loads the current hosted runtime from a channel manifest, which lets us update or roll back Feetbag without redeploying every host app.

## Architecture

```text
Host app
  |
  | import { mountFeedbackWidget } from "@applauselab/feetbag"
  v
dist/index.js loader
  |
  | fetch channels/staging.json
  v
https://feedback.example.com/channels/staging.json
  |
  | import runtimeUrl
  v
https://feedback.example.com/releases/<git-sha>/index.js
```

The package should be consumable without a backend, auth, or global CSS import. CSS remains self-contained through the existing injected style block. Hosts that cannot allow remote ESM imports can import `@applauselab/feetbag/runtime` instead.

## Workstreams

### A. Build And Type Outputs

Goal: produce publishable loader and runtime artifacts from the current source.

- Update `package.json` scripts for clean, loader build, runtime build, and declaration generation.
- Update `tsconfig.json` so declaration emit targets `dist/` and excludes tests from publish output.
- Keep tests compiling against source during development.

### B. Registry And Package Metadata

Goal: make the package valid for GitHub Packages.

- Remove `private: true`.
- Point `main`, `types`, and `exports` to the loader and expose `./runtime` as the pinned fallback.
- Add repository, license placeholder, files, and `publishConfig.registry` metadata.
- Add `.npmrc` scope registry mapping without committing tokens.

### C. Consumer Documentation

Goal: explain installation and use across common host apps.

- Add GitHub Packages install instructions.
- Add Vite/React, Next client component, and plain TypeScript usage notes.
- Keep local-only privacy guarantees visible.

### D. AWS Hosted Runtime Deployment

Goal: make runtime updates possible without host app redeploys.

- Add an AWS deploy script and workflow that publish runtime assets to private S3.
- Write a channel manifest containing the current runtime URL.
- Document CSP, signed URL/proxy requirements, and rollback behavior.

## Tests

- `bun run test`
- `bun run typecheck`
- `bun run build`
- `bun pm pack --dry-run` if available, otherwise inspect `dist/` and package metadata manually.

## Open Questions

- OQ-1: Which license should the public package declare before external distribution?
- OQ-2: Should package publish automation run on tags, releases, or manual dispatch?

## Out Of Scope

- Hosted submission adapters.
- App-provided metadata.
- CommonJS output.
- npm package publish automation workflow.
- Internal annotation architecture refactors.

## Files Touched

- `package.json`
- `tsconfig.json`
- `.npmrc`
- `README.md`
- `plans/phase-FW2-package-readiness.md`
- `src/loader.ts`
- `.github/workflows/deploy-runtime-aws.yml`
- `scripts/deploy-runtime-aws.sh`
- `docs/HOSTED-RUNTIME.md`

## Slice Gate

1. `@applauselab/feetbag` builds a live loader at `dist/index.js`.
2. The pinned runtime builds to `dist/runtime/index.js` and is exported as `@applauselab/feetbag/runtime`.
3. The package metadata points consumers at `dist/`, not `src/`.
4. GitHub Packages registry configuration is present without secrets.
5. AWS deployment can publish a runtime release and channel manifest.
6. Existing widget and loader tests plus typecheck pass.
7. The README tells another app how to install and mount the widget in live or pinned mode.
