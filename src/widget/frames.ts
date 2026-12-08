export function requestRecordingFrame(callback: FrameRequestCallback) {
  if (typeof window.requestAnimationFrame === "function") return window.requestAnimationFrame(callback);
  return window.setTimeout(() => callback(Date.now()), 16);
}

export function cancelRecordingFrame(id: number) {
  if (typeof window.cancelAnimationFrame === "function") window.cancelAnimationFrame(id);
  else window.clearTimeout(id);
}

export async function waitForVisualUpdate() {
  await new Promise((resolve) => requestRecordingFrame(() => resolve(undefined)));
  await new Promise((resolve) => requestRecordingFrame(() => resolve(undefined)));
}
