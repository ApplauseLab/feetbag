import type { FeedbackSelectedElement } from "../types.js";
import { applyTheme, type FeedbackWidgetThemeName } from "../widget/theme.js";

interface ElementPickerOptions {
  readonly theme?: FeedbackWidgetThemeName;
  readonly ignore: (target: EventTarget | null) => boolean;
  readonly onPick: (metadata: FeedbackSelectedElement) => void;
  readonly onPreview?: (metadata: FeedbackSelectedElement, confirm: () => void) => void;
}

export function startElementPicker(options: ElementPickerOptions): () => void {
  const hoverBox = document.createElement("div");
  applyTheme(hoverBox, options.theme);
  hoverBox.className = "afw-hover-box";
  document.documentElement.appendChild(hoverBox);
  hoverBox.hidden = true;
  let touch = window.matchMedia("(hover: none) and (pointer: coarse)").matches;
  let preview: Element | null = null;
  let stopped = false;

  function highlight(target: Element) {
    const rect = target.getBoundingClientRect();
    hoverBox.hidden = false;
    Object.assign(hoverBox.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
  }

  function onPointerDown(event: PointerEvent) {
    if (!options.ignore(event.target)) touch = event.pointerType === "touch" || event.pointerType === "pen";
  }

  function onMove(event: MouseEvent) {
    if (touch || preview) return;
    if (options.ignore(event.target)) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    highlight(target);
  }

  function onClick(event: MouseEvent) {
    if (options.ignore(event.target)) return;
    const metadata = elementMetadata(event.target instanceof Element ? event.target : null);
    if (!metadata) return;
    event.preventDefault();
    event.stopPropagation();
    if (touch && options.onPreview) {
      preview = event.target as Element;
      highlight(preview);
      options.onPreview(metadata, () => {
        if (stopped || !preview?.isConnected) return;
        const current = elementMetadata(preview);
        if (!current) return;
        stop();
        options.onPick(current);
      });
      return;
    }
    stop();
    options.onPick(metadata);
  }

  function stop() {
    stopped = true;
    hoverBox.remove();
    document.removeEventListener("mousemove", onMove, true);
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("pointerdown", onPointerDown, true);
    document.removeEventListener("scroll", onViewportChange, true);
    window.removeEventListener("resize", onViewportChange);
  }

  function onViewportChange() {
    if (preview) highlight(preview);
    else hoverBox.hidden = true;
  }

  document.addEventListener("mousemove", onMove, true);
  document.addEventListener("click", onClick, true);
  document.addEventListener("pointerdown", onPointerDown, true);
  document.addEventListener("scroll", onViewportChange, true);
  window.addEventListener("resize", onViewportChange);
  return stop;
}

function elementMetadata(element: Element | null): FeedbackSelectedElement | null {
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  const attributes = usefulAttributes(element);
  const text = (element.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 500);
  const humanLabel = elementHumanLabel(element, text);
  const viewportRect = `${Math.round(rect.width)}x${Math.round(rect.height)} at ${Math.round(rect.x)},${Math.round(rect.y)} in viewport`;
  return {
    tagName: element.tagName.toLowerCase(),
    humanLabel,
    text,
    ariaLabel: element.getAttribute("aria-label") || undefined,
    role: element.getAttribute("role") || undefined,
    id: element.id || undefined,
    className: typeof element.className === "string" ? element.className || undefined : undefined,
    name: element.getAttribute("name") || undefined,
    placeholder: element.getAttribute("placeholder") || undefined,
    attributes,
    selector: cssPath(element),
    ancestors: ancestorLabels(element),
    nearbyText: nearbyText(element),
    rect: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) },
    visualContext: {
      viewportRect,
      scroll: { x: Math.round(window.scrollX), y: Math.round(window.scrollY) },
      screenshotHint: `${humanLabel}; ${viewportRect}; page scrolled to ${Math.round(window.scrollX)},${Math.round(window.scrollY)}. Use the route and these coordinates to locate it in a screenshot or recording.`,
    },
  };
}

function elementHumanLabel(element: Element, text: string) {
  const tag = element.tagName.toLowerCase();
  const explicit = element.getAttribute("aria-label") || element.getAttribute("placeholder") || element.getAttribute("name") || element.id;
  const role = element.getAttribute("role");
  const base = [role || tag, explicit ? `"${explicit}"` : null].filter(Boolean).join(" ");
  if (base) return base;
  return text ? `${tag} "${text.slice(0, 80)}"` : tag;
}

function usefulAttributes(element: Element) {
  const names = ["id", "class", "role", "aria-label", "name", "placeholder", "type", "href", "title", "data-testid", "data-test", "data-cy"];
  const attrs: Record<string, string> = {};
  for (const name of names) {
    const value = element.getAttribute(name);
    if (value) attrs[name] = value.slice(0, 300);
  }
  return attrs;
}

function ancestorLabels(element: Element) {
  const labels: string[] = [];
  let current = element.parentElement;
  while (current && current !== document.body && labels.length < 5) {
    labels.push(elementHumanLabel(current, (current.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 80)));
    current = current.parentElement;
  }
  return labels;
}

function nearbyText(element: Element) {
  const parent = element.parentElement;
  const source = parent?.textContent || element.textContent || "";
  return source.trim().replace(/\s+/g, " ").slice(0, 700);
}

function cssPath(element: Element | null): string {
  if (!element || element === document.body) return "body";
  const parts: string[] = [];
  let current: Element | null = element;
  while (current && current.nodeType === Node.ELEMENT_NODE && current !== document.body) {
    const tag = current.tagName.toLowerCase();
    if (current.id) {
      parts.unshift(`${tag}#${current.id}`);
      break;
    }
    const siblings = Array.from(current.parentElement?.children ?? []).filter((item) => item.tagName === current?.tagName);
    const nth = siblings.length > 1 ? `:nth-of-type(${siblings.indexOf(current) + 1})` : "";
    parts.unshift(`${tag}${nth}`);
    current = current.parentElement;
  }
  return parts.join(" > ");
}
