import { expect, it } from "bun:test";
import { observePageNavigation } from "../src/page-navigation";

it("preserves host history behavior and stops observing after teardown", () => {
  const routes: string[] = [];
  const push = window.history.pushState;
  const replace = window.history.replaceState;
  const stop = observePageNavigation(() => routes.push(window.location.pathname));
  try {
    window.history.pushState({ host: "push" }, "", "/products");
    expect(window.history.state).toEqual({ host: "push" });
    window.history.replaceState({ host: "replace" }, "", "/cakes");
    expect(window.history.state).toEqual({ host: "replace" });
    expect(routes).toEqual(["/products", "/cakes"]);
    expect(() => window.history.pushState(null, "", "https://other.example/path")).toThrow();
    expect(routes).toEqual(["/products", "/cakes"]);
    stop();
    stop();
    window.history.pushState(null, "", "/after-stop");
    window.dispatchEvent(new Event("popstate"));
    window.dispatchEvent(new Event("hashchange"));
    expect(routes).toEqual(["/products", "/cakes"]);
    expect(window.history.pushState).toBe(push);
    expect(window.history.replaceState).toBe(replace);
  } finally {
    stop();
  }
});

it("does not overwrite later host wrappers or retain callbacks through them", () => {
  const original = window.history.pushState;
  let changes = 0;
  const stop = observePageNavigation(() => { changes += 1; });
  const observedPush = window.history.pushState;
  let hostCalls = 0;
  const hostPush: History["pushState"] = function (...args) {
    hostCalls += 1;
    observedPush.apply(window.history, args);
  };
  window.history.pushState = hostPush;
  try {
    window.history.pushState(null, "", "/products");
    expect(changes).toBe(1);
    stop();
    expect(window.history.pushState).toBe(hostPush);
    window.history.pushState(null, "", "/cakes");
    expect(window.location.pathname).toBe("/cakes");
    expect(hostCalls).toBe(2);
    expect(changes).toBe(1);
    // A subsequent recording still observes navigation through the host wrapper.
    const stopNext = observePageNavigation(() => { changes += 1; });
    window.history.pushState(null, "", "/next-recording");
    stopNext();
    expect(changes).toBe(2);
    expect(window.history.pushState).toBe(hostPush);
  } finally {
    stop();
    window.history.pushState = original;
  }
});
