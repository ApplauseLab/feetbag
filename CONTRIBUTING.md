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

1. The repository must be public for the workflow's `--provenance` publication.
   npm does not support provenance from private repositories.
2. In the GitHub repository settings, create the `npm` environment, restrict its
   deployment branches to `main`, and add required reviewers where supported.
3. Confirm npm organization membership permits publishing under `@applauselab`.
   For a new package, first run the workflow with `dry_run=true`, download its
   `package-tarball` artifact, and publish that exact `.tgz` using an interactive
   `npm login` followed by `npm publish <tarball> --access public --ignore-scripts`.
   This bootstrap publishes publicly without provenance; it creates the package
   whose settings are needed for trusted publishing.
4. On npmjs.com, configure a GitHub Actions trusted publisher with organization
   `ApplauseLab`, repository `feetbag`, workflow filename `release-package.yml`,
   and environment `npm`. Enable the allowed action for direct `npm publish`.
   No npm token is required. A new publisher must complete its first successful
   publication within two days, so configure it when the next version is ready.
5. For subsequent releases, merge a version bump into `main` and dispatch the
   workflow with `dry_run=false`. An already-published version cannot be reused.
6. Only if trusted publishing is unavailable, store a short-lived granular token
   with the required package write permission and CI-compatible 2FA settings as
   the `NPM_TOKEN` secret of the `npm` environment (not a repository secret).
   This fallback does not remove the public-repository requirement for provenance.

See npm's [trusted publishing documentation](https://docs.npmjs.com/trusted-publishers/)
for current requirements and publisher expiry rules.

Contributions are licensed under the repository's MIT licence.
