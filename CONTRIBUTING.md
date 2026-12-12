# Contributing

Use Bun 1.4.0 (pinned in `.bun-version` and `packageManager`), Python 3, and
Chromium (installed by Playwright).

```sh
bun install --frozen-lockfile
bun run typecheck
bun run test
bun run test:e2e:install
bun run test:e2e
bun run build
bun run test:package
```

`bun run demo` builds the widget and serves the local demo on port 4173. It
does not require a package-registry token or hosted runtime. For watch mode,
run `bun run dev:widget` and `bun run dev:website` in separate terminals.

Open an issue for substantial changes, then submit a focused pull request with
reproduction steps and relevant test results. Never include real feedback
exports, credentials, or customer data in fixtures or screenshots.

See [Architecture](docs/ARCHITECTURE.md) for module ownership and test coverage,
and [Self-hosting](docs/HOSTED-RUNTIME.md) for runtime publication. Runtime
deployment and npm publication are maintainer operations, separate from tests.
`bun run test:package` verifies the packed tarball as a clean consumer sees it.
It rebuilds `dist/` (removing it first), so do not run it alongside
`bun run dev:widget` or a served demo. Add user-visible changes to `CHANGELOG.md`
under the package or hosted-runtime heading they reach users through.

## Publishing

Publication is a maintainer decision and runs only when a maintainer dispatches
the `Release Package` workflow. Its `verify` job runs every check without publish
credentials and, by default, `npm publish --dry-run`. A dry run for an
already-published version fails at the unpublished-version check by design; bump
the version first. With `dry_run` unchecked, the `publish` job downloads the
verified tarball, re-checks its sha256, and publishes it with provenance.

One-time setup before the first real publish (until it exists, the workflow's
`main`-only check is advisory, because a dispatch runs the workflow file from the
chosen ref):

1. In the GitHub repository settings, create the `npm` environment, restrict its
   deployment branches to `main`, and add required reviewers.
2. On npmjs.com, configure a trusted publisher for `@applauselab/feetbag` pinned
   to this repository, workflow file `release-package.yml`, and environment `npm`.
3. Only if trusted publishing is unavailable, store an automation token as the
   `NPM_TOKEN` secret of the `npm` environment (not as a repository secret).

Contributions are licensed under the repository's MIT licence.
