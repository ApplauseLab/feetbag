<p align="center">
  <img src="assets/brand/green-gradient/icon-256.png" width="128" height="128" alt="Feetbag">
</p>

# Feetbag

Local feedback capture for staging apps. Feedback stays in the browser until exported. Live updates load code from your own runtime host; no hosted service is provided.

## Install

Feetbag is available on [public npm](https://www.npmjs.com/package/@applauselab/feetbag)
as `@applauselab/feetbag`. Install with any package manager (npm, Yarn, pnpm, or Bun):

```sh
npm install @applauselab/feetbag
```

Public npm installs require no registry token. Start with the
[installation guide](https://feetbag.applauselab.ai/docs/getting-started/installation/)
or [framework examples](https://feetbag.applauselab.ai/docs/getting-started/frameworks/).
To run the local demo from source, clone this repository, run
`bun install --frozen-lockfile`, then `bun run demo`.

### Package support

The package is ESM-only and browser-only. Its TypeScript declarations are verified
with `moduleResolution: "Bundler"`, `"NodeNext"` and `"Node16"`, with library
checking enabled. These resolution modes do not make the browser runtime usable
in Node.js.
Notable changes are listed in the [changelog](CHANGELOG.md).

## Usage: Live Updates

The package root is a small live loader. Host apps install it once and explicitly
configure a self-hosted manifest. Updating that manifest updates the widget on
the next page load without redeploying the host apps. See [Self-hosting](docs/HOSTED-RUNTIME.md).

```ts
import { mountFeedbackWidget } from "@applauselab/feetbag";

const feedbackWidget = mountFeedbackWidget({
  projectKey: "my-app",
  manifestUrl: "https://feedback.example.com/channels/staging.json",
  environment: "staging",
  release: import.meta.env.VITE_APP_VERSION,
});

// Optional, for SPA teardown/HMR.
feedbackWidget.unmount();
```

Setting `enabled: false` skips loading entirely. `loadTimeoutMs` (default 8000) covers manifest retrieval, runtime retrieval, and module evaluation. Unmounting cancels pending requests and prevents late mounting or load-error callbacks. Signals supplied in request options remain effective alongside the loader's own cancellation.

Fetch-mode module blob URLs are released after import, failure, or cancellation. Native JavaScript module evaluation cannot itself be cancelled: a timed-out module may still execute its top-level code, but the loader will not mount it. Loader changes require updating the installed package; hosted runtime deployment alone does not update the loader.

If the runtime implements a loader protocol the installed package does not support, the loader does not mount it and reports `FeetbagRuntimeIncompatibleError` through `onLoadError`: upgrade the package or select a compatible channel. A manifest may declare an optional numeric `protocol` so the loader refuses before downloading the runtime. Compatibility verification covers the current loader and runtime; see [ADR 0002](docs/adr/0002-loader-runtime-protocol.md).

There is no default runtime host. Supply `manifestUrl` or `runtimeUrl`; missing
configuration reports an error through `onLoadError` without making a network
request. Select a channel through its manifest URL (for example,
`/channels/prod.json`), not a `channel` option.

```ts
mountFeedbackWidget({
  projectKey: "my-app",
  environment: "staging",
  manifestUrl: "https://feedback.example.com/channels/staging.json",
});
```

```ts
mountFeedbackWidget({
  projectKey: "my-app",
  environment: "staging",
  runtimeUrl: "https://feedback.example.com/releases/<git-sha>/index.js",
});
```

For private AWS hosting, pass a signed or app-proxied `manifestUrl`. If the runtime endpoint requires headers, use fetch mode:

```ts
mountFeedbackWidget({
  projectKey: "my-app",
  environment: "staging",
  manifestUrl: "/internal/feetbag/manifest",
  manifestRequestInit: { credentials: "include" },
  runtimeLoadMode: "fetch",
  runtimeRequestInit: { credentials: "include" },
});
```

## Usage: Pinned Runtime

Apps that cannot allow remote ESM loading can bundle the runtime directly. This mode requires a host app redeploy to receive Feetbag updates.

```ts
import { mountFeedbackWidget } from "@applauselab/feetbag/runtime";

const feedbackWidget = mountFeedbackWidget({ projectKey: "my-app", environment: "staging" });
```

## Theme

The widget ships three brand themes. Each pairs a logo set in `assets/brand/` with the widget colours:

| Theme | Logo assets | Look |
| --- | --- | --- |
| `green-gradient` (default) | `assets/brand/green-gradient/` | Dark-to-green gradient tile, green gradient buttons |
| `green` | `assets/brand/green/` | Bright green `#00ff4e` on charcoal `#1a1a1a` |
| `blue` | `assets/brand/` | Navy tile, blue gradient buttons |

```ts
mountFeedbackWidget({ projectKey: "my-app", manifestUrl: "https://feedback.example.com/channels/staging.json", theme: "blue" });
```

Change the default for every host app with `DEFAULT_THEME` in `src/widget/theme.ts`. To add a theme, add its tokens to `THEMES` there and its icon to `src/widget/logo.ts`. The demo accepts `?theme=<name>`.

## CSP

Apps using live updates must allow the hosted runtime origin:

- `connect-src https://feedback.example.com` for manifest and runtime fetches (replace with your host).
- `script-src https://feedback.example.com` for direct ESM runtime imports.
- `script-src blob:` when using `runtimeLoadMode: "fetch"`.
- `font-src https://fonts.gstatic.com` to use the Geist sans typeface. Without it, the widget falls back to local sans-serif fonts.
- `blob:` if the app restricts media or download URLs.

### React/Vite

Mount once from a browser-only effect and unmount during cleanup:

```tsx
import { useEffect } from "react";
import { mountFeedbackWidget } from "@applauselab/feetbag";

export function FeedbackWidget() {
  useEffect(() => {
    const widget = mountFeedbackWidget({
      projectKey: "my-app",
      manifestUrl: "https://feedback.example.com/channels/staging.json",
      environment: import.meta.env.MODE,
      release: import.meta.env.VITE_APP_VERSION,
    });

    return () => widget.unmount();
  }, []);

  return null;
}
```

### Next.js

Use a client component so the widget only runs in the browser:

```tsx
"use client";

import { useEffect } from "react";
import { mountFeedbackWidget } from "@applauselab/feetbag";

export function FeedbackWidget() {
  useEffect(() => {
    const widget = mountFeedbackWidget({ projectKey: "my-app", environment: "staging", manifestUrl: "https://feedback.example.com/channels/staging.json" });
    return () => widget.unmount();
  }, []);

  return null;
}
```

The reviewer collects element comments, screenshots, and screen recordings, then clicks `Export`. The widget downloads one local `.zip` containing `feedback.json` plus captured screenshots and recordings.

Committed feedback is saved locally in IndexedDB and restored after route changes, widget remounts, refreshes, and browser restarts. Drafts are scoped by origin, project, environment, and review session. When a page carrying `feedbackSession` navigates to another page without that query parameter, Feetbag continues the active session draft. Export does not remove the draft; use the in-widget `Clear feedback` confirmation to delete it. Unfinished text fields and captures that are still in progress are not persisted. If browser storage is unavailable, Feetbag remains usable in memory and warns the reviewer to export before leaving.

Reviewers can also click `Add screenshot`, choose `Entire surface` or `Area`, grant browser screen-capture permission, annotate the capture with a floating toolbar, and save the marked-up screenshot into the feedback package. `Entire surface` means all of the surface selected in the browser share dialog, normally `Current Tab`; it does not guarantee a monitor-wide screenshot. Browser-controlled window or screen capture may include browser UI, which Feetbag cannot suppress. Saved screenshots show as previews with an `Edit screenshot` action that reopens the same full-screen editor. Host apps can provide a custom screenshot source with `screenshotProvider` if they already have capture tooling.

Starting a recording first shows in-widget permission copy, then asks for a new screen share and microphone access. Each recording owns that capture rather than reusing a screenshot share. Current Chromium uses Web Audio to mix browser-provided display audio and microphone narration into one recorder audio track; microphone denial and unavailable display audio degrade to the remaining source or video-only. The toolbar shows elapsed time and separate microphone/display-audio status, and microphone mute changes the mix gain without ending microphone capture.

Feetbag prefers WebM with Opus and falls back to another `MediaRecorder` format supported by the browser. After recording stops, preview, download, JSON metadata, and ZIP paths use the container identity reported by the recorder or its chunks; output with an unknown identity is rejected instead of being mislabeled. Primary recording previews are audible; navigation thumbnails are muted. Mixed-audio behavior is covered by session/widget tests and Chromium fake-media flows; physical-device/share-dialog audibility remains an environment-specific acceptance check. Non-Chromium behavior is capability-based rather than guaranteed.

While recording, reviewers can draw, circle, rectangle, arrow, or add text to the live overlay. `Navigate` leaves the page interactive for scrolling and host controls; `Select` enables canvas selection, movement, four-corner resizing, text editing, keyboard deletion, and Escape deselection without stopping the recording. Move and resize previews update continuously and each completed manipulation is one Undo step. Double-click selected-mode text to edit it in place; blank text deletes the annotation and Escape cancels the edit.

Press `?` or click the toolbar’s help button for annotation shortcuts. Use `1`/`V` Select, `2`/`D` Draw, `3`/`C` Circle, `4`/`R` Rectangle, `5`/`A` Arrow, or `6`/`T` Text. During recording, `0`/`H` switches to Navigate, where shortcuts only apply while the toolbar has focus. Use `Ctrl+Z` to undo and `Ctrl+Enter` to confirm text or save a screenshot (use `⌘` instead of `Ctrl` on macOS). `Esc` clears a selection or gesture before cancelling a screenshot.

Recording annotations are pinned to window page coordinates: a mark made over page content scrolls out of the viewport and returns with that content, while marks made at different document positions remain independent. The overlay canvas and toolbar remain fixed to the viewport, and selections, active transforms, drawing/shape previews, and text editors stay aligned while the window scrolls. Scrolling alone does not mutate annotation geometry.

During a recording, SPA navigation switches annotations and Undo history by page (origin, pathname, query, and hash). Leaving a page hides its marks; returning restores them. Unfinished gestures, text edits, and selections are cancelled on route changes while the recording and toolbar continue. History API navigation, Back/Forward, and hash routes are supported. This does not keep an active recording alive across a full page reload.

Recording annotations guide the live session only. DOM element attachment, special handling for fixed or sticky elements, nested scrolling containers, annotation persistence in JSON, and annotation burn-in to exported recordings are out of scope.

The JSON includes:

- `page.route`, `page.pathname`, `page.search`, `page.title`, and `url` so you can navigate back to the exact screen.
- `elementComments`, grouped by selected element and capture page, with multiple comments per element.
- Human-readable element context: accessible label, role, id/class/name/placeholder, nearby text, ancestors, viewport rectangle, scroll offset, and a screenshot hint.
- `screenshots` metadata when screenshots are captured: filenames (extension from each file's image type: annotated renders are PNG; an annotated original's extension comes from its Blob type, so an untyped provider Blob is named `.png`), dimensions, byte size, content type, annotation flag, annotation count, notes, capture-page context, and full annotation layer data.
- `recordings` metadata when recordings are captured: filenames, content type/MIME type, byte size, duration, creation time, start/end page context, and the microphone/display audio sources actually connected to the recorder output.

Browsers do not allow silent screenshots or recordings from arbitrary pages. Visual capture is explicit and permission-gated, and screen capture requires HTTPS except on `localhost`. Display audio depends on browser support, the selected surface, and the share-dialog audio choice.

## Development

- Run `bun install --frozen-lockfile`, then `bun run demo` and open `http://localhost:4173/`. The demo always uses the locally built runtime.
- For watch mode, run `bun run dev:widget` and `bun run dev:website` in separate terminals.
- `bun run test` runs the widget tests with the browser-like test setup.
- `bun run test:e2e` builds the bundles, serves the demo on port 4317 (override with `E2E_PORT`), and runs the Playwright UI tests in Chromium with fake screen and microphone capture. Run `bun run test:e2e:install` once to download Chromium.
- `bun run typecheck` runs TypeScript without emitting files.
- `bun run build` writes the live loader, pinned runtime, and declaration files to `dist/`.
- `bun run test:package` builds and packs the npm tarball, checks its file list and `exports`, installs it into a clean temporary consumer, type-checks and bundles both entry points, and mounts each in Chromium. It needs registry access for dependencies and the Playwright Chromium. It rebuilds `dist/` (removing it first), so do not run it alongside `bun run dev:widget` or a served demo.
- Publication remains a maintainer decision: the manually dispatched `Release Package` workflow (`.github/workflows/release-package.yml`) reruns all checks and defaults to `npm publish --dry-run`; a real run publishes the tested tarball from the `npm` GitHub Environment. A dry run for an already-published version fails at the unpublished-version check by design. The `main`-only guard is advisory until the one-time setup in [CONTRIBUTING](CONTRIBUTING.md#publishing) exists. Record notable changes in `CHANGELOG.md`.
- `docs/HOSTED-RUNTIME.md` describes the AWS runtime deployment.

### Source layout

`src/index.ts` is the pinned-runtime entry and only re-exports the public types and `mountFeedbackWidget`; `src/loader.ts` is the live loader.

- `src/types.ts` - the public config and payload types.
- `src/widget/` - the mounted panel (`mount.ts`), its styles, themes, logo, DOM helpers, and icons.
- `src/capture/` - the screenshot operation (capture/edit lifetime), screen capture, area selection, the element picker, and stream and image helpers.
- `src/annotation/` - the annotation canvas (`canvas.ts`: tools, gestures, selection, undo, and text editing) with its geometry, rendering, and inline text editor; the screenshot editor and the recording overlay are the two views built on it.
- `src/recording/` - the recording session (`session.ts`: share prompt, recorder lifecycle, on-page controls, cleanup) with its audio mixing and format selection.
- `src/draft/` and `src/draft-store.ts` - owned committed items, removal undo and attachment URLs (`model.ts`), hydration/save ordering and conflict handling, and IndexedDB storage.
- `src/export/` - report/attachment snapshots (`package.ts`) and the ZIP writer. Filenames are assigned once for both metadata and attachments.
- `src/page-context.ts` and `src/page-navigation.ts` - page metadata and same-document navigation.

## Planning

- `docs/ARCHITECTURE.md` maps ownership, lifecycles, and focused test suites; `docs/GLOSSARY.md` defines shared domain terms.
- `docs/EXPORT-PERFORMANCE.md` records reproducible ZIP memory/timing measurements and remaining limits.
- `docs/HANDOVER.md` is the current operational handover and next-session entry point.
- `docs/adr/0001-live-loader-and-pinned-runtime.md` records the package/runtime deployment architecture.
- `docs/PHASES.md` tracks Feetbag phases and extraction readiness.
- `docs/BACKLOG.md` tracks product backlog and deferred ideas.

## Migration from the private package

Keep the live-loader import. Add an explicit `manifestUrl` for your existing
runtime host before upgrading; replace `channel: "prod"` with that channel's
complete URL. The hosted runtime and its automatic update behavior remain yours
to operate. Existing installed loaders keep their previous behavior until upgraded.

When moving to npmjs, remove any `@applauselab:registry=https://npm.pkg.github.com`
mapping only if no other packages depend on it, then update the package and
lockfile. Do not remove authentication still required by other private packages.

## Licence

[MIT](LICENSE). Third-party code and demo assets retain their own licences; see
[third-party notices](THIRD_PARTY_NOTICES.md) and [demo photography](demo/images/README.md).
