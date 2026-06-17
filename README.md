# Feetbag

Local-only feedback capture for staging apps. It does not call an API or require auth.

```ts
import { mountFeedbackWidget } from "@applause/feetbag";

const feedbackWidget = mountFeedbackWidget({
  projectKey: "guardiola",
  environment: "staging",
  release: import.meta.env.VITE_APP_VERSION,
});

// Optional, for SPA teardown/HMR.
feedbackWidget.unmount();
```

The reviewer collects element comments, screenshots, and recordings, then clicks `Export feedback`. The widget downloads one local `.zip` containing `feedback.json` plus captured screenshots and recordings.

Reviewers can also click `Add screenshot`, choose `Full` or `Area`, grant browser screen-capture permission, annotate the capture with a floating toolbar, and save the marked-up screenshot into the feedback package. Saved screenshots show as previews with an `Edit screenshot` action that reopens the same full-screen editor. Host apps can provide a custom screenshot source with `screenshotProvider` if they already have capture tooling.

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

## Planning

- `docs/PHASES.md` tracks Feetbag phases and extraction readiness.
- `docs/BACKLOG.md` tracks product backlog and deferred ideas.
