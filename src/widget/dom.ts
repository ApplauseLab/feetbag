export function formatDuration(durationMs: number) {
  const totalSeconds = Math.max(0, Math.round(durationMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

export function textarea(id: string, label: string, placeholder: string, required: boolean) {
  const control = document.createElement("textarea");
  control.id = id;
  control.placeholder = placeholder;
  control.required = required;
  return { control, field: field(id, label, control) };
}

function field(id: string, labelText: string, control: HTMLElement) {
  const label = document.createElement("label");
  label.htmlFor = id;
  label.textContent = labelText;
  return node("div", { className: "afw-field" }, [label, control]);
}

export function animateIn(element: HTMLElement, from: { x?: number; y?: number; scale?: number } = {}) {
  if (!element.animate || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const opacity = window.getComputedStyle(element).opacity;
  element.animate([
    { opacity: 0, transform: `translate(${from.x ?? 0}px, ${from.y ?? 0}px) scale(${from.scale ?? 1})` },
    { opacity, transform: "none" },
  ], { duration: 220, easing: "cubic-bezier(0.215, 0.61, 0.355, 1)" });
}

function capitalize(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

export function shieldWidgetEvents(root: HTMLElement) {
  const eventTypes = ["pointerdown", "pointermove", "pointerup", "pointercancel", "gotpointercapture", "lostpointercapture", "mousedown", "mousemove", "mouseup", "click", "dblclick", "contextmenu", "touchstart", "touchmove", "touchend", "touchcancel"];
  for (const type of eventTypes) {
    root.addEventListener(type, (event) => {
      event.stopPropagation();
    });
  }
}

export function showFullTextWhenTruncated(root: HTMLElement) {
  root.addEventListener("pointerover", (event) => {
    const element = event.target instanceof Element ? event.target.closest<HTMLElement>(".afw-comment-text, .afw-item-title, .afw-item-summary") : null;
    if (!element) return;
    const truncated = element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight;
    if (truncated) element.title = element.textContent ?? "";
    else element.removeAttribute("title");
  });
}

export function isEditableEventTarget(target: EventTarget | null) {
  return target instanceof Element && Boolean(target.closest("input,textarea,select,[contenteditable]:not([contenteditable='false'])"));
}

export function button(text: string, className: string, onClick?: () => void, type: "button" | "submit" = "button") {
  const element = document.createElement("button");
  element.type = type;
  element.className = className;
  element.textContent = text;
  if (onClick) element.addEventListener("click", onClick);
  return element;
}

export function iconButton(label: string, icon: SVGSVGElement, onClick?: () => void, className = "afw-button secondary afw-icon-button") {
  const element = button("", className, onClick);
  element.setAttribute("aria-label", label);
  element.title = label;
  element.append(icon, node("span", { className: "afw-sr-only", text: label }));
  return element;
}

export function iconTextButton(label: string, icon: SVGSVGElement, className: string, onClick?: () => void, ariaLabel = label) {
  const element = button("", className, onClick);
  element.setAttribute("aria-label", ariaLabel);
  element.title = ariaLabel;
  element.append(node("span", { className: "afw-icon-text" }, [icon, node("span", { text: label })]));
  return element;
}

export function actionIconButton(label: string, icon: SVGSVGElement, onClick?: () => void) {
  const element = button("", "afw-button secondary afw-icon-button", onClick);
  element.setAttribute("aria-label", label);
  element.title = label;
  element.append(node("span", { className: "afw-action-copy" }, [
    icon,
    node("span", { className: "afw-action-copy-label", text: capitalize(label.replace("Add ", "")) }),
  ]));
  return element;
}

export function node(tag: string, options: { className?: string; text?: string } = {}, children: Node[] = []) {
  const element = document.createElement(tag);
  if (options.className) element.className = options.className;
  if (options.text) element.textContent = options.text;
  element.append(...children);
  return element;
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
