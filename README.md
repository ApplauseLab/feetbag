# Feetbag

Local-only feedback capture for staging apps. It does not call an API or require auth.

## Install

Feetbag is published to GitHub Packages as `@applauselab/feetbag`.

Add the ApplauseLab npm scope to your app's `.npmrc`:

```ini
@applauselab:registry=https://npm.pkg.github.com
```

Install with your package manager:

```sh
bun add @applauselab/feetbag
```

GitHub Packages requires an authenticated npm token for private packages. Keep tokens in user or CI config, not in this repo.

## Usage: Live Updates

The package root is a small loader. Host apps install it once, then Feetbag loads the current hosted runtime from the `staging` channel on each page load. Updating the hosted channel updates every host app without redeploying those apps.

```ts
import { mountFeedbackWidget } from "@applauselab/feetbag";

const feedbackWidget = mountFeedbackWidget({
  projectKey: "guardiola",
  environment: "staging",
  release: import.meta.env.VITE_APP_VERSION,
});

// Optional, for SPA teardown/HMR.
feedbackWidget.unmount();
```

By default the loader reads:

```text
https://yes6jdo7psprcjve4b4vhpwmgi0hgquo.lambda-url.eu-central-1.on.aws/channels/staging.json
```

You can pin a custom channel manifest or runtime URL per host app:

```ts
mountFeedbackWidget({
  projectKey: "guardiola",
  environment: "staging",
  manifestUrl: "https://yes6jdo7psprcjve4b4vhpwmgi0hgquo.lambda-url.eu-central-1.on.aws/channels/staging.json",
});
```

```ts
mountFeedbackWidget({
  projectKey: "guardiola",
  environment: "staging",
  runtimeUrl: "https://yes6jdo7psprcjve4b4vhpwmgi0hgquo.lambda-url.eu-central-1.on.aws/releases/<git-sha>/index.js",
});
```

For private AWS hosting, pass a signed or app-proxied `manifestUrl`. If the runtime endpoint requires headers, use fetch mode:

```ts
mountFeedbackWidget({
  projectKey: "guardiola",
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

const feedbackWidget = mountFeedbackWidget({ projectKey: "guardiola", environment: "staging" });
```

## CSP

Apps using live updates must allow the hosted runtime origin:

- `connect-src https://yes6jdo7psprcjve4b4vhpwmgi0hgquo.lambda-url.eu-central-1.on.aws` for the manifest request.
- `script-src https://yes6jdo7psprcjve4b4vhpwmgi0hgquo.lambda-url.eu-central-1.on.aws` for direct ESM runtime imports.
- `script-src blob:` when using `runtimeLoadMode: "fetch"`.
- `blob:` if the app restricts media or download URLs.

### React/Vite

Mount once from a browser-only effect and unmount during cleanup:

```tsx
import { useEffect } from "react";
import { mountFeedbackWidget } from "@applauselab/feetbag";

export function FeedbackWidget() {
  useEffect(() => {
    const widget = mountFeedbackWidget({
      projectKey: "guardiola",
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
    const widget = mountFeedbackWidget({ projectKey: "guardiola", environment: "staging" });
    return () => widget.unmount();
  }, []);

  return null;
}
```

The reviewer collects element comments, screenshots, and screen-only recordings, then clicks `Export feedback`. The widget downloads one local `.zip` containing `feedback.json` plus captured screenshots and recordings.

Reviewers can also click `Add screenshot`, choose `Full` or `Area`, grant browser screen-capture permission, annotate the capture with a floating toolbar, and save the marked-up screenshot into the feedback package. Saved screenshots show as previews with an `Edit screenshot` action that reopens the same full-screen editor. Host apps can provide a custom screenshot source with `screenshotProvider` if they already have capture tooling.

Recordings capture screen video without microphone or system audio. While recording, reviewers can draw, circle, rectangle, arrow, or add text; those live annotations are burned into the exported `.webm` when the browser supports canvas stream recording.

The JSON includes:

- `page.route`, `page.pathname`, `page.search`, `page.title`, and `url` so you can navigate back to the exact screen.
- `elementComments`, grouped by selected element, with multiple comments per element.
- Human-readable element context: accessible label, role, id/class/name/placeholder, nearby text, ancestors, viewport rectangle, scroll offset, and a screenshot hint.
- `screenshots` metadata when screenshots are captured: filenames, dimensions, byte size, content type, annotation flag, annotation count, notes, and full annotation layer data.
- `recordings` metadata when recordings are captured: filenames, content type, byte size, duration, and creation time.

Browsers do not allow silent screenshots from arbitrary pages. Screenshot capture is explicit and permission-gated.

## Development

- `bun run test` runs the widget tests with the browser-like test setup.
- `bun run typecheck` runs TypeScript without emitting files.
- `bun run build` writes the live loader, pinned runtime, and declaration files to `dist/`.
- `bun publish` publishes to GitHub Packages when authenticated with a token that can write packages.
- `docs/HOSTED-RUNTIME.md` describes the AWS runtime deployment.

## Planning

- `docs/PHASES.md` tracks Feetbag phases and extraction readiness.
- `docs/BACKLOG.md` tracks product backlog and deferred ideas.
