export const feetbagRuntimeProtocol = 2;
export function mountFeedbackWidget(config) {
  globalThis.__feetbagLoadedProjectKey = config.projectKey;
  return { unmount() {} };
}
