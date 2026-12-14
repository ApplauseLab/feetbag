import { button, iconButton, isEditableEventTarget, node } from "../widget/dom.js";
import {
  arrowIcon, circleIcon, closeIcon, cursorIcon, helpIcon, navigateIcon, pencilIcon, rectangleIcon, textIcon, undoIcon,
} from "../widget/icons.js";
import type { AnnotationCanvas } from "./canvas.js";

const tools = [
  { tool: "navigate", label: "Navigate", key: "0", alias: "H", icon: navigateIcon },
  { tool: "select", label: "Select", key: "1", alias: "V", icon: cursorIcon },
  { tool: "draw", label: "Draw", key: "2", alias: "D", icon: pencilIcon },
  { tool: "circle", label: "Circle", key: "3", alias: "C", icon: circleIcon },
  { tool: "rectangle", label: "Rectangle", key: "4", alias: "R", icon: rectangleIcon },
  { tool: "arrow", label: "Arrow", key: "5", alias: "A", icon: arrowIcon },
  { tool: "text", label: "Text", key: "6", alias: "T", icon: textIcon },
] as const;

interface ScreenshotActions {
  save: HTMLButtonElement;
  cancel: () => void;
}

export function annotationControls(toolbar: HTMLElement, canvas: AnnotationCanvas, screenshot?: ScreenshotActions) {
  const available = tools.filter(({ tool }) => !screenshot || tool !== "navigate");
  const modifier = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";
  const toolButtons = available.map(({ tool, label, icon, key, alias }) => {
    const element = iconButton(label, icon(), () => canvas.setTool(tool));
    element.dataset[screenshot ? "annotationTool" : "recordingTool"] = tool;
    element.title = `${label} (${key}, ${alias})`;
    element.setAttribute("aria-keyshortcuts", `${key} ${alias}`);
    const hint = node("span", { className: "afw-tool-key", text: key });
    hint.setAttribute("aria-hidden", "true");
    element.append(hint);
    return element;
  });
  const undo = iconButton("Undo", undoIcon(), canvas.undo);
  undo.title = `Undo (${modifier}+Z)`;
  undo.setAttribute("aria-keyshortcuts", "Control+Z Meta+Z");
  if (screenshot) {
    screenshot.save.title = `Save (${modifier}+Enter)`;
    screenshot.save.setAttribute("aria-keyshortcuts", "Control+Enter Meta+Enter");
  }
  const help = iconButton("Keyboard shortcuts", helpIcon(), openHelp);
  help.title = "Keyboard shortcuts (?)";
  help.setAttribute("aria-haspopup", "dialog");
  help.setAttribute("aria-keyshortcuts", "?");
  let dialog: HTMLDialogElement | undefined;

  function refresh() {
    toolButtons.forEach((element, index) => {
      const active = available[index]?.tool === canvas.tool();
      element.classList.toggle("secondary", !active);
      element.setAttribute("aria-pressed", String(active));
    });
  }

  function closeHelp() {
    dialog?.close();
    dialog?.remove();
    dialog = undefined;
  }

  function openHelp() {
    if (dialog) return;
    dialog = document.createElement("dialog");
    dialog.className = "afw-shortcuts";
    dialog.setAttribute("aria-label", "Keyboard shortcuts");
    const content = node("div", { className: "afw-shortcuts-content" });
    const header = node("div", { className: "afw-shortcuts-header", text: "Keyboard shortcuts" });
    header.append(iconButton("Close shortcuts", closeIcon(), closeHelp));
    content.append(header);
    for (const { tool, label, key, alias, icon } of available) {
      const row = button("", "afw-shortcut-row", () => {
        closeHelp();
        canvas.setTool(tool);
      });
      row.append(icon(), node("span", { text: label }), node("kbd", { text: key }), "or", node("kbd", { text: alias }));
      content.append(row);
    }
    function action(label: string, ...keys: string[]) {
      const row = node("div", { className: "afw-shortcut-row" });
      row.append(node("span", { text: label }), ...keys.map((text) => node("kbd", { text })));
      content.append(row);
    }
    content.append(node("hr"));
    action("Undo", modifier, "Z");
    action("Delete selected", "Del / Backspace");
    action(screenshot ? "Deselect / cancel" : "Deselect", "Esc");
    action(screenshot ? "Confirm text / save screenshot" : "Confirm text", modifier, "Enter");
    dialog.append(content);
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) closeHelp();
    });
    dialog.addEventListener("cancel", closeHelp);
    toolbar.append(dialog);
    dialog.showModal();
  }

  function handle(event: KeyboardEvent): boolean {
    if (event.defaultPrevented || event.isComposing || event.altKey || (event.ctrlKey && event.metaKey)) return false;
    const path = event.composedPath();
    if (path.some((target) => isEditableEventTarget(target ?? null))) return false;
    const key = event.key.toUpperCase();
    const command = event.metaKey || event.ctrlKey;
    const helpKey = !command && key === "?";
    if (dialog) {
      if (!helpKey && key !== "ESCAPE") return false;
      if (!event.repeat) closeHelp();
      return true;
    }
    // Navigate leaves keyboard control with the host page until the toolbar is focused.
    if (canvas.tool() === "navigate" && !path.includes(toolbar)) return false;
    if (event.repeat || (event.shiftKey && !helpKey)) return false;
    if (!command && key === "ESCAPE") {
      if (canvas.clearSelection()) return true;
      screenshot?.cancel();
      return !!screenshot;
    }
    if (!command && (key === "DELETE" || key === "BACKSPACE")) {
      return (!!screenshot || canvas.tool() === "select") && canvas.deleteSelected();
    }
    if (canvas.isDragging()) return false;
    if (command) {
      if (key === "Z") canvas.undo();
      else if (key === "ENTER" && screenshot) screenshot.save.click();
      else return false;
    } else if (helpKey) openHelp();
    else {
      // The unshifted number row produces symbols on layouts such as French AZERTY.
      const match = available.find((item) => item.key === key || item.alias === key || event.code === `Digit${item.key}`);
      if (!match) return false;
      canvas.setTool(match.tool);
      if (match.tool === "navigate") toolButtons[0]?.focus({ preventScroll: true });
    }
    return true;
  }

  function onKeyDown(event: KeyboardEvent) {
    if (!handle(event)) return;
    event.preventDefault();
    event.stopPropagation();
  }
  document.addEventListener("keydown", onKeyDown, true);
  return {
    buttons: [...toolButtons, undo, help],
    refresh,
    destroy() {
      document.removeEventListener("keydown", onKeyDown, true);
      closeHelp();
    },
  };
}
