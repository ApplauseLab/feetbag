import { Window } from "happy-dom";
import { afterEach } from "bun:test";

const window = new Window({ url: "https://staging.example.test/orders/new?feedbackSession=review-1&release=abc123" });

Object.assign(globalThis, {
  window,
  document: window.document,
  Event: window.Event,
  MouseEvent: window.MouseEvent,
  HTMLElement: window.HTMLElement,
  HTMLInputElement: window.HTMLInputElement,
  HTMLTextAreaElement: window.HTMLTextAreaElement,
  HTMLSelectElement: window.HTMLSelectElement,
  HTMLFormElement: window.HTMLFormElement,
  Blob: window.Blob,
  FileReader: window.FileReader,
  Node: window.Node,
  Element: window.Element,
  navigator: window.navigator,
  getComputedStyle: window.getComputedStyle.bind(window),
});

Object.assign(URL, {
  createObjectURL: () => "blob:feedback-test",
  revokeObjectURL: () => undefined,
});

afterEach(() => {
  document.body.replaceChildren();
  document.head.replaceChildren();
});
