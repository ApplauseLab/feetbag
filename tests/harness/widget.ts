import { mountFeedbackWidget } from "../../src/index";
import { waitUntil } from "./wait";

export function clickButton(text: string) {
  const button = Array.from(document.querySelectorAll("button")).find((item) => buttonLabel(item) === text);
  if (!button) throw new Error(`Button not found: ${text}`);
  button.click();
}

export function buttonWithLabel(text: string) {
  const button = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find((item) => buttonLabel(item) === text);
  if (!button) throw new Error(`Button not found: ${text}`);
  return button;
}

export function clickNthButton(text: string, index: number) {
  const button = Array.from(document.querySelectorAll("button")).filter((item) => buttonLabel(item) === text)[index];
  if (!button) throw new Error(`Button not found: ${text} at ${index}`);
  button.click();
}

export function feedbackItemCount(kind: "screenshot" | "recording" | "element") {
  return document.querySelectorAll(`.afw-item[data-kind="${kind}"]`).length;
}

export function hasButton(text: string) {
  return buttonLabels().includes(text);
}

export function buttonLabels() {
  return Array.from(document.querySelectorAll("button")).map(buttonLabel);
}

export function buttonLabel(button: HTMLButtonElement) {
  return button.getAttribute("aria-label") ?? button.textContent ?? "";
}

export function startEntireSurfaceCapture(root: HTMLElement) {
  const click = (label: string) => {
    const control = Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((item) => buttonLabel(item) === label);
    if (!control) throw new Error(`Button not found in widget: ${label}`);
    control.click();
  };
  click("Feetbag");
  click("Add screenshot");
  click("Entire selected surface");
}

export function setValue(selector: string, value: string) {
  const element = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
  if (!element) throw new Error(`Control not found: ${selector}`);
  element.value = value;
}

export async function openRecording() {
  const widget = mountFeedbackWidget({ projectKey: "recording-test", environment: "staging" });
  clickButton("Feetbag");
  clickButton("Add recording");
  await waitUntil(() => hasButton("Stop recording"));
  return widget;
}
