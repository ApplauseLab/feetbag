import { TEXT_BASE_FONT_SIZE, textAnnotationGeometry } from "./geometry.js";

export interface InlineTextEditor {
  readonly element: HTMLTextAreaElement;
  readonly reposition: () => void;
  readonly destroy: () => void;
}

export function createInlineTextEditor(options: {
  readonly parent: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly imageSize: () => { readonly width: number; readonly height: number };
  readonly x: number;
  readonly y: number;
  readonly position?: () => { readonly x: number; readonly y: number };
  readonly fontSize: number;
  readonly value: string;
  readonly onCommit: (value: string, reason: "blur" | "shortcut", nextFocus: EventTarget | null) => void;
  readonly onCancel: () => void;
}): InlineTextEditor {
  const editor = document.createElement("textarea");
  let finished = false;
  editor.className = "afw-inline-text-editor";
  editor.setAttribute("aria-label", "Annotation text");
  editor.rows = 1;
  editor.spellcheck = true;
  editor.wrap = "off";
  editor.value = options.value;
  options.parent.append(editor);

  const reposition = () => {
    const canvasRect = options.canvas.getBoundingClientRect();
    const parentRect = options.parent.getBoundingClientRect();
    const displayWidth = canvasRect.width || options.canvas.width;
    const displayHeight = canvasRect.height || options.canvas.height;
    const imageSize = options.imageSize();
    const scaleX = displayWidth / imageSize.width;
    const scaleY = displayHeight / imageSize.height;
    const fontScale = Math.max(scaleX, scaleY);
    const textScale = options.fontSize / TEXT_BASE_FONT_SIZE;
    const geometry = textAnnotationGeometry(editor.value, options.fontSize);
    const position = options.position?.() ?? options;
    Object.assign(editor.style, {
      left: `${canvasRect.left - parentRect.left + position.x * scaleX}px`,
      top: `${canvasRect.top - parentRect.top + position.y * scaleY}px`,
      width: `${geometry.width * scaleX}px`,
      height: `${geometry.height * scaleY}px`,
      fontSize: `${options.fontSize * fontScale}px`,
      minWidth: "0",
      minHeight: "0",
      padding: `${3 * textScale * fontScale}px ${6 * textScale * fontScale}px`,
      borderWidth: `${2 * textScale * fontScale}px`,
      borderRadius: `${8 * textScale * fontScale}px`,
    });
  };

  const finish = (commit: boolean, reason: "blur" | "shortcut" = "blur", nextFocus: EventTarget | null = null) => {
    if (finished) return;
    finished = true;
    const value = editor.value;
    editor.remove();
    if (commit) options.onCommit(value, reason, nextFocus);
    else options.onCancel();
  };

  editor.addEventListener("input", reposition);
  editor.addEventListener("blur", (event) => finish(true, "blur", event.relatedTarget));
  editor.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      finish(false);
      return;
    }
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      finish(true, "shortcut");
    }
  });
  reposition();
  editor.focus();
  if (options.value) editor.select();

  return {
    element: editor,
    reposition,
    destroy: () => {
      finished = true;
      editor.remove();
    },
  };
}
