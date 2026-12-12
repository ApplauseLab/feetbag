export const feetbagRuntimeProtocol = 1;
export function mountFeedbackWidget(config) {
  globalThis.__feetbagLoadedProjectKey = config.projectKey;
  return {
    unmount() {
      globalThis.__feetbagUnmounted = true;
    },
  };
}
