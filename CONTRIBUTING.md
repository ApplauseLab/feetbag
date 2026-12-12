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
`bun run test:package` verifies the packed tarball as a clean consumer sees it;
publication runs only when a maintainer dispatches the `Release Package` workflow
(dry run by default). Add user-visible changes to `CHANGELOG.md` under the package
or hosted-runtime heading they reach users through.

Contributions are licensed under the repository's MIT licence.
