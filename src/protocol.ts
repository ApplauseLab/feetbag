/**
 * Loader-to-runtime contract implemented by this source tree. Protocol 1: the runtime
 * module exports `mountFeedbackWidget(config) → { unmount() }`, receives the loader
 * config unchanged, and ignores keys it does not know. Installed loaders cannot be
 * updated by a runtime promotion, so a new major ships on a new channel (ADR 0002).
 */
export const feetbagRuntimeProtocol = 1;
