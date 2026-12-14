import {
  ArrowLeft,
  ArrowUpRight,
  Camera,
  Check,
  ChevronRight,
  Circle,
  CircleHelp,
  Download,
  Ellipsis,
  Mic,
  MicOff,
  Monitor,
  MousePointer2,
  Move,
  Pencil,
  Plus,
  Pointer,
  RectangleHorizontal,
  Scan,
  Square,
  Trash2,
  Type,
  Undo2,
  Video,
  X,
} from "lucide";

export function helpIcon() {
  return lucideIcon("circle-help", CircleHelp);
}

export function screenshotIcon() {
  return lucideIcon("camera", Camera);
}

export function recordingIcon() {
  return lucideIcon("video", Video);
}

export function stopIcon() {
  return lucideIcon("square", Square);
}

export function monitorIcon() {
  return lucideIcon("monitor", Monitor);
}

export function selectionIcon() {
  return lucideIcon("scan", Scan);
}

export function backIcon() {
  return lucideIcon("arrow-left", ArrowLeft);
}

export function editIcon() {
  return lucideIcon("pencil", Pencil);
}

export function downloadIcon() {
  return lucideIcon("download", Download);
}

export function moreIcon() {
  return lucideIcon("ellipsis", Ellipsis);
}

export function closeIcon() {
  return lucideIcon("x", X);
}

export function trashIcon() {
  return lucideIcon("trash-2", Trash2);
}

export function plusIcon() {
  return lucideIcon("plus", Plus);
}

export function chevronIcon() {
  return lucideIcon("chevron-right", ChevronRight);
}

export function cursorIcon() {
  return lucideIcon("mouse-pointer-2", MousePointer2);
}

export function navigateIcon() {
  return lucideIcon("pointer", Pointer);
}

export function moveIcon() {
  return lucideIcon("move", Move);
}

export function pencilIcon() {
  return lucideIcon("pencil", Pencil);
}

export function circleIcon() {
  return lucideIcon("circle", Circle);
}

export function rectangleIcon() {
  return lucideIcon("rectangle-horizontal", RectangleHorizontal);
}

export function arrowIcon() {
  return lucideIcon("arrow-up-right", ArrowUpRight);
}

export function textIcon() {
  return lucideIcon("type", Type);
}

export function undoIcon() {
  return lucideIcon("undo-2", Undo2);
}

export function micIcon() {
  return lucideIcon("mic", Mic);
}

export function micOffIcon() {
  return lucideIcon("mic-off", MicOff);
}

export function checkIcon() {
  return lucideIcon("check", Check);
}

type LucideIconNode = readonly (readonly [tag: string, attrs: Record<string, string | number | undefined>])[];

function lucideIcon(name: string, icon: LucideIconNode) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "afw-action-icon");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("data-lucide", name);
  svg.setAttribute("aria-hidden", "true");
  for (const [tag, attrs] of icon) {
    const child = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [attribute, value] of Object.entries(attrs)) {
      if (value !== undefined) child.setAttribute(attribute, String(value));
    }
    svg.append(child);
  }
  return svg;
}
