/** Observe same-document navigation without depending on the host's router. */
export function observePageNavigation(onChange: () => void): () => void {
  // Drop the callback on teardown even if a host wrapper retains our history method.
  let notify: (() => void) | null = onChange;
  const changed = () => notify?.();
  const history = window.history;
  const restore = (["pushState", "replaceState"] as const).map((method) => {
    const original = history[method];
    const descriptor = Object.getOwnPropertyDescriptor(history, method);
    const wrapped = function (this: History, ...args: Parameters<History[typeof method]>) {
      original.apply(this, args);
      changed();
    };
    history[method] = wrapped;
    return () => {
      // Do not overwrite a router/instrumentation wrapper installed after ours.
      if (history[method] !== wrapped) return;
      if (descriptor) Object.defineProperty(history, method, descriptor);
      else delete history[method];
    };
  });
  window.addEventListener("popstate", changed);
  window.addEventListener("hashchange", changed);
  return () => {
    notify = null;
    window.removeEventListener("popstate", changed);
    window.removeEventListener("hashchange", changed);
    restore.forEach((restoreMethod) => restoreMethod());
  };
}
