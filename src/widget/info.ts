import { node } from "./dom.js";

export function widgetInfo() {
  const help = document.createElement("a");
  help.href = "https://feetbag.applauselab.ai/docs/reviewing/";
  help.target = "_blank";
  help.rel = "noopener noreferrer";
  help.textContent = "Help & guides ↗";
  help.setAttribute("aria-label", "Feetbag help and guides (opens in a new tab)");
  return node("div", { className: "afw-info" }, [
    node("span", { text: "Feetbag v0.1.0" }), help,
  ]);
}
