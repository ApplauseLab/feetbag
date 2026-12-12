# Changelog

Notable changes to Feetbag, following [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
The npm package and the hosted runtime ship separately: package changes reach a host
when it upgrades `@applauselab/feetbag`; hosted-runtime changes reach live-loader
hosts when the runtime channel they load is promoted. Pinned-runtime hosts
(`@applauselab/feetbag/runtime`) receive runtime changes only by upgrading the package.

## [Unreleased]

### Package (loader + pinned runtime; needs a host upgrade)

- Changed: the package targets public npm and is licensed under MIT; the pinned
  runtime bundle embeds the licence and third-party notices.
- Changed: the live loader requires an explicit `manifestUrl` or `runtimeUrl`.
  The built-in hosted default and the `channel` option are removed; missing
  configuration is reported through `onLoadError` without a network request.
- Fixed: the live loader cancels runtime loading on unmount or timeout and
  releases fetched module URLs.
- Removed: GSAP; entrance animations use the Web Animations API.

### Hosted runtime (reaches live-loader hosts on channel promotion)

- Added: animated download and share export actions.
- Fixed: dismissible errors, touch element selection, and comment focus.
- Fixed: logo foot rendering across all themes.
- Fixed: theme tokens are isolated per widget and overlay.
- Fixed: drafts keep committed feedback, removal undo, and attachment lifetimes
  consistent across clears, editor cancellation, and reloads.
- Changed: runtime publication creates immutable, tested releases and promotes
  channels in order; the reference deployment serves them through CloudFront.
