# Frozen Live Loaders

Built package-root loaders (`dist/index.js`) of previously published or deployed
versions. `e2e/loader-compatibility.spec.ts` mounts the candidate
`dist/runtime/index.js` through every `*.js` file here, because a runtime
promotion reaches hosts running any of them. See
[ADR 0002](../../../docs/adr/0002-loader-runtime-protocol.md).

| File | Source commit | Distribution | Notes |
| --- | --- | --- | --- |
| `loader-14e72bc.js` | `14e72bc` | Private package `0.1.0` (pre open-source) | Built-in default channel host and `channel` option |
| `loader-3cd5fa5.js` | `3cd5fa5` | `0.1.0` prepared for public npm | Explicit `manifestUrl`/`runtimeUrl`; byte-identical to that commit's `bun run build` loader |

Both were built with Bun 1.4.0 from a temporary detached worktree of the source
commit:

```sh
bun build ./src/loader.ts --target browser --format esm --outfile out.js
```

Policy:

- Add the built loader of every published package version here, named
  `loader-<short-sha>.js`, and record its row above.
- Never edit a frozen loader. A failing compatibility test means the candidate
  runtime breaks installed hosts; it must go to a new channel instead.
- Remove a loader only when its support window is formally ended (ADR 0002).
