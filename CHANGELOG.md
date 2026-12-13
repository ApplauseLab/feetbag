# Changelog

Notable changes to Feetbag, following [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
The npm package and the hosted runtime ship separately: package changes reach a host
when it upgrades `@applauselab/feetbag`; hosted-runtime changes reach live-loader
hosts when the runtime channel they load is promoted. Pinned-runtime hosts
(`@applauselab/feetbag/runtime`) receive runtime changes only by upgrading the package.

## [Unreleased]

## [0.1.0] - 2026-12-12

First public npm release of `@applauselab/feetbag`, licensed under MIT.
Both the live loader and bundled runtime are included. Hosted runtime channels
are operated and promoted separately; publishing npm does not promote a channel.

### Package (loader + pinned runtime; needs a host upgrade)

- Fixed: declarations resolve in Bundler, NodeNext and Node16 mode with library
  checking enabled; these are all enforced by the packed-package test.
- Changed: Lucide is build-time only; consumers install no runtime dependencies.
- Removed: historical built-loader fixtures and their compatibility matrix;
  verification targets the current loader and runtime only.
- Changed: the package targets public npm and is licensed under MIT; the pinned
  runtime bundle embeds the licence and third-party notices.
- Changed: the live loader requires an explicit `manifestUrl` or `runtimeUrl`.
  The built-in hosted default and the `channel` option are removed; missing
  configuration is reported through `onLoadError` without a network request.
- Fixed: the live loader cancels runtime loading on unmount or timeout and
  releases fetched module URLs.
- Removed: GSAP; entrance animations use the Web Animations API.
- Added: the live loader refuses runtimes declaring an unsupported loader
  protocol, or manifests with an unsupported optional `protocol` field, and
  reports `FeetbagRuntimeIncompatibleError` through `onLoadError`. The runtime
  entry exports `feetbagRuntimeProtocol` (currently `1`).

### Hosted runtime (reaches live-loader hosts on channel promotion)

- Fixed: ZIP exports mark entry names as UTF-8, reject archives beyond classic
  ZIP limits with a specific message, and name screenshots from their image type.
- Fixed: unmounting releases the draft storage connection, and storage yields to
  schema upgrades in other pages instead of blocking them.
- Added: animated download and share export actions.
- Fixed: dismissible errors, touch element selection, and comment focus.
- Fixed: logo foot rendering across all themes.
- Fixed: theme tokens are isolated per widget and overlay.
- Fixed: drafts keep committed feedback, removal undo, and attachment lifetimes
  consistent across clears, editor cancellation, and reloads.
- Changed: runtime publication creates immutable, tested releases and promotes
  channels in order; the reference deployment serves them through CloudFront.
