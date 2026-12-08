import { expect, it } from "bun:test";
import { mountFeedbackWidget } from "../src/index";
import { waitUntil } from "./harness/wait";

function click(name: string) {
  const surface = document.querySelector(".afw-page-annotation") ?? document;
  const button = [...surface.querySelectorAll("button")].find((item) => item.getAttribute("aria-label") === name || item.textContent === name);
  if (!button) throw new Error(`Missing button: ${name}`);
  button.click();
}

function field() {
  const control = document.querySelector<HTMLTextAreaElement>(".afw-root textarea");
  if (!control) throw new Error("Missing editor");
  return control;
}

function type(value: string) {
  field().value = value;
  field().dispatchEvent(new Event("input", { bubbles: true }));
}

function pick() {
  click("Add element");
  document.querySelector("h1")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
}

function mount() {
  document.body.append(Object.assign(document.createElement("h1"), { textContent: "Target" }));
  const widget = mountFeedbackWidget({ projectKey: "editor-lifecycle", screenshotProvider: async () => ({ blob: new Blob(["image"], { type: "image/png" }), width: 400, height: 300 }) });
  click("Feetbag");
  return widget;
}

function survivesRender(value: string) {
  type(value);
  field().focus();
  field().setSelectionRange(2, 5, "backward");
  // Programmatic click leaves focus in the editor, like a persistence notification.
  click("Add screenshot");
  expect(field().value).toBe(value);
  expect(document.activeElement).toBe(field());
  expect([field().selectionStart, field().selectionEnd, field().selectionDirection]).toEqual([2, 5, "backward"]);
  click("Close Feetbag");
  click("Feetbag");
  expect(field().value).toBe(value);
  const itemToggle = document.querySelector<HTMLButtonElement>(".afw-item-toggle[aria-expanded=true]");
  if (itemToggle) {
    const label = itemToggle.getAttribute("aria-label")!;
    click(label);
    click(label);
    expect(field().value).toBe(value);
  }
}

it("owns new, additional and edited element text across renders, and resets on save/cancel/re-pick", () => {
  const widget = mount();
  try {
    pick();
    survivesRender("Unfinished new comment");
    document.querySelector<HTMLFormElement>(".afw-form")!.requestSubmit();
    expect(field().value).toBe("Unfinished new comment");
    click("Cancel");
    pick();
    expect(field().value).toBe("");
    type("Original comment");
    click("Add comment");
    click("Add comment");
    survivesRender("Unfinished additional comment");
    click("Add comment");
    click("Add comment");
    expect(field().value).toBe("");
    click("Cancel");
    click("Edit");
    survivesRender("Changed original comment");
    click("Cancel");
    click("Edit");
    expect(field().value).toBe("Original comment");
    type("Saved revision");
    click("Save");
    click("Edit");
    expect(field().value).toBe("Saved revision");
  } finally { widget.unmount(); }
});

async function capture() {
  click("Add screenshot");
  click("Entire selected surface");
  await waitUntil(() => !!document.querySelector(".afw-page-annotation-canvas"));
}

it("does not start annotation or allocate URLs when a provider resolves after unmount", async () => {
  let resolve!: (capture: { blob: Blob; width: number; height: number }) => void;
  let requested = false;
  const created: string[] = [];
  URL.createObjectURL = () => { created.push("url"); return "blob:late-provider"; };
  const widget = mountFeedbackWidget({ projectKey: "late-provider", screenshotProvider: () => {
    requested = true;
    return new Promise((done) => { resolve = done; });
  } });
  click("Feetbag");
  click("Add screenshot");
  click("Entire selected surface");
  await waitUntil(() => requested);
  widget.unmount();
  resolve({ blob: new Blob(["late"]), width: 400, height: 300 });
  await new Promise((done) => setTimeout(done, 10));
  expect(created).toEqual([]);
  expect(document.querySelector(".afw-page-annotation")).toBeNull();
});

it("clear resets editor identities so later items cannot inherit discarded edits", async () => {
  const widget = mount();
  try {
    pick();
    type("Committed comment");
    click("Add comment");
    click("Edit");
    type("Discarded edit");
    click("More options");
    click("Clear feedback");
    click("Clear all");
    await waitUntil(() => !document.querySelector(".afw-item"));
    pick();
    expect(field().value).toBe("");
    type("Replacement comment");
    click("Add comment");
    expect(document.querySelector(".afw-root textarea")).toBeNull();
    click("Edit");
    expect(field().value).toBe("Replacement comment");
    click("Remove element");
    click("Undo removal");
    expect(document.querySelector(".afw-root textarea")).toBeNull();
    click("Edit");
    expect(field().value).toBe("Replacement comment");
  } finally { widget.unmount(); }
});

it("clear invalidates pending composition and allows a fresh capture", async () => {
  const widget = mount();
  try {
    pick();
    type("Committed comment");
    click("Add comment");
    await capture();
    let finish: BlobCallback | undefined;
    HTMLCanvasElement.prototype.toBlob = (callback) => { finish = callback; };
    draw();
    click("Save");
    await waitUntil(() => !!finish);
    // Exercise reset racing the uncancellable encoder through the mounted UI.
    click("More options");
    click("Clear feedback");
    click("Clear all");
    await waitUntil(() => !document.querySelector(".afw-item"));
    const created: string[] = [];
    URL.createObjectURL = () => { created.push("url"); return "blob:after-clear"; };
    finish!(new Blob(["stale"], { type: "image/png" }));
    await new Promise((done) => setTimeout(done, 10));
    expect(created).toEqual([]);
    expect(document.querySelector(".afw-item")).toBeNull();
    await capture();
    click("Save");
    await waitUntil(() => !!document.querySelector(".afw-screenshot"));
    expect(document.querySelectorAll(".afw-item")).toHaveLength(1);
  } finally { widget.unmount(); }
});

it("keeps an existing comment editor when capture completion expands another item", async () => {
  const widget = mount();
  try {
    pick();
    type("Original comment");
    click("Add comment");
    click("Edit");
    type("Still editing while capture finishes");
    await capture();
    click("Save");
    await waitUntil(() => !!document.querySelector(".afw-screenshot"));
    click("Target");
    expect(field().value).toBe("Still editing while capture finishes");
    click("Save");
    expect(document.querySelector(".afw-comment-text")?.textContent).toBe("Still editing while capture finishes");
  } finally { widget.unmount(); }
});

function draw() {
  const canvas = document.querySelector<HTMLCanvasElement>(".afw-page-annotation-canvas")!;
  canvas.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300, toJSON: () => ({}) });
  click("Rectangle");
  for (const [event, x, y] of [["pointerdown", 20, 20], ["pointermove", 120, 100], ["pointerup", 120, 100]] as const) {
    canvas.dispatchEvent(new PointerEvent(event, { bubbles: true, clientX: x, clientY: y, pointerId: 1, isPrimary: true, button: 0 }));
  }
}

it("owns new and edited screenshot notes across renders and discards cancelled text", async () => {
  const widget = mount();
  try {
    await capture();
    click("Save");
    await waitUntil(() => !!document.querySelector(".afw-screenshot"));
    click("Add note");
    survivesRender("Unfinished screenshot note");
    click("Add");
    click("Add note");
    expect(field().value).toBe("");
    click("Cancel");
    click("Edit");
    survivesRender("Changed screenshot note");
    click("Cancel");
    click("Edit");
    expect(field().value).toBe("Unfinished screenshot note");
    type("Saved screenshot note");
    click("Save");
    click("Edit");
    expect(field().value).toBe("Saved screenshot note");
  } finally { widget.unmount(); }
});

for (const mode of ["capture", "edit"] as const) {
  it(`rejects late ${mode} composition after unmount without allocating URLs`, async () => {
    const created: string[] = [], revoked: string[] = [];
    URL.createObjectURL = () => { const url = `blob:lifecycle-${created.length}`; created.push(url); return url; };
    URL.revokeObjectURL = (url) => { revoked.push(url); };
    const widget = mount();
    try {
      await capture();
      if (mode === "edit") {
        click("Save");
        await waitUntil(() => !!document.querySelector(".afw-screenshot"));
        click("Edit screenshot");
      }
      let finish: BlobCallback | undefined;
      HTMLCanvasElement.prototype.toBlob = (callback) => { finish = callback; };
      draw();
      click("Save");
      await waitUntil(() => !!finish);
      widget.unmount();
      const count = created.length;
      finish!(new Blob(["composed"], { type: "image/png" }));
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(created).toHaveLength(count);
      expect(created.every((url) => revoked.includes(url))).toBe(true);
      expect(document.querySelector(".afw-root")).toBeNull();
      expect(document.querySelector(".afw-page-annotation")).toBeNull();
    } finally { widget.unmount(); }
  });
}
