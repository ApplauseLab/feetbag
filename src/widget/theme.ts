// Brand themes. Each theme pairs a logo set in assets/brand/ with the colour tokens the widget
// stylesheet reads as --afw-* custom properties. Annotation ink colours are content, not theme.

export type FeedbackWidgetThemeName = "green-gradient" | "green" | "blue";

export const DEFAULT_THEME: FeedbackWidgetThemeName = "green-gradient";

interface ThemeTokens {
  /** Icon tint, focus outline, selection box, menu hover. Must read on white. */
  readonly accent: string;
  /** Primary button fill (Export, Save). May be a gradient. */
  readonly accentFill: string;
  readonly accentEdge: string;
  readonly onAccent: string;
  /** Focus ring colour. */
  readonly ring: string;
  /** Dark controls: default buttons, active tool, undo bar. */
  readonly strong: string;
  readonly onStrong: string;
  /** Close button tile; matches the logo tile. */
  readonly tile: string;
  readonly tileInk: string;
  readonly tileGlow: string;
  /** Light accent washes for hover/pressed controls and expanded rows. */
  readonly tint: string;
  readonly tintStrong: string;
  readonly wash: string;
  readonly washStrong: string;
  /** Selection box fill. */
  readonly selection: string;
  /** Shadow colour as an "r,g,b" triplet. */
  readonly shadowRgb: string;
}

export const THEMES: Record<FeedbackWidgetThemeName, ThemeTokens> = {
  "green-gradient": {
    accent: "#00a83a",
    accentFill: "linear-gradient(#3dff7a,#00d447)",
    accentEdge: "#00a83a",
    onAccent: "#04240f",
    ring: "rgba(0,200,70,.35)",
    strong: "#0e2414",
    onStrong: "#e4ffec",
    tile: "linear-gradient(#1c1c1c,#0e2414 50%,#06501f 85%,#00a83a)",
    tileInk: "#e4ffec",
    tileGlow: "drop-shadow(0 0 5px rgba(0,255,78,.9))",
    tint: "#effff3",
    tintStrong: "#dcffe6",
    wash: "#f5f9f6",
    washStrong: "#e6efe9",
    selection: "rgba(0,200,70,.14)",
    shadowRgb: "4,30,14",
  },
  green: {
    accent: "#00b83a",
    accentFill: "#1a1a1a",
    accentEdge: "#000",
    onAccent: "#00ff4e",
    ring: "rgba(0,200,61,.35)",
    strong: "#1a1a1a",
    onStrong: "#fff",
    tile: "#1a1a1a",
    tileInk: "#00ff4e",
    tileGlow: "none",
    tint: "#effff3",
    tintStrong: "#dcffe6",
    wash: "#f6f8f7",
    washStrong: "#e8ece9",
    selection: "rgba(0,200,61,.14)",
    shadowRgb: "0,0,0",
  },
  blue: {
    accent: "#2f55f5",
    accentFill: "linear-gradient(#4c7dff,#2f55f5)",
    accentEdge: "#1f3fd0",
    onAccent: "#fff",
    ring: "rgba(47,85,245,.32)",
    strong: "#151a3d",
    onStrong: "#fff",
    tile: "linear-gradient(#1a1b2f,#0f153e 50%,#0b1274 85%,#0a1dbc)",
    tileInk: "#ddeefd",
    tileGlow: "drop-shadow(0 0 5px rgba(74,120,255,.9))",
    tint: "#f4f6ff",
    tintStrong: "#e9edff",
    wash: "#f7f8fb",
    washStrong: "#eceef4",
    selection: "rgba(47,85,245,.14)",
    shadowRgb: "10,16,60",
  },
};

export function resolveTheme(name: string | null | undefined): FeedbackWidgetThemeName {
  return name && Object.hasOwn(THEMES, name) ? (name as FeedbackWidgetThemeName) : DEFAULT_THEME;
}

/** Custom properties for every widget element, including overlays appended outside .afw-root. */
export function themeCss(name: FeedbackWidgetThemeName) {
  const t = THEMES[name];
  const vars = Object.entries(t)
    .map(([key, value]) => `--afw-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}:${value}`)
    .join(";");
  return `[data-afw-theme="${name}"]{${vars}}`;
}

/** Each independently mounted surface owns its tokens; descendants inherit them. */
export function applyTheme(element: HTMLElement, name: FeedbackWidgetThemeName = DEFAULT_THEME) {
  element.dataset.afwTheme = name;
}
