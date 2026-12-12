export const feetbagRuntimeProtocol = null;
export function mountFeedbackWidget(config) {
  globalThis.__feetbagLoadedProjectKey = config.projectKey;
  return { unmount() {} };
}
