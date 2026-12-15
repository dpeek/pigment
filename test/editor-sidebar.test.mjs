import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { setMaxListeners } from "node:events";
import { appContentBounds } from "../src/app-layout.ts";
import { BoardImageImportError } from "../src/board/image-assets.ts";
import { createFrameClock } from "../src/core/frame-clock.ts";
import { createMotion } from "../src/core/motion.ts";
import { screenToWorld } from "../src/core/camera.ts";
import { transformPoint } from "../src/core/geometry.ts";
import { loadGlyphFace } from "../src/core/glyph-run.ts";
import { themeColor } from "../src/theme.ts";
import { layoutOutlineText, setDocumentTextFaces } from "../src/text-layout.ts";
import { layerRowBounds, layoutLayers } from "../src/editor/layers-layout.ts";
import { layoutPropertiesPanel } from "../src/editor/properties-layout.ts";
import { layoutToolbar } from "../src/editor/toolbar-layout.ts";
import { getNodeProperty } from "../src/editor/properties.ts";
import { getRectCorners } from "../src/editor/geometry.ts";
import { findNode, resolveScene } from "../src/editor/scene-tree.ts";
import {
  AFTERGLOW_COLLAPSED_FRAMES,
  scene as afterglow,
} from "../src/example-scene.ts";
import { applyBoardOperations } from "../src/board/document.ts";
import { createTooltipController, renderTooltip } from "../src/ui/tooltip.ts";
import {
  restoreTypography,
  snapshotTypography,
  updateTypography,
} from "../src/ui/typography.ts";
import {
  restoreMetrics,
  snapshotMetrics,
  updateMetric,
} from "../src/ui/metrics.ts";

const { createEditor } = await import("../src/editor/editor.ts");
const { iconCatalog, iconIds } = await import("../src/icons/index.ts");

const fontBytes = await readFile(
  new URL("../public/fonts/pigment-sans-latin.woff2", import.meta.url),
);
const sansFace = await loadGlyphFace(Uint8Array.from(fontBytes).buffer);
function installDocumentFace(t) {
  setDocumentTextFaces({ "katagami-sans": sansFace });
  t.after(() => setDocumentTextFaces(undefined));
}

// Exercise the real view and controller together; only browser primitives are stubbed.
class ElementStub extends EventTarget {
  constructor(tagName = "div") {
    super();
    this.tagName = tagName;
    this.style = {
      setProperty(name, value) {
        this[name] = value;
      },
    };
    this.dataset = {};
    this.children = [];
    this.attributes = new Map();
    this.captures = new Set();
    this.clientWidth = 1280;
    this.clientHeight = 720;
  }
  append(...children) {
    for (const child of children) {
      child.remove();
      child.parent = this;
      this.children.push(child);
    }
  }
  remove() {
    if (this.parent)
      this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = undefined;
  }
  replaceChildren(...children) {
    for (const child of this.children) child.parent = undefined;
    this.children = [];
    this.append(...children);
  }
  setAttribute(name, value) {
    this.attributes.set(name, value);
  }
  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }
  removeAttribute(name) {
    this.attributes.delete(name);
  }
  classList = { add() {} };
  matches(selector) {
    if (selector === ":hover") return this.hovered === true;
    if (selector === ":active") return this.active === true;
    return (
      selector === ":focus-visible" &&
      this.focusVisible === true &&
      document.activeElement === this
    );
  }
  contains(element) {
    return (
      element === this || this.children.some((child) => child.contains(element))
    );
  }
  closest(selector) {
    return selector
      .split(",")
      .some((part) =>
        part.startsWith("#")
          ? this.id === part.slice(1)
          : this.tagName === part,
      )
      ? this
      : (this.parent?.closest(selector) ?? null);
  }
  focus() {
    if (document.activeElement !== this) document.activeElement?.blur();
    document.activeElement = this;
    this.dispatchEvent(new Event("focus"));
  }
  select() {}
  blur() {
    if (document.activeElement === this) {
      document.activeElement = undefined;
      this.dispatchEvent(new Event("blur"));
    }
  }
  getBoundingClientRect() {
    return {
      left: 0,
      top: 0,
      width: this.clientWidth,
      height: this.clientHeight,
    };
  }
  setPointerCapture(id) {
    this.captures.add(id);
  }
  hasPointerCapture(id) {
    return this.captures.has(id);
  }
  releasePointerCapture(id) {
    if (this.captures.delete(id))
      this.dispatchEvent(
        Object.assign(new Event("lostpointercapture"), { pointerId: id }),
      );
  }
}
class InputStub extends ElementStub {
  #value;
  get value() {
    return this.#value;
  }
  set value(value) {
    if (this.tagName === "textarea" && value !== this.#value)
      this.setSelectionRange(value.length, value.length, "none");
    this.#value = value;
  }
  classList = {
    contains: (name) => (this.className ?? "").split(/\s+/).includes(name),
  };
  click() {
    this.dispatchEvent(new Event("click"));
  }
  setSelectionRange(start, end, direction) {
    this.selectionStart = start;
    this.selectionEnd = end;
    this.selectionDirection = direction;
  }
}
const descendants = (element) =>
  element.children.flatMap((child) => [child, ...descendants(child)]);
const foregroundRects = (editor) =>
  editor.overlay.foreground.flatMap((layer) => layer.rectangles);
const foregroundRect = (editor, id) =>
  foregroundRects(editor).find((rect) => rect.id === id);
const chromeOccluders = (editor) =>
  editor.overlay.layers
    .flatMap((layer) => layer.rectangles)
    .filter((rect) => rect.occludesForeground);
const outlineOrigins = (editor, id) =>
  ["nw", "ne", "se", "sw"].map((corner) => {
    const { tx, ty } = foregroundRect(
      editor,
      `selection-${id}-${corner}`,
    ).transform;
    return { x: tx, y: ty };
  });
const orderingShapes = (ids) =>
  [...ids].map((id) => ({
    type: "rect",
    id,
    x: 100,
    y: 100,
    width: 200,
    height: 120,
  }));
function nativeBounds(button) {
  const { left, top, width, height } = button.style;
  return {
    x: parseFloat(left),
    y: parseFloat(top),
    width: parseFloat(width),
    height: parseFloat(height),
  };
}

function assertIconOnlySelectionToolbar(editor, duplicateButton) {
  const toolbar = editor.overlay.layers.find((layer) =>
    layer.rectangles.some(({ id }) => id === "ui-toolbar-secondary"),
  );
  assert.deepEqual(toolbar.labels, []);
  const bounds = toolbar.rectangles.find(
    ({ id }) => id === "ui-toolbar-duplicate",
  );
  const icon = toolbar.icons.find(
    ({ source }) => source === iconCatalog.duplicate,
  );
  assert.ok(icon, "the duplicate glyph is painted");
  assert.equal(icon.x + icon.width / 2, bounds.x + bounds.width / 2);
  assert.equal(icon.y + icon.height / 2, bounds.y + bounds.height / 2);
  assert.equal(
    duplicateButton.getAttribute("aria-label"),
    "Duplicate selection",
  );
  assert.equal(duplicateButton.getAttribute("aria-keyshortcuts"), "Meta+D");
  const target = toolbar.tooltipTargets.find(
    ({ id }) => id === duplicateButton.id,
  );
  assert.equal(target.label, "Duplicate selection");
  assert.equal(target.shortcut, "⌘D");
}

function emit(target, type, extra = {}) {
  const event = Object.assign(
    new Event(type, { cancelable: true }),
    type === "input" ? { inputType: "" } : {},
    extra,
  );
  target.dispatchEvent(event);
  return event;
}

function changeCheckbox(input, checked) {
  input.checked = checked;
  emit(input, "change");
}

function setup(
  t,
  children = [
    {
      type: "rect",
      id: "shape",
      x: 100,
      y: 100,
      width: 200,
      height: 120,
      cornerRadius: 10,
    },
  ],
  clocked = false,
  motion,
  options = {},
) {
  setMaxListeners(1000);
  const body = new ElementStub("body");
  const element = (id) =>
    descendants(body).find((candidate) => candidate.id === id);
  const frames = new Map();
  let nextFrame = 1;
  const globals = {
    Element: ElementStub,
    HTMLElement: ElementStub,
    HTMLButtonElement: ElementStub,
    HTMLInputElement: InputStub,
    window: new EventTarget(),
    navigator: { platform: "MacIntel" },
    requestAnimationFrame(callback) {
      const id = nextFrame++;
      frames.set(id, callback);
      return id;
    },
    cancelAnimationFrame(id) {
      frames.delete(id);
    },
    OffscreenCanvas: class {
      getContext() {
        return {
          font: "",
          measureText(text) {
            const size = Number(this.font.match(/([\d.]+)px/)?.[1]) || 14;
            const width = (text.length * size) / 2;
            return {
              width,
              fontBoundingBoxAscent: size * 0.8,
              fontBoundingBoxDescent: size * 0.2,
              actualBoundingBoxLeft: 0,
              actualBoundingBoxRight: width,
              actualBoundingBoxAscent: size * 0.7,
              actualBoundingBoxDescent: 0,
            };
          },
        };
      }
    },
    WheelEvent: { DOM_DELTA_PIXEL: 0, DOM_DELTA_LINE: 1, DOM_DELTA_PAGE: 2 },
    document: {
      body,
      createElement: (tag) =>
        tag === "input" || tag === "textarea"
          ? new InputStub(tag)
          : new ElementStub(tag),
      createElementNS: (_, tag) => new ElementStub(tag),
      getElementById: element,
      querySelector: (selector) => element(selector.slice(1)),
    },
  };
  const old = Object.keys(globals).map((key) => [
    key,
    Object.getOwnPropertyDescriptor(globalThis, key),
  ]);
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value,
    });
  const inspector = new ElementStub("aside");
  inspector.id = "editor-inspector";
  const layerTree = new ElementStub("div");
  layerTree.id = "editor-layers";
  const properties = new ElementStub("aside");
  properties.id = "editor-properties";
  inspector.append(layerTree);
  body.append(inspector, properties);
  const surface = new ElementStub("div");
  surface.id = "editor-surface";
  body.append(surface);
  for (const [groupId, actions] of [
    [
      "editor-toolbar",
      [
        "select-tool",
        "rectangle-tool",
        "text-tool",
        "icon-tool",
        "insert-select",
        "insert-checkbox",
        "insert-text-input",
        "insert-field",
        "insert-button",
        "snap",
        "preview",
      ],
    ],
    [
      "editor-selection-toolbar",
      [
        "frame-selection",
        "unframe-selection",
        "duplicate",
        "delete",
        "send-to-back",
        "send-backward",
        "bring-forward",
        "bring-to-front",
        "undo",
        "redo",
        "reset",
      ],
    ],
  ]) {
    const group = new ElementStub("div");
    group.id = groupId;
    group.setAttribute("role", "toolbar");
    body.append(group);
    for (const action of actions) {
      const button = new ElementStub("button");
      button.id = `editor-${action}`;
      button.hidden = button.disabled = true;
      group.append(button);
    }
  }
  const {
    background = { type: "solid", color: { r: 0, g: 0, b: 0, a: 1 } },
    viewportWidth,
    ...editorOptions
  } = options;
  if (viewportWidth !== undefined) surface.clientWidth = viewportWidth;
  const scene = { background, children };
  const clock = clocked
    ? createFrameClock(
        () => {
          void editor.overlay;
        },
        {
          requestFrame: requestAnimationFrame,
          cancelFrame: cancelAnimationFrame,
          now: performance.now.bind(performance),
          setTimer: setTimeout,
          clearTimer: clearTimeout,
        },
      )
    : undefined;
  const editor = createEditor(surface, scene, {
    ...editorOptions,
    clock,
    motion,
  });
  const pointer = (type, x, y, extra = {}) =>
    emit(surface, type, {
      clientX: x,
      clientY: y,
      button: 0,
      buttons: type === "pointerup" ? 0 : 1,
      pointerId: 1,
      isPrimary: true,
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      ...extra,
    });
  const key = (type, key, extra = {}) =>
    emit(window, type, {
      key,
      code: key === " " ? "Space" : key,
      repeat: false,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      ...extra,
    });
  const wheel = (x, y, extra = {}) =>
    emit(surface, "wheel", {
      clientX: x,
      clientY: y,
      deltaX: 0,
      deltaY: 80,
      deltaMode: 0,
      ctrlKey: false,
      metaKey: false,
      ...extra,
    });
  const frame = (timestamp) => {
    const pending = [...frames.values()];
    frames.clear();
    for (const callback of pending) callback(timestamp);
  };
  t.after(() => {
    clock?.destroy();
    editor.destroy();
    for (const [key, descriptor] of old) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  return {
    editor,
    scene,
    surface,
    element,
    pointer,
    key,
    wheel,
    frame,
    pendingFrames: () => frames.size,
  };
}

test("inline Select item editors keep stable IDs and clears a removed initial selection", (t) => {
  const { editor, element, key } = setup(t, [], false, undefined, {
    board: { commit() {} },
  });
  emit(element("editor-insert-select"), "click");
  const component = () =>
    editor.scene.children.find(({ type }) => type === "component");
  const rects = () =>
    editor.overlay.layers.flatMap(({ rectangles }) => rectangles);
  const panel = element("editor-select-panel-trigger");
  assert.equal(panel.getAttribute("aria-expanded"), "true");
  assert.ok(rects().some(({ id }) => id === "ui-select-inspector"));
  const iconId = "editor-select-item-1-icon";
  const labelId = "editor-select-item-1-label";
  const removeId = "editor-select-item-1-remove";
  const [iconBounds, labelBounds, removeBounds] = [
    iconId,
    labelId,
    removeId,
  ].map((key) => rects().find(({ id }) => id === key));
  assert.equal(iconBounds.y, labelBounds.y);
  assert.equal(labelBounds.y, removeBounds.y);
  assert.ok(iconBounds.x + iconBounds.width < labelBounds.x);
  assert.ok(labelBounds.x + labelBounds.width < removeBounds.x);
  const closedPicker = editor.overlay.layers.find(({ rectangles }) =>
    rectangles.some(({ id }) => id === iconId),
  );
  assert.equal(closedPicker.icons.length, 1);
  assert.equal(closedPicker.labels.length, 0);
  assert.equal(element(iconId + "-option-0"), undefined);

  const setText = (id, value, accept = "Enter") => {
    const input = element(id);
    input.focus();
    input.value = value;
    emit(input, "input");
    emit(input, "keydown", { key: accept });
  };
  setText("editor-select-name", "Shape picker");
  setText("editor-select-placeholder", "Pick a shape");
  setText(labelId, "Renamed rectangle");
  setText(labelId, "Canceled draft", "Escape");
  assert.equal(component().props.label, "Shape picker");
  assert.equal(component().props.placeholder, "Pick a shape");
  assert.equal(component().props.options[0].label, "Renamed rectangle");
  assert.equal(component().props.options[0].value, "rectangle");
  assert.equal(component().props.initialValue, "rectangle");

  element(iconId).focus();
  key("keydown", "Home");
  assert.equal(element(iconId + "-option-0").textContent, "No icon");
  key("keydown", "Enter");
  assert.equal(component().props.options[0].icon, undefined);
  assert.equal(element(iconId + "-option-0"), undefined);

  emit(element("editor-select-add-item"), "click");
  const added = component().props.options.at(-1).value;
  assert.ok(added);
  assert.equal(document.activeElement.id, "editor-select-item-4-label");
  setText("editor-select-item-4-label", "Custom option");
  const initial = element("editor-select-initial");
  initial.focus();
  key("keydown", "End");
  key("keydown", "Enter");
  assert.equal(component().props.initialValue, added);
  assert.equal(component().props.options.at(-1).label, "Custom option");
  emit(element("editor-select-item-4-remove"), "click");
  assert.equal(component().props.options.length, 3);
  assert.equal(component().props.initialValue, undefined);
  key("keydown", "z", { metaKey: true });
  assert.equal(component().props.initialValue, added);

  const before = nativeBounds(element("editor-properties-trigger")).y;
  emit(panel, "click");
  void editor.overlay;
  assert.ok(nativeBounds(element("editor-properties-trigger")).y < before);
  emit(panel, "click");
  for (const id of [1, 2, 3, 5])
    emit(element("editor-select-item-" + id + "-remove"), "click");
  assert.deepEqual(component().props.options, []);
  assert.equal(element(labelId), undefined);
  assert.equal(element("editor-select-initial").textContent, "None");
});

test("Select exposes only horizontal resize handles and keeps its authored height", (t) => {
  const select = {
    id: "select",
    type: "component",
    component: "select",
    version: 1,
    x: 500,
    y: 250,
    width: 160,
    height: 40,
    props: { label: "Select", options: [] },
  };
  const { editor, element, pointer, key } = setup(t, [select]);
  const node = () => editor.scene.children[0];
  pointer("pointerdown", 580, 270);
  pointer("pointerup", 580, 270);
  const handles = editor.overlay.foreground
    .flatMap(({ rectangles }) => rectangles)
    .map(({ id }) => id)
    .filter((id) => id.startsWith("resize-handle-"));
  assert.deepEqual(handles, ["resize-handle-e", "resize-handle-w"]);
  assert.equal(element("editor-property-height").disabled, true);
  assert.equal(element("editor-property-width").disabled, false);

  pointer("pointerdown", 580, 250);
  pointer("pointermove", 580, 234);
  pointer("pointerup", 580, 234);
  assert.equal(node().height, 40);
  key("keydown", "z", { metaKey: true });

  pointer("pointerdown", 660, 270);
  pointer("pointermove", 730, 300, { shiftKey: true });
  pointer("pointerup", 730, 300, { shiftKey: true });
  assert.equal(node().width, 230);
  assert.equal(node().height, 40);
  assert.deepEqual(getRectCorners(node()).nw, { x: 500, y: 250 });
  key("keydown", "z", { metaKey: true });
  assert.equal(node().width, 160);
  assert.equal(node().height, 40);
});

test("Checkbox inserts from the toolbar and its inspector edits undo independently", (t) => {
  const { editor, element, key } = setup(t, [], false, undefined, {
    board: { commit() {} },
  });
  emit(element("editor-insert-checkbox"), "click");
  const node = () => editor.scene.children[0];
  assert.equal(node().component, "checkbox");
  assert.equal(node().height, 20);
  assert.equal(
    element("editor-checkbox-panel-trigger").getAttribute("aria-expanded"),
    "true",
  );
  assert.equal(
    element("editor-select-panel-trigger").closest("h2").hidden,
    true,
  );
  const label = element("editor-checkbox-label");
  label.focus();
  label.value = "Send updates";
  emit(label, "input");
  emit(label, "keydown", { key: "Enter" });
  changeCheckbox(element("editor-checkbox-initial-checked"), true);
  changeCheckbox(element("editor-checkbox-disabled"), true);
  assert.deepEqual(node().props, {
    label: "Send updates",
    initialChecked: true,
    disabled: true,
  });
  key("keydown", "z", { metaKey: true });
  assert.deepEqual(node().props, {
    label: "Send updates",
    initialChecked: true,
  });
});

test("the Text Input inspector authors type and placeholder independently of playback", (t) => {
  const { editor, element, key } = setup(t, [], false, undefined, {
    board: { commit() {} },
  });
  emit(element("editor-insert-text-input"), "click");
  const node = () => editor.scene.children[0];
  assert.equal(node().component, "text-input");
  const placeholder = element("editor-text-input-placeholder");
  placeholder.focus();
  placeholder.value = "Enter your password";
  emit(placeholder, "input");
  emit(placeholder, "keydown", { key: "Enter" });
  emit(element("editor-text-input-mode-password"), "click");
  assert.deepEqual(node().props, {
    label: "Text input",
    placeholder: "Enter your password",
    mode: "password",
  });
  assert.equal(
    element("editor-text-input-mode-password").getAttribute("aria-pressed"),
    "true",
  );
  key("keydown", "z", { metaKey: true });
  assert.equal(node().props.mode, undefined);
});

test("Insert Button adds a button to the selected stack and its style and disabled state round trip through history", (t) => {
  const frame = {
    type: "frame",
    id: "login",
    x: 0,
    y: 0,
    width: 240,
    height: 160,
    layout: { direction: "column", align: "stretch", paddingX: 12 },
    children: [],
  };
  const { editor, element, select, key } = treeFixture(t, [frame], {
    board: { commit() {} },
  });
  select(frame.id);
  emit(element("editor-insert-button"), "click");
  const node = () => editor.scene.children[0].children[0];
  assert.equal(node().component, "button");
  assert.equal(node().width, 216);
  assert.equal(node().height, 36);
  const label = element("editor-button-label");
  label.focus();
  label.value = "Sign in";
  emit(label, "input");
  emit(label, "keydown", { key: "Enter" });
  emit(element("editor-button-style-secondary"), "click");
  changeCheckbox(element("editor-button-disabled"), true);
  assert.deepEqual(node().props, {
    label: "Sign in",
    style: "secondary",
    disabled: true,
  });
  assert.equal(
    element("editor-button-style-secondary").getAttribute("aria-pressed"),
    "true",
  );
  key("keydown", "z", { metaKey: true });
  assert.deepEqual(node().props, { label: "Sign in", style: "secondary" });
});

test("a Field edits its Text Input label and reflows as one node when toggling label visibility", (t) => {
  const frame = {
    type: "frame",
    id: "login",
    x: 0,
    y: 0,
    width: 240,
    height: 200,
    layout: { direction: "column", align: "stretch", gap: 8, paddingX: 12 },
    children: orderingShapes("a"),
  };
  const persisted = {
    background: { type: "solid", color: { r: 0, g: 0, b: 0, a: 1 } },
    children: [frame],
  };
  let server = persisted;
  const { editor, element, select, key } = treeFixture(
    t,
    [structuredClone(frame)],
    {
      board: {
        commit(operations) {
          server = applyBoardOperations(server, operations);
        },
      },
    },
  );
  select(frame.id);
  emit(element("editor-insert-field"), "click");
  const node = () =>
    editor.scene.children[0].children.find(
      (child) => child.component === "field",
    );
  assert.equal(node().width, 216);
  assert.equal(node().height, 56);
  const label = element("editor-field-label");
  label.focus();
  label.value = "Work email";
  emit(label, "input");
  emit(label, "keydown", { key: "Enter" });
  emit(element("editor-field-mode-email"), "click");
  assert.equal(node().props.control.props.label, "Work email");
  assert.equal(node().props.control.props.mode, "email");
  select(node().id);
  key("keydown", "[", { metaKey: true });
  const nextLayerY = () =>
    getRectCorners(editor.scene.children[0].children[1]).nw.y;
  assert.equal(editor.scene.children[0].children[0].id, node().id);
  assert.equal(nextLayerY(), 64);
  changeCheckbox(element("editor-field-show-label"), false);
  assert.equal(node().height, 36);
  assert.equal(nextLayerY(), 44);
  assert.equal(
    server.children[0].children[0].props.control.props.label,
    "Work email",
  );
  assert.equal(server.children[0].children[0].height, 36);
  key("keydown", "z", { metaKey: true });
  assert.equal(node().height, 56);
  assert.equal(nextLayerY(), 64);
});

function dragFixture(t, ids = "abcde", clocked = false, motion) {
  const fixture = setup(t, orderingShapes(ids), clocked, motion);
  const { editor, element, surface } = fixture;
  const current = () =>
    layoutLayers(surface.clientWidth, surface.clientHeight, ids.length, 0);
  const point = (id) => {
    const index = [...editor.scene.children]
      .reverse()
      .findIndex((node) => node.id === id);
    const row = layerRowBounds(current(), index);
    return [row.x + Math.min(60, row.width / 2), row.y + row.height / 2];
  };
  const select = (id, metaKey = false) =>
    emit(
      element("editor-layers").children.find(
        (row) => row.dataset.layerId === id,
      ),
      "click",
      { metaKey },
    );
  const order = () => editor.scene.children.map((node) => node.id).join("");
  const overlayRect = (id) =>
    editor.overlay.layers
      .flatMap((layer) => layer.rectangles)
      .find((rect) => rect.id === id);
  return { ...fixture, current, point, select, order, overlayRect };
}

test("layer row clicks and command-clicks remain selection gestures below the drag threshold", (t) => {
  const { pointer, point, surface, order, element, overlayRect } =
    dragFixture(t);
  const [x, y] = point("b");
  pointer("pointerdown", x, y);
  pointer("pointermove", x + 3, y);
  pointer("pointerup", x + 3, y);
  assert.equal(surface.dataset.selectedId, "b");
  assert.equal(overlayRect("ui-layer-insertion"), undefined);
  pointer("pointerdown", ...point("d"), { metaKey: true });
  pointer("pointerup", ...point("d"), { metaKey: true });
  assert.deepEqual(JSON.parse(surface.dataset.selectedIds), ["b", "d"]);
  pointer("pointerdown", ...point("b"), { metaKey: true });
  pointer("pointerup", ...point("b"), { metaKey: true });
  assert.equal(surface.dataset.selectedId, "d");
  assert.equal(order(), "abcde");
  assert.equal(element("editor-undo").disabled, true);
});

test("a layer row retargets hover to press and adopts selection on pointer release", (t) => {
  let now = 0;
  const motion = createMotion(
    () => {},
    () => now,
  );
  const { pointer, point, overlayRect, surface } = dragFixture(
    t,
    "abc",
    false,
    motion,
  );
  const color = () => overlayRect("ui-layer-b").fill.color;
  const [x, y] = point("b");
  assert.deepEqual(color(), themeColor("surface"));
  pointer("pointermove", x, y);
  assert.deepEqual(color(), themeColor("surface"));
  motion.sample((now = 40));
  const hovered = color();
  assert.ok(
    hovered.r > themeColor("surface").r && hovered.r < themeColor("hover").r,
  );
  pointer("pointerdown", x, y);
  assert.deepEqual(color(), hovered);
  motion.sample((now = 100));
  assert.deepEqual(color(), themeColor("pressed"));
  pointer("pointerup", x, y);
  assert.equal(surface.dataset.selectedId, "b");
  assert.deepEqual(color(), themeColor("accent"));
});

test("Layers and Properties disclosures independently reflow their content and preserve the selection", (t) => {
  const { editor, surface, select, element, overlayRect } = dragFixture(
    t,
    "ab",
  );
  select("a");
  const layers = element("editor-layers-trigger"),
    properties = element("editor-properties-trigger");
  const layerContent = element(layers.attributes.get("aria-controls"));
  const propertyContent = element(properties.attributes.get("aria-controls"));
  const width = element("editor-property-width");
  const selectedRow = element("editor-layers").children.find(
    (row) => row.dataset.layerId === "a",
  );
  assert.equal(layers.attributes.get("aria-expanded"), "true");
  assert.equal(properties.attributes.get("aria-expanded"), "true");
  assert.ok(layerContent.contains(selectedRow));
  assert.ok(propertyContent.contains(width));
  const expandedY = overlayRect("ui-properties-panel").y;

  selectedRow.focus();
  emit(layers, "click");
  assert.equal(layers.attributes.get("aria-expanded"), "false");
  assert.equal(layerContent.hidden, true);
  assert.equal(document.activeElement, layers);
  assert.equal(overlayRect("ui-layer-a"), undefined);
  assert.equal(overlayRect("ui-properties-panel").y, expandedY);
  assert.equal(width.hidden, false);
  assert.equal(surface.dataset.selectedId, "a");
  assert.equal(element("editor-undo").disabled, true);

  width.focus();
  width.value = "175";
  emit(width, "input");
  emit(properties, "click");
  assert.equal(properties.attributes.get("aria-expanded"), "false");
  assert.equal(propertyContent.hidden, true);
  assert.equal(document.activeElement, properties);
  assert.equal(width.hidden, true);
  assert.equal(overlayRect(width.id), undefined);
  assert.equal(findNode(editor.scene, "a").width, 175);

  emit(layers, "click");
  assert.equal(layerContent.hidden, false);
  assert.equal(overlayRect("ui-properties-panel").y, expandedY);
  select("b");
  assert.equal(surface.dataset.selectedId, "b");
  assert.equal(
    propertyContent.hidden,
    true,
    "changing the selection retains the disclosure state",
  );
  emit(properties, "click");
  assert.equal(propertyContent.hidden, false);
  assert.equal(width.hidden, false);
  assert.equal(width.value, "200");
  width.focus();
  width.value = "150";
  emit(width, "input");
  emit(width, "keydown", { key: "Enter" });
  assert.equal(findNode(editor.scene, "b").width, 150);
});

test("Arrange holds its position when Layers collapses", (t) => {
  const { select, surface, element, overlayRect } = dragFixture(t, "ab");
  select("a");
  select("b", true);
  const expandedY = overlayRect("ui-arrangement-panel").y;
  const layers = element("editor-layers-trigger");
  emit(layers, "click");
  assert.equal(overlayRect("ui-arrangement-panel").y, expandedY);
  assert.equal(element("editor-properties").hidden, true);
  assert.equal(overlayRect("ui-properties-panel"), undefined);
  assert.equal(surface.dataset.selectedCount, "2");
  emit(layers, "click");
  assert.equal(overlayRect("ui-arrangement-panel").y, expandedY);
  assert.equal(element("editor-undo").disabled, true);
});

test("phone inspector triggers stay fixed while their labelled popovers switch and dismiss", (t) => {
  const { editor, element, surface, wheel, pointer, key } = setup(
    t,
    orderingShapes("ab"),
    false,
    undefined,
    { viewportWidth: 390 },
  );
  const rect = (id) =>
    editor.overlay.layers
      .flatMap((layer) => layer.rectangles)
      .find((r) => r.id === id);
  const panel = (name) => rect(`ui-${name}-panel`);
  const popover = (name) => rect(`editor-${name}-trigger-popover`);
  const trigger = (name) => element(`editor-${name}-trigger`);
  const box = ({ x, y, width, height }) => ({ x, y, width, height });
  const rail = {
    layers: box(panel("layers")),
    properties: box(panel("properties")),
  };
  for (const name of ["layers", "properties"]) {
    const bounds = rail[name];
    assert.equal(trigger(name).attributes.get("aria-expanded"), "false");
    assert.equal(bounds.width, bounds.height);
    assert.equal(
      name === "layers" ? bounds.x : bounds.x + bounds.width,
      name === "layers" ? 8 : 382,
    );
    assert.equal(parseFloat(trigger(name).style.left), bounds.x + 2);
    assert.equal(parseFloat(trigger(name).style.width), bounds.width - 4);
  }
  wheel(rail.properties.x - 40, rail.properties.y + 8);
  const moved = { ...editor.camera };
  assert.notEqual(moved.y, 0);
  wheel(rail.properties.x + 8, rail.properties.y + 8);
  assert.deepEqual(editor.camera, moved);
  emit(trigger("properties"), "click");
  const popup = popover("properties");
  assert.equal(popup.width, 276);
  assert.ok(popup.x + popup.width + 8 <= rail.properties.x);
  assert.deepEqual(box(panel("properties")), rail.properties);
  assert.deepEqual(box(panel("layers")), rail.layers);
  assert.equal(
    element("editor-properties-trigger-content").attributes.get("role"),
    "dialog",
  );
  for (const bounds of [popup, rail.layers, rail.properties]) {
    assert.ok(
      chromeOccluders(editor).some((rect) =>
        ["x", "y", "width", "height"].every((key) => rect[key] === bounds[key]),
      ),
    );
  }
  assert.equal(element("editor-background-paint").hidden, false);
  assert.ok(
    editor.overlay.layers.some((layer) =>
      layer.labels.some(
        (label) =>
          label.text === "Properties" &&
          label.x >= popup.x &&
          label.x < popup.x + popup.width,
      ),
    ),
  );
  // Both the nested GPU picker and its Escape handler retain ownership of their events.
  const swatch = rect("editor-background-paint");
  pointer("pointerdown", swatch.x + 8, swatch.y + 8);
  pointer("pointerup", swatch.x + 8, swatch.y + 8);
  const picker = rect("ui-color-picker");
  assert.ok(picker);
  emit(window, "pointerdown", {
    clientX: picker.x + 4,
    clientY: picker.y + picker.height - 4,
  });
  assert.ok(popover("properties"));
  key("keydown", "Escape");
  assert.equal(rect("ui-color-picker"), undefined);
  assert.ok(popover("properties"));
  emit(trigger("layers"), "click");
  assert.equal(popover("properties"), undefined);
  assert.equal(trigger("properties").attributes.get("aria-expanded"), "false");
  assert.ok(popover("layers"));
  assert.ok(popover("layers").x >= rail.layers.x + rail.layers.width + 8);
  for (const row of element("editor-layers").children)
    emit(row, "click", { metaKey: true });
  assert.equal(surface.dataset.selectedCount, "2");
  assert.deepEqual(box(panel("arrangement")), rail.properties);
  assert.equal(trigger("arrangement").attributes.get("aria-expanded"), "false");
  emit(trigger("arrangement"), "click");
  assert.equal(popover("layers"), undefined);
  assert.equal(popover("arrangement").width, 276);
  assert.deepEqual(box(panel("layers")), rail.layers);
  emit(window, "pointerdown", { clientX: 2, clientY: 400 });
  assert.equal(popover("arrangement"), undefined);
  emit(trigger("arrangement"), "click");
  surface.clientWidth = 560;
  assert.equal(
    panel("layers").width,
    layoutToolbar(560, surface.clientHeight).layersViewport.width,
  );
  assert.equal(trigger("layers").attributes.get("aria-expanded"), "true");
  surface.clientWidth = 559;
  assert.equal(panel("layers").width, panel("layers").height);
  assert.equal(popover("arrangement"), undefined);
});

test("touch scrollbar drags reveal the last layer and property without moving the camera", (t) => {
  const shapes = orderingShapes("abcdefghijkl").map((node) => ({
    ...node,
    y: 350,
  }));
  const group = {
    type: "frame",
    id: "group",
    x: 0,
    y: 0,
    width: 300,
    height: 500,
    children: orderingShapes("mnopqrstuvwxyz"),
  };
  const { editor, surface, element, pointer, wheel } = setup(
    t,
    [...shapes, group],
    false,
    undefined,
    { viewportWidth: 390, initialCollapsedFrameIds: ["group"] },
  );
  const trigger = element("editor-layers-trigger");
  emit(trigger, "click");
  const rect = (id) =>
    editor.overlay.layers
      .flatMap((layer) => layer.rectangles)
      .find((item) => item.id === id);
  const closedGroupHeight = rect("editor-layers-trigger-popover").height;
  assert.equal(
    rect("ui-layers-scrollbar"),
    undefined,
    "all top-level rows fit before opening the frame",
  );
  const groupRow = element("editor-layers").children.find(
    (row) => row.dataset.layerId === group.id,
  );
  emit(groupRow, "keydown", { key: "ArrowRight" });
  const popup = rect("editor-layers-trigger-popover");
  assert.ok(popup.height > closedGroupHeight);
  const panel = rect("ui-layers-panel");
  const camera = { ...editor.camera };
  function dragThumbToEnd(id, surfaceBounds) {
    const thumb = rect(id);
    assert.ok(thumb);
    const x = thumb.x - 8; // Inside the touch track, outside the painted thumb.
    const touch = { pointerType: "touch" };
    pointer("pointerdown", x, thumb.y + 4, touch);
    assert.equal(surface.hasPointerCapture(1), true);
    pointer("pointermove", x, surfaceBounds.y + surfaceBounds.height, touch);
    pointer("pointerup", x, surfaceBounds.y + surfaceBounds.height, touch);
    assert.equal(surface.hasPointerCapture(1), false);
    const bottom = rect(id);
    assert.equal(
      bottom.y + bottom.height,
      surfaceBounds.y + surfaceBounds.height - 2,
    );
    assert.deepEqual(editor.camera, camera);
  }
  dragThumbToEnd("ui-layers-scrollbar", popup);
  const last = rect("ui-layer-a");
  assert.ok(last.y + last.height <= popup.y + popup.height);
  pointer("pointerdown", last.x + 10, last.y + 12);
  pointer("pointerup", last.x + 10, last.y + 12);
  assert.equal(surface.dataset.selectedId, "a");
  surface.clientHeight = 480;
  emit(element("editor-properties-trigger"), "click");
  const properties = rect("editor-properties-trigger-popover");
  dragThumbToEnd("ui-properties-scrollbar", properties);
  const blur = rect("editor-shadow-blur");
  assert.ok(
    blur.y >= properties.y &&
      blur.y + blur.height <= properties.y + properties.height,
  );
  const xField = element("editor-property-x");
  xField.focus();
  assert.equal(xField.dataset.editing, "true");
  assert.equal(rect("editor-property-x").y, properties.y + 38);
  wheel(panel.x - 4, panel.y + 8);
  assert.notDeepEqual(editor.camera, camera);
});

test("phone inspector popovers clear the selection and history tools as the right column grows", (t) => {
  const { editor, element, surface, pointer } = setup(
    t,
    orderingShapes("abc"),
    false,
    undefined,
    { viewportWidth: 390 },
  );
  const rect = (id) =>
    editor.overlay.layers
      .flatMap((layer) => layer.rectangles)
      .find((item) => item.id === id);
  const rightColumn = () => rect("ui-toolbar-secondary");
  const tap = (button) => {
    const x = button.x + button.width / 2,
      y = button.y + button.height / 2;
    emit(window, "pointerdown", { clientX: x, clientY: y });
    pointer("pointerdown", x, y);
    pointer("pointerup", x, y);
  };
  emit(element("editor-layers-trigger"), "click");
  const initial = rightColumn();
  assert.equal(
    element("editor-toolbar").attributes.get("aria-orientation"),
    "horizontal",
  );
  assert.equal(
    element("editor-selection-toolbar").attributes.get("aria-orientation"),
    "vertical",
  );
  function checkClearance(name) {
    const column = rightColumn(),
      popup = rect(`editor-${name}-trigger-popover`);
    assert.equal(popup.width, 276);
    assert.ok(popup.x + popup.width + 8 <= column.x);
    const modes = rect("ui-toolbar");
    assert.ok(popup.y + popup.height + 8 <= modes.y);
    assert.equal(column.y + column.height, initial.y + initial.height);
  }
  checkClearance("layers");
  tap(rect("ui-layer-b"));
  assert.equal(surface.dataset.selectedId, "b");
  assert.ok(rightColumn().y < initial.y);
  emit(element("editor-properties-trigger"), "click");
  checkClearance("properties");
  assertIconOnlySelectionToolbar(editor, element("editor-duplicate"));
  const duplicate = rect("ui-toolbar-duplicate"),
    remove = rect("ui-toolbar-delete");
  assert.equal(duplicate.height, 32);
  assert.equal(duplicate.x, remove.x);
  assert.ok(duplicate.y + duplicate.height < remove.y);
  const duplicateHit = nativeBounds(element("editor-duplicate"));
  assert.equal(duplicateHit.x, rightColumn().x);
  assert.equal(duplicateHit.width, rightColumn().width);
  assert.equal(
    duplicateHit.y + duplicateHit.height,
    (duplicate.y + duplicate.height + remove.y) / 2,
  );
  tap(duplicate);
  assert.equal(
    editor.scene.children.length,
    3,
    "the canvas pointer path does not activate the native button",
  );
  emit(element("editor-duplicate"), "click");
  assert.equal(editor.scene.children.length, 4);
  assert.equal(rect("editor-properties-trigger-popover"), undefined);
  emit(element("editor-properties-trigger"), "click");
  checkClearance("properties");
  const undo = rect("ui-toolbar-undo");
  emit(window, "pointerdown", {
    clientX: undo.x + undo.width / 2,
    clientY: undo.y + undo.height / 2,
  });
  emit(element("editor-undo"), "click");
  assert.equal(editor.scene.children.length, 3);
  assert.ok(rect("ui-toolbar-redo"));
  assert.equal(rect("editor-properties-trigger-popover"), undefined);
  emit(element("editor-properties-trigger"), "click");
  checkClearance("properties");
});

test("clearing the selection exposes canvas properties and a clickable background swatch", (t) => {
  const { editor, element, select, key, pointer, overlayRect, surface } =
    dragFixture(t, "ab");
  const panel = element("editor-properties"),
    width = element("editor-property-width");
  const background = element("editor-background-paint");
  assert.equal(panel.hidden, false);
  assert.equal(width.hidden, true);
  assert.equal(element("editor-fill-paint").hidden, true);
  assert.ok(background && !background.hidden && !background.disabled);
  const swatch = overlayRect(background.id);
  const x = swatch.x + swatch.width / 2,
    y = swatch.y + swatch.height / 2;
  pointer("pointerdown", x, y);
  pointer("pointerup", x, y);
  const picker = element("editor-color-picker");
  assert.equal(picker.hidden, false);
  emit(element("editor-color-picker-swatch-accent"), "click");
  assert.deepEqual(editor.scene.background, {
    type: "solid",
    color: themeColor("accent"),
  });
  key("keydown", "Escape");
  assert.equal(picker.hidden, true);
  assert.deepEqual(editor.scene.background, {
    type: "solid",
    color: { r: 0, g: 0, b: 0, a: 1 },
  });
  assert.equal(element("editor-undo").disabled, true);

  select("a");
  assert.equal(background.hidden, true);
  assert.equal(width.hidden, false);
  select("b", true);
  assert.equal(panel.hidden, true);
  assert.ok(overlayRect("ui-arrangement-panel"));
  key("keydown", "Escape");
  assert.equal(panel.hidden, false);
  assert.equal(background.hidden, false);
  assert.equal(width.hidden, true);

  emit(element("editor-rectangle-tool"), "click");
  pointer("pointerdown", x, y);
  pointer("pointerup", x, y);
  assert.equal(picker.hidden, false);
  emit(element("editor-color-picker-swatch-accent"), "click");
  emit(element("editor-color-picker-done"), "click");
  assert.deepEqual(editor.scene.background, {
    type: "solid",
    color: themeColor("accent"),
  });
  assert.equal(surface.dataset.tool, "rectangle");
  assert.equal(editor.scene.children.length, 2);
});

test("selecting an image fill previews its asset and keeps opacity and visibility undoable", (t) => {
  const fill = { type: "image", assetId: "art" };
  const { editor, element, key } = setup(t, [
    { ...orderingShapes("a")[0], fill },
  ]);
  emit(element("editor-layers").children[0], "click");
  assert.equal(element("editor-fill-paint").textContent, "Fill paint, image");
  assert.equal(element("editor-fill-paint").disabled, false);
  const swatch = editor.overlay.layers
    .flatMap((layer) => layer.rectangles)
    .find((rect) => rect.id === "editor-fill-paint-color");
  assert.deepEqual(swatch.fill, fill);
  const opacity = element("editor-fill-opacity");
  opacity.focus();
  opacity.value = "35";
  emit(opacity, "input");
  emit(opacity, "keydown", { key: "Enter" });
  assert.deepEqual(editor.scene.children[0].fill, { ...fill, opacity: 0.35 });
  changeCheckbox(element("editor-fill-toggle"), false);
  assert.equal(editor.scene.children[0].fillEnabled, false);
  assert.equal(opacity.disabled, true);
  key("keydown", "z", { metaKey: true });
  assert.equal(opacity.disabled, false);
  assert.equal(element("editor-fill-toggle").checked, true);
  key("keydown", "z", { metaKey: true });
  assert.deepEqual(editor.scene.children[0].fill, fill);
});

for (const type of ["rect", "frame"])
  test(`choose and replace an image on a ${type}, retaining opacity and placement through undo`, async (t) => {
    const original = { type: "solid", color: { r: 1, g: 0, b: 0, a: 0.4 } };
    const shared = {
      type: "image",
      assetId: "cover",
      opacity: 0.65,
      fit: "contain",
      position: { x: 1, y: 0 },
    };
    const nodes = orderingShapes("abc").map((node) => ({
      ...node,
      type,
      ...(type === "frame" ? { children: [] } : {}),
      fill: node.id === "a" ? original : shared,
    }));
    const imports = [];
    const { editor, element, key } = setup(t, nodes, false, undefined, {
      async importImage(file) {
        imports.push(file.name);
        return `import-${imports.length}`;
      },
    });
    const select = (id) =>
      emit(
        element("editor-layers").children.find(
          (row) => row.dataset.layerId === id,
        ),
        "click",
      );
    const click = (id) => emit(element(id), "click");
    const fill = (id) => findNode(editor.scene, id).fill;
    async function choose(id, filename) {
      click(id);
      const input = element("editor-fill-image-file");
      assert.equal(input.type, "file");
      assert.equal(input.accept, "image/*");
      emit(window, "blur"); // The native file chooser can temporarily take window focus.
      assert.equal(element("editor-color-picker").hidden, false);
      input.files = [new File(["image"], filename, { type: "image/png" })];
      emit(input, "change");
      await new Promise((resolve) => setImmediate(resolve));
    }

    select("a");
    click("editor-fill-paint");
    await choose("editor-paint-picker-image", "first.png");
    assert.deepEqual(fill("a"), {
      type: "image",
      assetId: "import-1",
      opacity: 0.4,
    });
    key("keydown", "z", { metaKey: true });
    assert.deepEqual(fill("a"), original);
    assert.equal(element("editor-undo").disabled, true);
    key("keydown", "z", { metaKey: true, shiftKey: true });
    assert.equal(fill("a").assetId, "import-1");

    select("b");
    click("editor-fill-paint");
    const preview = editor.overlay.layers
      .flatMap((layer) => layer.rectangles)
      .find((rect) => rect.id === "ui-paint-picker-image-preview");
    assert.equal(preview.fill.assetId, shared.assetId);
    await choose("editor-paint-picker-replace", "second.png");
    assert.deepEqual(imports, ["first.png", "second.png"]);
    assert.deepEqual(fill("b"), { ...shared, assetId: "import-2" });
    assert.deepEqual(fill("c"), shared);
    key("keydown", "z", { metaKey: true });
    assert.deepEqual(fill("b"), shared);
    key("keydown", "z", { metaKey: true, shiftKey: true });
    assert.equal(fill("b").assetId, "import-2");
    assert.deepEqual(fill("c"), shared);
  });

test("image placement follows rectangle and frame bounds, previews independently, and commits as one undo step", (t) => {
  const original = { type: "image", assetId: "cover", opacity: 0.8 };
  const [a, b] = orderingShapes("ab");
  const nodes = [
    { ...a, fill: original, width: 264, height: 88 },
    {
      ...b,
      type: "frame",
      children: [],
      fill: original,
      width: 88,
      height: 264,
    },
  ];
  const { editor, element, key } = setup(t, nodes);
  const click = (id) => emit(element(id), "click");
  const choose = (choice) => click(`editor-paint-picker-${choice}`);
  const pressed = (choice) =>
    element(`editor-paint-picker-${choice}`).attributes.get("aria-pressed") ===
    "true";
  const select = (id) =>
    emit(
      element("editor-layers").children.find(
        (row) => row.dataset.layerId === id,
      ),
      "click",
    );
  const fill = (id) => findNode(editor.scene, id).fill;
  const preview = () =>
    editor.overlay.layers
      .flatMap((layer) => layer.rectangles)
      .find((r) => r.id === "ui-paint-picker-image-preview");
  select("a");
  click("editor-fill-paint");
  assert.ok(
    pressed("cover") && pressed("position-center"),
    "legacy image is centered and fills its rectangle",
  );
  assert.ok(Math.abs(preview().width / preview().height - 3) < 1e-6);
  choose("contain");
  choose("position-bottom-left");
  const placed = { ...original, fit: "contain", position: { x: 0, y: 1 } };
  assert.deepEqual(fill("a"), placed);
  assert.deepEqual(preview().fill, placed);
  assert.deepEqual(fill("b"), original);
  assert.ok(pressed("contain") && pressed("position-bottom-left"));
  click("editor-color-picker-done");
  key("keydown", "z", { metaKey: true });
  assert.deepEqual(fill("a"), original);
  assert.ok(
    element("editor-undo").disabled,
    "mode and alignment were recorded together",
  );
  key("keydown", "z", { metaKey: true, shiftKey: true });
  assert.deepEqual(fill("a"), placed);

  select("b");
  click("editor-fill-paint");
  assert.ok(Math.abs(preview().width / preview().height - 1 / 3) < 1e-6);
  choose("contain");
  choose("position-top-right");
  choose("cover");
  assert.deepEqual(
    fill("b").position,
    { x: 1, y: 0 },
    "alignment is retained when switching sizing",
  );
  assert.ok(pressed("cover") && pressed("position-top-right"));
  key("keydown", "Escape");
  assert.deepEqual(fill("b"), original);
  assert.deepEqual(fill("a"), placed);
});

test("returning to explicit centered Fill leaves the image and undo history intact", (t) => {
  const fill = {
    type: "image",
    assetId: "cover",
    fit: "cover",
    position: { x: 0.5, y: 0.5 },
  };
  const { editor, element } = setup(t, [{ ...orderingShapes("a")[0], fill }]);
  emit(element("editor-layers").children[0], "click");
  emit(element("editor-fill-paint"), "click");
  for (const choice of [
    "contain",
    "position-top",
    "cover",
    "position-center",
  ]) {
    emit(element(`editor-paint-picker-${choice}`), "click");
  }
  emit(element("editor-color-picker-done"), "click");
  assert.deepEqual(findNode(editor.scene, "a").fill, fill);
  assert.equal(element("editor-undo").disabled, true);
});

test("cancelled, unreadable, and stale image selections leave the scene and history intact", async (t) => {
  const shared = { type: "image", assetId: "cover" };
  const nodes = orderingShapes("ab").map((node) => ({ ...node, fill: shared }));
  let pending;
  const removed = [];
  const { editor, element } = setup(t, nodes, false, undefined, {
    removeImage(id) {
      removed.push(id);
    },
    importImage(file, signal) {
      assert.equal(pending, undefined);
      return new Promise((resolve, reject) => {
        pending = { signal, resolve, reject };
      });
    },
  });
  const click = (id) => emit(element(id), "click");
  const select = (id) =>
    emit(
      element("editor-layers").children.find(
        (row) => row.dataset.layerId === id,
      ),
      "click",
    );
  function openFile() {
    click("editor-paint-picker-replace");
    return element("editor-fill-image-file");
  }
  function upload() {
    const input = openFile();
    input.files = [new File(["image"], "cover.png", { type: "image/png" })];
    emit(input, "change");
  }
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  select("a");
  click("editor-fill-paint");
  emit(openFile(), "cancel");
  assert.equal(pending, undefined);
  assert.equal(element("editor-undo").disabled, true);
  upload();
  pending.reject(new Error("Unreadable image"));
  await settle();
  pending = undefined;
  assert.ok(element("editor-color-picker-image-error").textContent.trim());
  assert.deepEqual(findNode(editor.scene, "a").fill, shared);
  assert.equal(element("editor-undo").disabled, true);

  upload();
  select("b");
  assert.equal(pending.signal.aborted, true);
  pending.resolve("late-result");
  await settle();
  assert.deepEqual(removed, ["late-result"]);
  for (const node of editor.scene.children) assert.deepEqual(node.fill, shared);
  assert.equal(element("editor-undo").disabled, true);
});

test("the shared board picker shows upload progress and preserves the previous fill on quota failure", async (t) => {
  const initialFill = { type: "image", assetId: "d".repeat(64) };
  const [rect] = orderingShapes("a");
  let rejectUpload;
  const commits = [];
  const { editor, element } = setup(
    t,
    [{ ...rect, fill: initialFill }],
    false,
    undefined,
    {
      board: { commit: (operations) => commits.push(operations) },
      importImage: () =>
        new Promise((_, reject) => {
          rejectUpload = reject;
        }),
    },
  );
  emit(element("editor-layers").children[0], "click");
  emit(element("editor-fill-paint"), "click");
  emit(element("editor-paint-picker-replace"), "click");
  const input = element("editor-fill-image-file");
  assert.equal(input.accept, "image/png,image/jpeg,image/webp");
  input.files = [new File(["image"], "cover.png", { type: "image/png" })];
  emit(input, "change");
  const message = element("editor-color-picker-image-error");
  assert.equal(message.textContent, "Loading image…");
  const error = "64 MiB artboard image limit reached.";
  rejectUpload(new BoardImageImportError(error));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(message.textContent, error);
  assert.deepEqual(editor.scene.children[0].fill, initialFill);
  assert.deepEqual(commits, []);
  assert.equal(element("editor-undo").disabled, true);
});

test("an empty document previews gradient-stop and solid background edits as one undo step", (t) => {
  const gradient = {
    type: "linear-gradient",
    start: { x: 40, y: -15 },
    end: { x: 650, y: 380 },
    colors: [
      { r: 0.2, g: 0.4, b: 0.6, a: 1 },
      { r: 0.8, g: 0.1, b: 0.3, a: 0.7 },
    ],
  };
  const { editor, element, key } = setup(t, [], false, undefined, {
    background: gradient,
  });
  const click = (id) => emit(element(id), "click");
  click("editor-background-paint");
  assert.deepEqual(editor.scene.background, gradient);
  click("editor-paint-picker-end");
  click("editor-color-picker-swatch-accent");
  assert.deepEqual(editor.scene.background, {
    ...gradient,
    colors: [gradient.colors[0], themeColor("accent")],
  });
  click("editor-paint-picker-solid");
  click("editor-color-picker-swatch-text");
  click("editor-color-picker-done");
  const solid = { type: "solid", color: themeColor("text") };
  assert.deepEqual(editor.scene.background, solid);
  assert.deepEqual(editor.scene.children, []);
  key("keydown", "z", { metaKey: true });
  assert.deepEqual(editor.scene.background, gradient);
  assert.equal(element("editor-undo").disabled, true);
  key("keydown", "z", { metaKey: true, shiftKey: true });
  assert.deepEqual(editor.scene.background, solid);
});

test("Layers animates independently of the detail heading, native hit area, and Arrange", (t) => {
  let now = 0;
  const motion = createMotion(
    () => {},
    () => now,
  );
  const { select, element, overlayRect } = dragFixture(
    t,
    "abcdef",
    false,
    motion,
  );
  select("a");
  const layers = element("editor-layers-trigger"),
    properties = element("editor-properties-trigger");
  const panel = () => overlayRect("ui-layers-panel");
  const open = panel().height,
    closed = parseFloat(layers.style.height) + 4;
  const top = overlayRect("ui-properties-panel").y;
  emit(layers, "click");
  assert.equal(panel().height, open);
  motion.sample((now = 30));
  const mid = panel().height;
  assert.ok(mid > closed && mid < open);
  const next = overlayRect("ui-properties-panel").y;
  assert.equal(next, top);
  assert.equal(properties.style.top, `${top + 2}px`);
  assert.ok(overlayRect("ui-layer-f"));
  assert.equal(
    overlayRect("ui-layer-a"),
    undefined,
    "fully concealed rows leave the paint list",
  );
  emit(layers, "click");
  assert.equal(panel().height, mid);
  motion.sample((now += 140));
  assert.equal(overlayRect("ui-properties-panel").y, top);
  select("b", true);
  emit(layers, "click");
  motion.sample((now += 30));
  assert.equal(overlayRect("ui-arrangement-panel").y, top);
});

test("Properties clips full-size fields through collapse and gates pointer hits during the reveal", (t) => {
  let now = 0;
  const motion = createMotion(
    () => {},
    () => now,
  );
  const { editor, pointer, select, element, overlayRect } = dragFixture(
    t,
    "a",
    false,
    motion,
  );
  select("a");
  const trigger = element("editor-properties-trigger"),
    input = element("editor-property-x");
  const row = overlayRect(input.id);
  const openHeight = overlayRect("ui-properties-panel").height;
  emit(trigger, "click");
  assert.equal(overlayRect("ui-properties-panel").height, openHeight);
  motion.sample((now = 95));
  const body = editor.overlay.layers.find((layer) =>
    layer.rectangles.some((rect) => rect.id === input.id),
  );
  assert.ok(
    body &&
      body.clip.y + body.clip.height > row.y &&
      body.clip.y + body.clip.height < row.y + row.height,
  );
  assert.equal(body.rectangles[0].width, row.width);
  assert.equal(body.rectangles[0].height, row.height);
  const clickField = (y) => {
    pointer("pointerdown", row.x + row.width - 8, y);
    pointer("pointerup", row.x + row.width - 8, y);
  };
  clickField(row.y + 1);
  assert.equal(
    input.dataset.editing,
    undefined,
    "a closing region stops taking new edits",
  );
  motion.sample((now = 140));
  assert.equal(overlayRect(input.id), undefined);
  emit(trigger, "click");
  assert.equal(overlayRect(input.id), undefined);
  motion.sample((now += 2));
  const opening = overlayRect("ui-properties-panel");
  const bottomInset = opening.y + opening.height - 1;
  assert.ok(bottomInset > row.y && bottomInset < row.y + row.height);
  clickField(bottomInset);
  assert.equal(
    input.dataset.editing,
    undefined,
    "the panel bottom inset blocks a partially revealed field",
  );
  clickField(row.y + row.height - 1);
  assert.equal(
    input.dataset.editing,
    undefined,
    "a newly opened field still below the reveal takes no hit",
  );
  select("a");
  motion.sample((now += 140));
  assert.equal(overlayRect("ui-properties-panel").height, openHeight);
  clickField(row.y + row.height - 1);
  assert.equal(input.dataset.editing, "true");
});

test("each floating accordion has one rounded surface and its selection mask follows the animated bounds", (t) => {
  let now = 0;
  const motion = createMotion(
    () => {},
    () => now,
  );
  const { editor, element, select, overlayRect } = dragFixture(
    t,
    "abc",
    false,
    motion,
  );
  select("a");
  const painted = () =>
    editor.overlay.layers.flatMap((layer) => layer.rectangles);
  const checkSurfaces = () => {
    const occluders = chromeOccluders(editor);
    for (const [surfaceId, triggerId] of [
      ["ui-layers-panel", "editor-layers-trigger"],
      ["ui-properties-panel", "editor-properties-trigger"],
    ]) {
      const panels = painted().filter((rect) => rect.id === surfaceId);
      assert.equal(panels.length, 1);
      const panel = panels[0];
      assert.ok(panel.fill && panel.cornerRadius > 0);
      assert.equal(panel.shadow, "panel");
      const header = painted().find(
        (rect) => rect.id === `${triggerId}-header`,
      );
      assert.ok(header);
      assert.equal(header.x, panel.x + 2);
      assert.equal(header.y, panel.y + 2);
      assert.equal(header.width, panel.width - 4);
      assert.equal(header.height, parseFloat(element(triggerId).style.height));
      assert.equal(
        header.shadow,
        undefined,
        "only the shared panel casts a shadow",
      );
      assert.deepEqual(
        occluders.filter((rect) => rect.id === surfaceId),
        panels,
      );
    }
    const layers = overlayRect("ui-layers-panel"),
      properties = overlayRect("ui-properties-panel");
    const gap = {
      x: (layers.x + layers.width + properties.x) / 2,
      y: layers.y + 20,
    };
    assert.equal(
      occluders.some(
        ({ x, y, width, height }) =>
          gap.x >= x && gap.x < x + width && gap.y >= y && gap.y < y + height,
      ),
      false,
      "the space between panels does not mask canvas selection",
    );
  };
  checkSurfaces();
  const open = overlayRect("ui-layers-panel").height;
  const trigger = element("editor-layers-trigger");
  emit(trigger, "click");
  motion.sample((now = 40));
  assert.ok(overlayRect("ui-layers-panel").height < open);
  assert.ok(
    overlayRect("ui-layers-panel").height >
      parseFloat(trigger.style.height) + 4,
  );
  checkSurfaces();
  motion.sample((now = 140));
  assert.equal(
    overlayRect("ui-layers-panel").height,
    parseFloat(trigger.style.height) + 4,
  );
  const properties = element("editor-properties-trigger");
  emit(properties, "click");
  motion.sample((now += 140));
  assert.equal(
    overlayRect("ui-properties-panel").height,
    parseFloat(properties.style.height) + 4,
  );
  checkSurfaces();
});

test("Arrange collapses to its floating trigger and releases the former body to the canvas", (t) => {
  const { editor, surface, element, select, overlayRect, wheel } = dragFixture(
    t,
    "ab",
  );
  select("a");
  select("b", true);
  const trigger = element("editor-arrangement-trigger");
  const open = overlayRect("ui-arrangement-panel");
  assert.equal(trigger.attributes.get("aria-expanded"), "true");
  assert.ok(overlayRect("ui-align-left"));
  const body = [open.x + 20, open.y + open.height - 2];
  wheel(...body);
  assert.deepEqual(editor.camera, { x: 0, y: 0, zoom: 1 });
  emit(trigger, "click");
  assert.equal(trigger.attributes.get("aria-expanded"), "false");
  assert.equal(
    overlayRect("ui-arrangement-panel").height,
    parseFloat(trigger.style.height) + 4,
  );
  assert.equal(overlayRect("ui-align-left"), undefined);
  assert.equal(overlayRect(trigger.id), undefined);
  assert.equal(surface.dataset.selectedCount, "2");
  wheel(...body);
  const after = { ...editor.camera };
  assert.notDeepEqual(after, { x: 0, y: 0, zoom: 1 });
  wheel(open.x + 20, open.y + 16);
  assert.deepEqual(
    editor.camera,
    after,
    "the collapsed trigger still consumes camera gestures",
  );
  emit(trigger, "click");
  assert.equal(overlayRect("ui-arrangement-panel").height, open.height);
  assert.ok(overlayRect("ui-align-left"));
  wheel(...body);
  assert.deepEqual(editor.camera, after);
});

test("Shift-click extends, contracts and reverses a range from the same layer anchor without history", (t) => {
  const { editor, pointer, point, surface, element, key } = dragFixture(
    t,
    "abcdef",
  );
  const selected = () => JSON.parse(surface.dataset.selectedIds).join("");
  const click = (id, extra = {}) => {
    pointer("pointerdown", ...point(id), extra);
    pointer("pointerup", ...point(id), extra);
  };
  const before = structuredClone(editor.scene);
  click("b");
  click("e", { shiftKey: true });
  assert.equal(selected(), "bcde");
  click("c", { shiftKey: true });
  assert.equal(
    selected(),
    "bc",
    "a repeated range replaces its previous extent",
  );
  click("a", { shiftKey: true });
  assert.equal(
    selected(),
    "ab",
    "the original anchor is retained when crossing it",
  );
  click("d");
  assert.equal(selected(), "d");
  assert.deepEqual(editor.scene, before);
  assert.equal(element("editor-undo").disabled, true);
  emit(element("editor-bring-forward"), "click");
  key("keydown", "z", { metaKey: true });
  assert.equal(element("editor-redo").disabled, false);
  click("f");
  click("b", { shiftKey: true });
  assert.equal(selected(), "bcdef");
  assert.deepEqual(editor.scene, before);
  assert.equal(element("editor-undo").disabled, true);
  assert.equal(
    element("editor-redo").disabled,
    false,
    "selection gestures preserve document redo",
  );
});

test("arrangement hover and press fills settle on schedule and release when the editor hides", (t) => {
  let now = 0,
    requests = 0;
  const motion = createMotion(
    () => requests++,
    () => now,
  );
  const { editor, pointer, select, overlayRect } = dragFixture(
    t,
    "abc",
    false,
    motion,
  );
  select("a");
  select("b", true);
  const rect = () => overlayRect("ui-align-left");
  const { x, y, width, height } = rect();
  const at = [x + width / 2, y + height / 2];
  assert.deepEqual(rect().fill.color, themeColor("surface"));
  pointer("pointermove", ...at, { buttons: 0 });
  rect();
  motion.sample((now = 40));
  const hover = rect().fill.color;
  assert.notDeepEqual(hover, themeColor("hover"));
  assert.notDeepEqual(hover, themeColor("surface"));
  pointer("pointerdown", ...at);
  assert.deepEqual(rect().fill.color, hover);
  motion.sample((now += 60));
  assert.deepEqual(rect().fill.color, themeColor("pressed"));
  pointer("pointerup", ...at);
  rect();
  editor.setActive(false);
  const afterHide = requests;
  motion.sample((now += 20));
  assert.equal(requests, afterHide);
});

test("semantic layer activation uses command/control toggles and additive modified ranges", (t) => {
  const { surface, element } = dragFixture(t, "abcdef");
  const click = (id, modifiers = {}) =>
    emit(
      element("editor-layers").children.find(
        (row) => row.dataset.layerId === id,
      ),
      "click",
      modifiers,
    );
  const selected = () => JSON.parse(surface.dataset.selectedIds).join("");
  click("a");
  click("e", { metaKey: true });
  assert.equal(selected(), "ae");
  click("c", { metaKey: true, shiftKey: true });
  assert.equal(
    selected(),
    "acde",
    "modified Shift retains selection outside the anchored range",
  );
  click("d", { ctrlKey: true });
  assert.equal(selected(), "ace", "Control-click toggles only the clicked row");
  click("b", { shiftKey: true });
  assert.equal(
    selected(),
    "bcd",
    "the last toggle supplies the new range anchor",
  );
  click("c", { metaKey: true });
  assert.equal(selected(), "bd");
  click("e", { ctrlKey: true, shiftKey: true });
  assert.equal(selected(), "bcde");
  assert.equal(element("editor-undo").disabled, true);
});

test("range anchors follow canvas selection and recover after deselection or anchor deletion", (t) => {
  const children = orderingShapes("abcdef").map((node, index) => ({
    ...node,
    x: 100 + index * 90,
    y: 300,
    width: 60,
    height: 60,
  }));
  const { pointer, element, surface, key } = setup(t, children);
  const click = (id, modifiers = {}) =>
    emit(
      element("editor-layers").children.find(
        (row) => row.dataset.layerId === id,
      ),
      "click",
      modifiers,
    );
  const selected = () => JSON.parse(surface.dataset.selectedIds).join("");
  click("a");
  pointer("pointerdown", 400, 330);
  pointer("pointerup", 400, 330);
  assert.equal(selected(), "d");
  click("b", { shiftKey: true });
  assert.equal(selected(), "bcd");
  key("keydown", "Escape");
  click("f", { shiftKey: true });
  assert.equal(
    selected(),
    "f",
    "an externally cleared selection leaves no stale range anchor",
  );
  key("keydown", "Delete");
  click("b", { shiftKey: true });
  assert.equal(
    selected(),
    "b",
    "a deleted anchor falls back to the clicked layer",
  );
});

test("a range anchor follows its layer ID through reordering", (t) => {
  const { element, surface, editor } = dragFixture(t, "abcdef");
  const click = (id, modifiers = {}) =>
    emit(
      element("editor-layers").children.find(
        (row) => row.dataset.layerId === id,
      ),
      "click",
      modifiers,
    );
  click("c");
  click("e", { shiftKey: true });
  emit(element("editor-bring-to-front"), "click");
  assert.equal(editor.scene.children.map((node) => node.id).join(""), "abfcde");
  click("a", { shiftKey: true });
  assert.equal(
    JSON.parse(surface.dataset.selectedIds).join(""),
    "abfc",
    "the new visible range begins at c, not its former row index",
  );
});

test("ranges include offscreen rows and reveal the clicked endpoint", (t) => {
  const { editor, element, surface } = dragFixture(
    t,
    "abcdefghijklmnopqrstuvwxyz",
  );
  const click = (id, modifiers = {}) =>
    emit(
      element("editor-layers").children.find(
        (row) => row.dataset.layerId === id,
      ),
      "click",
      modifiers,
    );
  click("z");
  click("b", { shiftKey: true });
  assert.equal(
    JSON.parse(surface.dataset.selectedIds).join(""),
    "bcdefghijklmnopqrstuvwxyz",
  );
  const layer = editor.overlay.layers.find((layer) =>
    layer.rectangles.some((rect) => rect.id === "ui-layer-b"),
  );
  const endpoint = layer?.rectangles.find((rect) => rect.id === "ui-layer-b");
  assert.ok(endpoint, "the clicked endpoint is rendered after range selection");
  assert.ok(
    endpoint.y >= layer.clip.y &&
      endpoint.y + endpoint.height <= layer.clip.y + layer.clip.height,
  );
  assert.equal(element("editor-undo").disabled, true);
});

test("a canceled modifier drag preserves the range anchor and selected ranges still drag together", (t) => {
  const { editor, element, surface, pointer, point, current, key, order } =
    dragFixture(t, "abcdef");
  const click = (id, modifiers = {}) =>
    emit(
      element("editor-layers").children.find(
        (row) => row.dataset.layerId === id,
      ),
      "click",
      modifiers,
    );
  const selected = () => JSON.parse(surface.dataset.selectedIds).join("");
  click("d");
  click("b", { shiftKey: true });
  const target = [
    point("f")[0],
    current().scroll.viewport.y + current().scroll.viewport.height - 1,
  ];
  pointer("pointerdown", ...point("f"), { metaKey: true });
  pointer("pointermove", ...target, { metaKey: true });
  assert.equal(selected(), "bcd");
  key("keydown", "Escape");
  pointer("pointerup", ...target, { metaKey: true });
  assert.equal(order(), "abcdef");
  click("e", { shiftKey: true });
  assert.equal(
    selected(),
    "de",
    "canceled dragging cannot replace the last click anchor",
  );
  const front = [point("e")[0], current().scroll.viewport.y + 1];
  pointer("pointerdown", ...point("e"), { shiftKey: true });
  pointer("pointermove", ...front, { shiftKey: true });
  assert.equal(order(), "abcdef");
  assert.equal(selected(), "de");
  pointer("pointerup", ...front, { shiftKey: true });
  assert.equal(order(), "abcfde");
  assert.equal(selected(), "de");
  key("keydown", "z", { metaKey: true });
  assert.equal(editor.scene.children.map((node) => node.id).join(""), "abcdef");
  assert.equal(element("editor-undo").disabled, true);
});

function treeFixture(
  t,
  children = [
    orderingShapes("x")[0],
    {
      type: "frame",
      id: "frame",
      x: 0,
      y: 0,
      width: 240,
      height: 180,
      transform: { a: 1, b: 0, c: 0, d: 1, tx: 200, ty: 100 },
      children: orderingShapes("abc"),
    },
    orderingShapes("z")[0],
  ],
  options = {},
) {
  const fixture = setup(t, children, false, undefined, options);
  const { editor, element, surface } = fixture;
  const row = (id) =>
    element("editor-layers").children.find((row) => row.dataset.layerId === id);
  const ids = () =>
    element("editor-layers").children.map((row) => row.dataset.layerId);
  const bounds = (id) =>
    layerRowBounds(
      layoutLayers(surface.clientWidth, surface.clientHeight, ids().length, 0),
      ids().indexOf(id),
    );
  const point = (id) => {
    const rect = bounds(id);
    return [rect.x + 80, rect.y + rect.height / 2];
  };
  const select = (id, modifiers = {}) => emit(row(id), "click", modifiers);
  const overlayRect = (id) =>
    editor.overlay.layers
      .flatMap((layer) => layer.rectangles)
      .find((rect) => rect.id === id);
  return { ...fixture, row, ids, bounds, point, select, overlayRect };
}

const worldGeometry = (scene) =>
  new Map(
    resolveScene(scene).map(({ node, world }) => [
      node.id,
      getRectCorners(world),
    ]),
  );
function assertWorldGeometry(scene, expected) {
  const actual = worldGeometry(scene);
  for (const [id, corners] of expected) {
    assert.ok(actual.has(id), `${id} remains in the scene`);
    for (const corner of ["nw", "ne", "se", "sw"]) {
      for (const axis of ["x", "y"])
        assert.ok(
          Math.abs(actual.get(id)[corner][axis] - corners[corner][axis]) < 1e-8,
          `${id} keeps its ${corner} ${axis} document coordinate`,
        );
    }
  }
}

const reparentFrame = (
  id,
  children,
  transform = { a: 1, b: 0, c: 0, d: 1, tx: 200, ty: 100 },
) => ({
  type: "frame",
  id,
  x: 0,
  y: 0,
  width: 240,
  height: 180,
  transform,
  children,
});

test("opening frame collapse is seeded once and selecting a hidden child still reveals its ancestors", (t) => {
  const initialCollapsedFrameIds = ["frame"];
  const { editor, element, row, ids, surface } = treeFixture(t, undefined, {
    initialCollapsedFrameIds,
  });
  assert.deepEqual(ids(), ["z", "frame", "x"]);
  assert.equal(row("frame").attributes.get("aria-expanded"), "false");
  initialCollapsedFrameIds.length = 0;
  void editor.overlay;
  assert.deepEqual(
    ids(),
    ["z", "frame", "x"],
    "later option mutations do not replace UI state",
  );

  row("frame").focus();
  emit(row("frame"), "keydown", { key: "ArrowRight" });
  assert.deepEqual(ids(), ["z", "frame", "c", "b", "a", "x"]);
  emit(element("editor-reset"), "click");
  editor.setActive(false);
  editor.setActive(true);
  void editor.overlay;
  assert.equal(
    row("frame").attributes.get("aria-expanded"),
    "true",
    "reset and screen changes do not reapply opening collapse",
  );

  row("frame").focus();
  emit(row("frame"), "keydown", { key: "ArrowLeft" });
  assert.equal(row("c"), undefined);
  emit(surface, "dblclick", { clientX: 350, clientY: 250, button: 0 });
  assert.equal(surface.dataset.selectedId, "c");
  assert.equal(row("frame").attributes.get("aria-expanded"), "true");
  assert.equal(row("c").attributes.get("aria-selected"), "true");
  assert.equal(
    element("editor-undo").disabled,
    true,
    "opening and revealing groups do not alter the document",
  );
});

test("frames expose an expandable indented layer tree with keyboard disclosure and visible-row ranges", (t) => {
  const { editor, element, row, ids, select, surface } = treeFixture(t);
  assert.deepEqual(ids(), ["z", "frame", "c", "b", "a", "x"]);
  assert.equal(element("editor-layers").attributes.get("role"), "tree");
  assert.equal(row("frame").attributes.get("aria-expanded"), "true");
  assert.equal(row("a").attributes.get("aria-level"), "2");
  const layer = editor.overlay.layers.find((layer) =>
    layer.labels.some((label) => label.text === "Frame"),
  );
  assert.ok(
    layer.labels.find((label) => label.text === "A").x >
      layer.labels.find((label) => label.text === "Frame").x,
  );
  row("frame").focus();
  emit(row("frame"), "keydown", { key: "ArrowRight" });
  assert.equal(document.activeElement, row("c"));
  emit(row("c"), "keydown", { key: "ArrowLeft" });
  assert.equal(document.activeElement, row("frame"));
  emit(row("frame"), "keydown", { key: "ArrowLeft" });
  assert.deepEqual(ids(), ["z", "frame", "x"]);
  assert.equal(row("frame").attributes.get("aria-expanded"), "false");
  select("z");
  select("x", { shiftKey: true });
  assert.deepEqual(JSON.parse(surface.dataset.selectedIds), [
    "x",
    "frame",
    "z",
  ]);
  assert.deepEqual(
    ids(),
    ["z", "frame", "x"],
    "range selection does not expand a collapsed selected frame",
  );
  emit(row("frame"), "keydown", { key: "ArrowRight" });
  select("a");
  select("c", { shiftKey: true });
  assert.deepEqual(JSON.parse(surface.dataset.selectedIds), ["a", "b", "c"]);
  select("b", { metaKey: true });
  assert.deepEqual(JSON.parse(surface.dataset.selectedIds), ["a", "c"]);
  assert.equal(
    element("editor-undo").disabled,
    true,
    "expansion and selection are outside document history",
  );
});

test("Layers shows a semantic type glyph for every row and keeps frame disclosure separate", (t) => {
  const metrics = snapshotMetrics();
  t.after(() => restoreMetrics(metrics));
  updateMetric("listItemRadius", 6);
  const fill = { type: "solid", color: { r: 1, g: 1, b: 1, a: 1 } };
  const children = [
    {
      type: "rect",
      id: "box-layer",
      name: "Box",
      x: 10,
      y: 10,
      width: 50,
      height: 30,
    },
    {
      type: "text",
      id: "copy-layer",
      name: "Copy",
      text: "Copy",
      fontSize: 20,
      fill,
      x: 10,
      y: 50,
      width: 100,
      height: 30,
    },
    {
      type: "icon",
      id: "symbol-layer",
      name: "Symbol",
      iconId: "reset",
      fill,
      x: 10,
      y: 90,
      width: 24,
      height: 24,
    },
  ];
  const { editor, row, bounds, pointer, surface, ids } = treeFixture(t, [
    reparentFrame("type-frame", children),
  ]);
  const rowLayer = () =>
    editor.overlay.layers.find((layer) =>
      layer.rectangles.some((rect) => rect.id === "ui-layer-type-frame"),
    );
  const rowIcons = (id) => {
    const rect = bounds(id);
    return rowLayer().icons.filter(
      (icon) =>
        icon.y >= rect.y && icon.y + icon.height <= rect.y + rect.height,
    );
  };
  const glyphs = new Map();
  for (const [id, typeIcon, description] of [
    ["type-frame", "frame", "Frame layer"],
    ["box-layer", "rectangle", "Rectangle layer"],
    ["copy-layer", "text", "Text layer"],
    ["symbol-layer", "icons", "Icon layer"],
  ]) {
    const rect = bounds(id);
    const drawing = rowLayer();
    const glyph = rowIcons(id).find(
      (icon) => icon.source === iconCatalog[typeIcon],
    );
    assert.ok(glyph, `${id} has its ${typeIcon} type glyph`);
    assert.equal(row(id).attributes.get("aria-description"), description);
    glyphs.set(id, glyph);
    const label = drawing.labels.find(
      (label) => label.y === rect.y + rect.height / 2,
    );
    assert.ok(
      label.x > glyph.x + glyph.width,
      `${id}'s label clears its glyph`,
    );
    assert.ok(
      glyph.x >= rect.x && glyph.x + glyph.width <= rect.x + rect.width,
    );
    const panel = editor.overlay.layers
      .flatMap((layer) => layer.rectangles)
      .find((item) => item.id === "ui-layers-panel");
    assert.equal(
      drawing.rectangles.find((item) => item.id === `ui-layer-${id}`)
        .cornerRadius,
      panel.cornerRadius - (rect.x - panel.x),
      "layer radii follow the panel inset",
    );
  }
  for (const id of ["box-layer", "copy-layer", "symbol-layer"]) {
    assert.ok(
      glyphs.get(id).x > glyphs.get("type-frame").x,
      "child glyphs follow tree indentation",
    );
  }
  assert.equal(
    rowIcons("symbol-layer").some((icon) => icon.source === iconCatalog.reset),
    false,
    "an icon layer uses its type glyph, not its document artwork",
  );
  const disclosure = rowIcons("type-frame").find(
    (icon) => icon.source === iconCatalog["chevron-down"],
  );
  assert.ok(disclosure);
  assert.ok(disclosure.x + disclosure.width <= glyphs.get("type-frame").x);
  assert.equal(disclosure.transform, undefined);
  pointer(
    "pointerdown",
    disclosure.x + disclosure.width / 2,
    disclosure.y + disclosure.height / 2,
  );
  pointer(
    "pointerup",
    disclosure.x + disclosure.width / 2,
    disclosure.y + disclosure.height / 2,
  );
  assert.deepEqual(ids(), ["type-frame"]);
  assert.equal(
    surface.dataset.selectedCount,
    "0",
    "the disclosure still toggles without selecting the frame",
  );
  assert.ok(
    rowIcons("type-frame").find((icon) => icon.source === iconCatalog.frame),
  );
  assert.ok(
    rowIcons("type-frame").find(
      (icon) => icon.source === iconCatalog["chevron-down"],
    ).transform,
  );
  emit(row("type-frame"), "keydown", { key: "ArrowRight" });
  assert.equal(ids().length, 4);
});

test("frame disclosure is separate from selection and child drops can reorder or move back to root", (t) => {
  const {
    editor,
    pointer,
    point,
    bounds,
    row,
    ids,
    surface,
    key,
    overlayRect,
  } = treeFixture(t);
  const frameBounds = bounds("frame");
  pointer("pointerdown", frameBounds.x + 10, frameBounds.y + 16);
  pointer("pointerup", frameBounds.x + 10, frameBounds.y + 16);
  assert.deepEqual(ids(), ["z", "frame", "x"]);
  assert.equal(
    surface.dataset.selectedCount,
    "0",
    "disclosure does not change selection",
  );
  emit(row("frame"), "keydown", { key: "ArrowRight" });
  const top = bounds("c");
  const target = [top.x + 80, top.y + 1];
  pointer("pointerdown", ...point("a"));
  pointer("pointermove", ...target);
  assert.ok(overlayRect("ui-layer-insertion"));
  pointer("pointerup", ...target);
  assert.deepEqual(
    editor.scene.children.map((node) => node.id),
    ["x", "frame", "z"],
  );
  assert.deepEqual(
    editor.scene.children[1].children.map((node) => node.id),
    ["b", "c", "a"],
  );
  assert.equal(surface.dataset.selectedId, "a");
  key("keydown", "z", { metaKey: true });
  assert.deepEqual(
    editor.scene.children[1].children.map((node) => node.id),
    ["a", "b", "c"],
  );
  const outside = bounds("z");
  const rootTarget = [outside.x + 80, outside.y + 1];
  const before = structuredClone(editor.scene);
  const geometry = worldGeometry(editor.scene);
  pointer("pointerdown", ...point("a"));
  pointer("pointermove", ...rootTarget);
  assert.ok(overlayRect("ui-layer-insertion"));
  assert.equal(surface.style.cursor, "grabbing");
  pointer("pointerup", ...rootTarget);
  assert.deepEqual(
    editor.scene.children.map((node) => node.id),
    ["x", "frame", "z", "a"],
  );
  assert.deepEqual(
    findNode(editor.scene, "frame").children.map((node) => node.id),
    ["b", "c"],
  );
  assertWorldGeometry(editor.scene, geometry);
  key("keydown", "z", { metaKey: true });
  assert.deepEqual(editor.scene, before);
});

test("dragging an expanded frame moves its complete subtree and framing is available from the toolbar", (t) => {
  const { editor, pointer, point, bounds, ids, select, element, key } =
    treeFixture(t);
  const top = bounds("z");
  pointer("pointerdown", ...point("frame"));
  pointer("pointermove", top.x + 80, top.y + 1);
  pointer("pointerup", top.x + 80, top.y + 1);
  assert.deepEqual(
    editor.scene.children.map((node) => node.id),
    ["x", "z", "frame"],
  );
  assert.deepEqual(ids(), ["frame", "c", "b", "a", "z", "x"]);
  assert.deepEqual(
    editor.scene.children[2].children.map((node) => node.id),
    ["a", "b", "c"],
  );
  key("keydown", "z", { metaKey: true });
  select("a");
  select("c", { shiftKey: true });
  assert.equal(element("editor-frame-selection").disabled, false);
  emit(element("editor-frame-selection"), "click");
  const nested = editor.scene.children[1].children[0];
  assert.equal(nested.type, "frame");
  assert.deepEqual(
    nested.children.map((node) => node.id),
    ["a", "b", "c"],
  );
  assert.equal(
    element("editor-layers")
      .children.find((row) => row.dataset.layerId === nested.id)
      .attributes.get("aria-expanded"),
    "true",
  );
  key("keydown", "z", { metaKey: true });
  assert.deepEqual(
    editor.scene.children[1].children.map((node) => node.id),
    ["a", "b", "c"],
  );
  select("a");
  select("z", { metaKey: true });
  assert.equal(
    element("editor-frame-selection").disabled,
    true,
    "mixed-parent selections cannot be framed",
  );
});

test("dragging an unselected layer previews insertion and commits one undoable reorder on release", (t) => {
  const {
    editor,
    pointer,
    point,
    select,
    current,
    order,
    overlayRect,
    surface,
    element,
    key,
    pendingFrames,
  } = dragFixture(t);
  select("d");
  const before = structuredClone(editor.scene);
  const references = new Map(
    editor.scene.children.map((node) => [node.id, node]),
  );
  const camera = { ...editor.camera };
  const target = [point("b")[0], current().scroll.viewport.y + 1];
  pointer("pointerdown", ...point("b"));
  pointer("pointermove", ...target);
  assert.deepEqual(
    editor.scene,
    before,
    "preview leaves the canvas order unchanged",
  );
  assert.equal(
    surface.dataset.selectedId,
    "d",
    "preview leaves the original selection unchanged",
  );
  assert.ok(overlayRect("ui-layer-insertion"));
  assert.ok(overlayRect("ui-layer-drag-preview"));
  assert.equal(surface.hasPointerCapture(1), true);
  assert.equal(element("editor-bring-forward").disabled, true);
  pointer("pointerup", ...target);
  assert.equal(order(), "acdeb");
  assert.deepEqual(
    element("editor-layers").children.map((row) => row.dataset.layerId),
    [..."bedca"],
  );
  assert.equal(surface.dataset.selectedId, "b");
  assert.equal(overlayRect("ui-layer-insertion"), undefined);
  assert.equal(overlayRect("ui-layer-drag-preview"), undefined);
  assert.equal(surface.hasPointerCapture(1), false);
  assert.equal(pendingFrames(), 0);
  assert.equal(
    element("editor-send-backward").disabled,
    false,
    "toolbar actions resume after the layer drop",
  );
  for (const node of editor.scene.children)
    assert.equal(node, references.get(node.id));
  assert.deepEqual(editor.camera, camera);
  key("keydown", "z", { metaKey: true });
  assert.deepEqual(editor.scene, before);
  assert.equal(surface.dataset.selectedId, "d");
  assert.equal(element("editor-undo").disabled, true);
  key("keydown", "z", { metaKey: true, shiftKey: true });
  assert.equal(order(), "acdeb");
  assert.equal(surface.dataset.selectedId, "b");
});

test("dragging a selected layer moves its whole selection in stable painter order", (t) => {
  const { pointer, point, select, current, order, surface, key, element } =
    dragFixture(t);
  select("d");
  select("b", true);
  const target = [point("d")[0], current().scroll.viewport.y + 1];
  pointer("pointerdown", ...point("d"));
  pointer("pointermove", ...target);
  pointer("pointerup", ...target);
  assert.equal(order(), "acebd");
  assert.deepEqual(JSON.parse(surface.dataset.selectedIds), ["b", "d"]);
  key("keydown", "z", { ctrlKey: true });
  assert.equal(order(), "abcde");
  assert.deepEqual(JSON.parse(surface.dataset.selectedIds), ["b", "d"]);
  assert.equal(element("editor-undo").disabled, true);
});

test("dropping within the original layer position does not create history or discard redo", (t) => {
  const { pointer, point, select, order, element, key, surface } =
    dragFixture(t);
  select("c");
  emit(element("editor-bring-forward"), "click");
  key("keydown", "z", { metaKey: true });
  assert.equal(element("editor-redo").disabled, false);
  const [x, y] = point("c");
  pointer("pointerdown", x, y);
  pointer("pointermove", x + 10, y);
  pointer("pointerup", x + 10, y);
  assert.equal(order(), "abcde");
  assert.equal(surface.dataset.selectedId, "c");
  assert.equal(element("editor-undo").disabled, true);
  assert.equal(element("editor-redo").disabled, false);
});

for (const interruption of [
  "Escape",
  "pointercancel",
  "lostpointercapture",
  "blur",
  "inactive",
]) {
  test(`a layer drag cancels cleanly after ${interruption} and ignores a later release`, (t) => {
    const {
      editor,
      pointer,
      point,
      select,
      current,
      order,
      overlayRect,
      surface,
      element,
      key,
      pendingFrames,
    } = dragFixture(t);
    select("d");
    const target = [point("b")[0], current().scroll.viewport.y + 1];
    pointer("pointerdown", ...point("b"));
    pointer("pointermove", ...target);
    assert.ok(overlayRect("ui-layer-drag-preview"));
    if (interruption === "Escape") key("keydown", "Escape");
    else if (interruption === "blur") emit(window, "blur");
    else if (interruption === "inactive") {
      editor.setActive(false);
      editor.setActive(true);
    } else pointer(interruption, ...target);
    assert.equal(order(), "abcde");
    assert.equal(surface.dataset.selectedId, "d");
    assert.equal(overlayRect("ui-layer-drag-preview"), undefined);
    assert.equal(surface.hasPointerCapture(1), false);
    assert.equal(pendingFrames(), 0);
    pointer("pointerup", ...target);
    assert.equal(order(), "abcde");
    assert.equal(surface.dataset.selectedId, "d");
    assert.equal(element("editor-undo").disabled, true);
    assert.equal(
      element("editor-bring-forward").disabled,
      false,
      "canceling the layer drag restores available toolbar actions",
    );
  });
}

test("drops over the fixed header, scrollbar, or canvas cancel without editing the document", (t) => {
  const {
    editor,
    pointer,
    point,
    select,
    current,
    surface,
    element,
    overlayRect,
  } = dragFixture(t, "abcdefghijklmnopqrstuvwxyz");
  select("z");
  const before = structuredClone(editor.scene);
  const layout = current();
  for (const target of [
    [layout.panel.x + 40, layout.panel.y + 16],
    [layout.scroll.track.x + 4, layout.scroll.track.y + 40],
    [400, 400],
  ]) {
    pointer("pointerdown", ...point("y"));
    pointer("pointermove", point("y")[0], point("y")[1] - 40);
    assert.ok(overlayRect("ui-layer-drag-preview"));
    pointer("pointermove", ...target);
    pointer("pointerup", ...target);
    assert.deepEqual(editor.scene, before);
    assert.equal(surface.dataset.selectedId, "z");
    assert.equal(element("editor-undo").disabled, true);
    assert.equal(surface.hasPointerCapture(1), false);
  }
});

test("an active layer drag owns commands and undo cancels the preview before document history", (t) => {
  const {
    pointer,
    point,
    select,
    current,
    order,
    key,
    element,
    surface,
    overlayRect,
  } = dragFixture(t);
  select("b");
  emit(element("editor-bring-to-front"), "click");
  key("keydown", "z", { ctrlKey: true });
  const target = [point("b")[0], current().scroll.viewport.y + 1];
  pointer("pointerdown", ...point("b"));
  pointer("pointermove", ...target);
  key("keydown", "Delete");
  key("keydown", "]", { metaKey: true });
  key("keydown", "d", { ctrlKey: true });
  assert.equal(order(), "abcde");
  assert.ok(overlayRect("ui-layer-drag-preview"));
  key("keydown", "z", { ctrlKey: true });
  assert.equal(overlayRect("ui-layer-drag-preview"), undefined);
  assert.equal(surface.hasPointerCapture(1), false);
  assert.equal(element("editor-undo").disabled, true);
  assert.equal(element("editor-redo").disabled, false);
  pointer("pointerup", ...target);
  assert.equal(order(), "abcde");
  key("keydown", "z", { ctrlKey: true, shiftKey: true });
  assert.equal(order(), "acdeb");
});

test("a stationary drag at the list edge autoscrolls to the end without moving the camera", (t) => {
  const {
    editor,
    pointer,
    point,
    current,
    order,
    surface,
    frame,
    pendingFrames,
    overlayRect,
  } = dragFixture(t, "abcdefghijklmnopqrstuvwxyz", true);
  const layout = current();
  const target = [
    point("z")[0],
    layout.scroll.viewport.y + layout.scroll.viewport.height - 1,
  ];
  const camera = { ...editor.camera };
  pointer("pointerdown", ...point("z"));
  pointer("pointermove", ...target);
  assert.equal(
    pendingFrames(),
    1,
    "autoscroll shares the pending editor frame",
  );
  for (let time = 0; time <= 5000; time += 50) frame(time);
  assert.equal(pendingFrames(), 0, "the clock sleeps on reaching the edge");
  const bottom = overlayRect("ui-layer-a");
  assert.ok(bottom, "stationary edge hovering reveals the last row");
  assert.ok(
    bottom.y + bottom.height <=
      layout.scroll.viewport.y + layout.scroll.viewport.height,
  );
  assert.equal(
    order(),
    "abcdefghijklmnopqrstuvwxyz",
    "autoscroll does not edit the document",
  );
  assert.deepEqual(editor.camera, camera);
  pointer("pointerup", ...target);
  assert.equal(order(), "zabcdefghijklmnopqrstuvwxy");
  assert.equal(surface.dataset.selectedId, "z");
  frame(6000);
  assert.equal(pendingFrames(), 0);
  assert.equal(overlayRect("ui-layer-insertion"), undefined);
});

test("selection toolbar ordering keeps the list, multi-selection, focus and history in sync", (t) => {
  const { editor, surface, element, key } = setup(t, orderingShapes("abcde"));
  const layerRows = () => element("editor-layers").children;
  const select = (id, metaKey = false) =>
    emit(
      layerRows().find((row) => row.dataset.layerId === id),
      "click",
      { metaKey },
    );
  const order = () => editor.scene.children.map((node) => node.id);
  const selected = () =>
    layerRows()
      .filter((row) => row.attributes.get("aria-pressed") === "true")
      .map((row) => row.dataset.layerId);
  select("b");
  select("d", true);
  const button = element("editor-bring-forward");
  assert.equal(button.hidden, false);
  assert.equal(button.disabled, false);
  button.focus();
  emit(button, "click");
  assert.deepEqual(order(), ["a", "c", "b", "e", "d"]);
  assert.deepEqual(
    layerRows().map((row) => row.dataset.layerId),
    [...order()].reverse(),
  );
  assert.deepEqual(selected(), ["d", "b"]);
  assert.equal(surface.dataset.selectedCount, "2");
  assert.equal(
    document.activeElement,
    button,
    "an enabled ordering action retains keyboard focus",
  );
  const tooltip = editor.overlay.layers
    .flatMap((layer) => layer.tooltipTargets ?? [])
    .find((target) => target.id === button.id);
  assert.equal(tooltip.label, "Bring forward");
  assert.equal(tooltip.shortcut, "⌘]");
  key("keydown", "z", { metaKey: true });
  assert.deepEqual(order(), ["a", "b", "c", "d", "e"]);
  assert.deepEqual(selected(), ["d", "b"]);
  assert.equal(
    element("editor-undo").disabled,
    true,
    "a button activation is exactly one undo entry",
  );
  key("keydown", "z", { metaKey: true, shiftKey: true });
  assert.deepEqual(order(), ["a", "c", "b", "e", "d"]);
});

test("Arrange keeps fixed inspector icons centered with room inside narrow controls", (t) => {
  const { editor, select, surface, element } = dragFixture(t, "abc");
  select("a");
  select("b", true);
  const initial = snapshotTypography();
  t.after(() => restoreTypography(initial));
  updateTypography({ baseSize: 28 });
  const dockWidth = appContentBounds(1280, surface.clientHeight).x;
  for (const width of [1280, dockWidth + 79, 144]) {
    surface.clientWidth = width;
    void editor.overlay;
    const trigger = element("editor-arrangement-trigger");
    if (trigger.attributes.get("aria-expanded") === "false")
      emit(trigger, "click");
    const layers = editor.overlay.layers;
    for (const action of ["align-left"]) {
      const layer = layers.find(({ rectangles }) =>
        rectangles.some((rect) => rect.id === `ui-${action}`),
      );
      const button = layer.rectangles.find(
        (rect) => rect.id === `ui-${action}`,
      );
      const icon = layer.icons.find(
        ({ source }) => source === iconCatalog[action],
      );
      const size = Math.max(0, Math.min(16, button.width - 4));
      assert.equal(button.height, 32);
      if (size === 0) {
        assert.equal(icon, undefined);
        continue;
      }
      assert.deepEqual([icon.width, icon.height], [size, size]);
      assert.equal(icon.x, button.x + (button.width - size) / 2);
      assert.equal(icon.y, button.y + (button.height - size) / 2);
    }
  }
});

test("pointer ordering uses available selection toolbar actions and updates canvas picking", (t) => {
  const shapes = orderingShapes("abc").map((node) => ({
    ...node,
    x: node.x + 300,
  }));
  const { editor, surface, element, pointer, key } = setup(t, shapes);
  const commands = [
    "send-to-back",
    "send-backward",
    "bring-forward",
    "bring-to-front",
  ];
  const overlayRect = (id) =>
    editor.overlay.layers
      .flatMap((layer) => layer.rectangles)
      .find((rect) => rect.id === id);
  function available(action, expected) {
    assert.equal(element(`editor-${action}`).hidden, !expected, action);
    assert.equal(element(`editor-${action}`).disabled, !expected, action);
    assert.equal(!!overlayRect(`ui-toolbar-${action}`), expected, action);
    assert.equal(
      overlayRect(`ui-${action}`),
      undefined,
      "ordering is no longer painted in Layers",
    );
  }
  for (const action of commands) available(action, false);
  assert.equal(
    element("editor-layer-ordering"),
    undefined,
    "Layers has no separate ordering row",
  );
  assert.ok(
    commands.every(
      (action) =>
        !element("editor-inspector").contains(element(`editor-${action}`)),
    ),
  );
  emit(element("editor-layers").children[0], "click");
  assert.equal(surface.dataset.selectedId, "c");
  available("bring-forward", false);
  available("bring-to-front", false);
  available("send-backward", true);
  available("send-to-back", true);
  emit(element("editor-bring-to-front"), "click");
  assert.equal(element("editor-undo").disabled, true);
  const button = overlayRect("ui-toolbar-send-to-back");
  const toolbar = overlayRect("ui-toolbar-secondary");
  assert.ok(
    button.x >= toolbar.x &&
      button.x + button.width <= toolbar.x + toolbar.width,
  );
  assert.ok(
    button.y >= toolbar.y &&
      button.y + button.height <= toolbar.y + toolbar.height,
  );
  const camera = { ...editor.camera };
  emit(element("editor-send-to-back"), "click");
  assert.deepEqual(
    editor.scene.children.map((node) => node.id),
    ["c", "a", "b"],
  );
  assert.equal(surface.dataset.selectedId, "c");
  available("send-to-back", false);
  available("send-backward", false);
  available("bring-forward", true);
  available("bring-to-front", true);
  assert.deepEqual(editor.camera, camera);
  pointer("pointerdown", 500, 160);
  pointer("pointerup", 500, 160);
  assert.equal(
    surface.dataset.selectedId,
    "b",
    "canvas picking follows the reordered painter stack",
  );
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(
    editor.scene.children.map((node) => node.id),
    ["a", "b", "c"],
  );
  assert.equal(surface.dataset.selectedId, "c");
  assert.equal(element("editor-undo").disabled, true);
});

test("ordering remains available with Layers collapsed and restores focus when an action disappears", (t) => {
  const { editor, element, select, overlayRect, order, key, surface } =
    dragFixture(t, "abc");
  select("b");
  emit(element("editor-layers-trigger"), "click");
  assert.equal(
    element("editor-layers-trigger").attributes.get("aria-expanded"),
    "false",
  );
  assert.equal(overlayRect("ui-layer-b"), undefined);
  const front = element("editor-bring-to-front");
  assert.equal(front.hidden, false);
  assert.equal(front.disabled, false);
  assert.ok(overlayRect("ui-toolbar-bring-to-front"));
  const back = element("editor-send-to-back");
  back.focus();
  emit(back, "keydown", { key: "ArrowRight" });
  assert.equal(
    document.activeElement,
    element("editor-send-backward"),
    "ordering participates in toolbar keyboard navigation",
  );
  front.focus();
  emit(front, "click");
  assert.equal(order(), "acb");
  assert.equal(front.hidden, true);
  assert.equal(overlayRect("ui-toolbar-bring-to-front"), undefined);
  assert.equal(
    document.activeElement,
    element("editor-select-tool"),
    "focus moves to Select when the action disappears",
  );
  assert.equal(surface.dataset.selectedId, "b");
  key("keydown", "[", { metaKey: true, shiftKey: true });
  assert.equal(
    order(),
    "bac",
    "ordering shortcuts also work while Layers is collapsed",
  );
  assert.equal(element("editor-send-to-back").hidden, true);
  key("keydown", "z", { metaKey: true });
  assert.equal(order(), "acb");
  key("keydown", "z", { metaKey: true });
  assert.equal(order(), "abc");
  emit(element("editor-layers-trigger"), "click");
  assert.ok(overlayRect("ui-layer-b"));
  assert.equal(surface.dataset.selectedId, "b");
  assert.deepEqual(
    element("editor-layers").children.map((row) => row.dataset.layerId),
    ["c", "b", "a"],
  );
  assert.equal(editor.scene.children[1].id, "b");
});

test("ordering reveals a selected row after it moves to either end of a scrolling list", (t) => {
  const { editor, surface, element, key } = setup(
    t,
    orderingShapes("abcdefghijklmnop"),
  );
  const row = element("editor-layers").children.find(
    (row) => row.dataset.layerId === "h",
  );
  emit(row, "click");
  for (const action of ["bring-to-front", "send-to-back"]) {
    emit(element(`editor-${action}`), "click");
    const drawing = editor.overlay.layers.find((layer) =>
      layer.rectangles.some((rect) => rect.id === "ui-layer-h"),
    );
    const selected = drawing?.rectangles.find(
      (rect) => rect.id === "ui-layer-h",
    );
    assert.ok(selected, "the selected row is still rendered");
    assert.ok(selected.y >= drawing.clip.y);
    assert.ok(
      selected.y + selected.height <= drawing.clip.y + drawing.clip.height,
    );
    assert.equal(surface.dataset.selectedId, "h");
  }
  key("keydown", "Escape");
  assert.equal(element("editor-bring-forward").hidden, true);
});

test("the icon tool places a catalogue view at a click or draws a square in any direction", (t) => {
  const { editor, surface, element, key, pointer, wheel } = setup(t);
  const last = () => editor.scene.children.at(-1);
  key("keydown", "i");
  pointer("pointerdown", 400, 260);
  pointer("pointerup", 401, 261);
  assert.deepEqual(
    [
      last().type,
      last().iconId,
      last().x,
      last().y,
      last().width,
      last().height,
    ],
    ["icon", "check", 400, 260, 24, 24],
  );
  assert.equal(surface.dataset.tool, "select");
  const original = last();
  pointer("pointerdown", 424, 272);
  pointer("pointerup", 440, 272, { altKey: true });
  assert.deepEqual(
    [last().x, last().y, last().width, last().height],
    [400, 252, 40, 40],
  );
  key("keydown", "z", { metaKey: true });
  emit(element("editor-icon-tool"), "click");
  pointer("pointerdown", 500, 200);
  pointer("pointermove", 470, 220);
  assert.deepEqual(
    [last().x, last().y, last().width, last().height],
    [470, 200, 30, 30],
  );
  pointer("pointerup", 475, 135);
  assert.deepEqual(
    [last().x, last().y, last().width, last().height],
    [435, 135, 65, 65],
  );
  key("keydown", "z", { metaKey: true });
  assert.deepEqual(last(), original);
  assert.equal(surface.dataset.selectedId, original.id);
  key("keydown", "i");
  pointer("pointerdown", 600, 300);
  pointer("pointermove", 550, 400);
  key("keydown", "Escape");
  assert.deepEqual(last(), original);
  wheel(400, 260, { ctrlKey: true, deltaY: 1500 });
  assert.ok(editor.camera.zoom < 1 / 3);
  key("keydown", "i");
  pointer("pointerdown", 400, 260);
  pointer("pointerup", 400, 260);
  assert.equal(last().width, 24, "click placement always uses document units");
  assert.notEqual(last().id, original.id);
});

test("the icon inspector swaps artwork, links both dimensions, and edits solid paint per copy", (t) => {
  const { editor, surface, element, key, pointer } = setup(t);
  const last = () => editor.scene.children.at(-1);
  key("keydown", "i");
  pointer("pointerdown", 350, 200);
  pointer("pointerup", 350, 200);
  const chooser = element("editor-icon-source");
  const listbox = element("editor-icon-source-listbox");
  assert.equal(chooser.attributes.get("role"), "combobox");
  assert.deepEqual(
    listbox.children.map((option) => option.textContent),
    [...iconIds].sort(),
  );
  chooser.focus();
  emit(chooser, "click");
  for (const letter of "pen") key("keydown", letter);
  assert.equal(
    last().iconId,
    "check",
    "typeahead highlights without changing the document",
  );
  const active = element(chooser.attributes.get("aria-activedescendant"));
  assert.equal(active.textContent, "pen");
  assert.equal(active.attributes.get("aria-selected"), "false");
  key("keydown", "Enter");
  assert.equal(last().iconId, "pen");
  assert.equal(chooser.textContent, "pen");
  assert.equal(chooser.attributes.get("aria-expanded"), "false");
  assert.equal(element("editor-layers").children[0].textContent, "pen");
  key("keydown", "z", { metaKey: true });
  assert.equal(chooser.value, "check");
  key("keydown", "z", { metaKey: true, shiftKey: true });
  assert.equal(chooser.value, "pen");
  for (const [property, value] of [
    ["width", 38.5],
    ["height", 72],
  ]) {
    const input = element(`editor-property-${property}`);
    input.focus();
    input.value = String(value);
    emit(input, "input");
    emit(input, "keydown", { key: "Enter" });
    assert.deepEqual(
      [last().x, last().y, last().width, last().height],
      [350, 200, value, value],
    );
  }
  const source = last();
  key("keydown", "d", { metaKey: true });
  assert.equal(last().iconId, "pen");
  assert.notEqual(source.id, last().id);
  for (const id of [
    "editor-property-cornerRadius",
    "editor-property-fontSize",
    "editor-shadow-paint",
    "editor-stroke-toggle",
  ]) {
    assert.equal(element(id).hidden, true);
  }
  emit(element("editor-fill-paint"), "click");
  assert.equal(element("editor-paint-picker-linear").hidden, true);
  emit(element("editor-color-picker-swatch-accent"), "click");
  emit(element("editor-color-picker-done"), "click");
  assert.equal(last().fill.type, "solid");
  assert.notDeepEqual(last().fill, source.fill);
  const opacity = element("editor-fill-opacity");
  opacity.focus();
  opacity.value = "35";
  emit(opacity, "input");
  emit(opacity, "keydown", { key: "Enter" });
  assert.equal(last().fill.color.a, 0.35);
  assert.deepEqual(
    editor.scene.children.find((node) => node.id === source.id),
    source,
  );
  changeCheckbox(element("editor-fill-toggle"), false);
  assert.equal(last().fillEnabled, false);
  assert.equal(last().fill.color.a, 0.35);
  key("keydown", "Escape");
  assert.equal(surface.dataset.selectedCount, "0");
  assert.equal(chooser.hidden, true);
  assert.equal(chooser.disabled, true);
});

test("the custom icon menu owns pointer and wheel input, cancels locally, and closes on selection changes", (t) => {
  const { editor, surface, element, key, pointer, wheel } = setup(t);
  key("keydown", "i");
  pointer("pointerdown", 350, 200);
  pointer("pointerup", 350, 200);
  const chooser = element("editor-icon-source");
  const icon = structuredClone(editor.scene.children.at(-1));
  const camera = { ...editor.camera };
  const field = layoutPropertiesPanel(
    surface.clientWidth,
    surface.clientHeight,
    0,
    "icon",
  ).iconSelector;
  pointer("pointerdown", field.x + field.width / 2, field.y + field.height / 2);
  pointer("pointerup", field.x + field.width / 2, field.y + field.height / 2);
  assert.equal(chooser.attributes.get("aria-expanded"), "true");
  const popup = () =>
    editor.overlay.layers
      .flatMap((layer) => layer.rectangles)
      .find((rect) => rect.id === "editor-icon-source-select-popup");
  const panel = popup();
  assert.ok(panel);
  assert.equal(panel.occludesForeground, true);
  for (const id of ["editor-toolbar", "editor-selection-toolbar"]) {
    assert.ok(
      element(id).style.clipPath.includes(
        `M${panel.x} ${panel.y} h${panel.width} v${panel.height}`,
      ),
      "the native hit surface leaves the open menu reachable",
    );
  }
  const x = panel.x + panel.width / 2,
    y = panel.y + panel.height / 2;
  assert.equal(pointer("pointerdown", x, y).defaultPrevented, true);
  pointer("pointermove", 500, 500);
  pointer("pointerup", 500, 500);
  assert.equal(surface.dataset.gesture, "");
  assert.equal(surface.dataset.selectedId, icon.id);
  assert.deepEqual(
    editor.scene.children.at(-1),
    icon,
    "a menu press cannot drag the selected icon",
  );
  const labels = () =>
    editor.overlay.layers
      .flatMap((layer) => layer.labels)
      .map((label) => label.text);
  const beforeLabels = labels();
  const fieldTop = element("editor-property-width").style["--numeric-top"];
  assert.equal(wheel(x, y, { deltaY: 160 }).defaultPrevented, true);
  assert.notDeepEqual(
    labels(),
    beforeLabels,
    "wheel input scrolls the menu options",
  );
  assert.equal(
    element("editor-property-width").style["--numeric-top"],
    fieldTop,
    "menu scrolling leaves the inspector in place",
  );
  assert.deepEqual(editor.camera, camera);
  assert.equal(chooser.attributes.get("aria-expanded"), "true");
  chooser.focus();
  key("keydown", "End");
  assert.equal(key("keydown", "Escape").defaultPrevented, true);
  assert.equal(chooser.attributes.get("aria-expanded"), "false");
  assert.equal(
    surface.dataset.selectedId,
    icon.id,
    "Escape closes the menu without deselecting the icon",
  );
  assert.deepEqual(editor.scene.children.at(-1), icon);
  assert.equal(popup(), undefined);
  for (const id of ["editor-toolbar", "editor-selection-toolbar"])
    assert.equal(element(id).style.clipPath, "");
  emit(chooser, "click");
  assert.equal(chooser.attributes.get("aria-expanded"), "true");
  pointer("pointerdown", 180, 160);
  pointer("pointerup", 180, 160);
  assert.equal(surface.dataset.selectedId, "shape");
  assert.equal(chooser.attributes.get("aria-expanded"), "false");
  assert.equal(chooser.hidden, true);
  assert.equal(chooser.disabled, true);
  assert.equal(popup(), undefined);
});

test("numeric scrubs keep capture and their final sample when crossing the icon selector", (t) => {
  const { editor, surface, element, key, pointer } = setup(t);
  key("keydown", "i");
  pointer("pointerdown", 350, 200);
  pointer("pointerup", 350, 200);
  const initial = structuredClone(editor.scene.children.at(-1));
  const layout = layoutPropertiesPanel(
    surface.clientWidth,
    surface.clientHeight,
    0,
    "icon",
  );
  const selectorY = layout.iconSelector.y + layout.iconSelector.height / 2;
  const position = layout.fields.find((field) => field.property === "x").label;
  const startX = position.x + position.width / 2,
    startY = position.y + position.height / 2;
  const iconX = () => getNodeProperty(editor.scene.children.at(-1), "x");
  pointer("pointerdown", startX, startY);
  pointer("pointermove", startX + 80, selectorY);
  assert.equal(iconX(), initial.x + 80);
  pointer("pointerup", startX + 100, selectorY);
  assert.equal(
    iconX(),
    initial.x + 100,
    "the release position is applied over the select",
  );
  assert.equal(surface.captures.size, 0);
  assert.equal(
    element("editor-icon-source").attributes.get("aria-expanded"),
    "false",
  );
  pointer("pointermove", startX + 120, selectorY, { buttons: 0 });
  assert.equal(
    iconX(),
    initial.x + 100,
    "hover after release cannot keep scrubbing",
  );
  const opacity = layout.appearance.sections.fill.opacity.label;
  const opacityX = opacity.x + opacity.width / 2,
    opacityY = opacity.y + opacity.height / 2;
  pointer("pointerdown", opacityX, opacityY);
  pointer("pointermove", opacityX - 20, selectorY);
  assert.equal(editor.scene.children.at(-1).fill.color.a, 0.8);
  pointer("pointerup", opacityX - 40, selectorY);
  assert.equal(
    editor.scene.children.at(-1).fill.color.a,
    0.6,
    "paint numeric fields also retain capture over the select",
  );
  assert.equal(surface.captures.size, 0);
  key("keydown", "z", { metaKey: true });
  assert.equal(editor.scene.children.at(-1).fill.color.a, 1);
  assert.equal(iconX(), initial.x + 100);
  key("keydown", "z", { metaKey: true });
  assert.deepEqual(
    editor.scene.children.at(-1),
    initial,
    "each completed scrub is one undo step",
  );
});

test("unavailable toolbar actions disappear while disabled inspector actions never open tooltips", (t) => {
  const { editor, select, pointer, element, overlayRect } = dragFixture(
    t,
    "abc",
  );
  select("b");
  select("c", true);
  const tooltips = createTooltipController(
    window,
    new AbortController().signal,
  );
  const targets = () =>
    editor.overlay.layers.flatMap((layer) => layer.tooltipTargets ?? []);
  function hover(rectId) {
    const bounds = overlayRect(rectId);
    const info = { isPrimary: true, pointerType: "mouse", buttons: 0 };
    emit(window, "pointermove", info);
    pointer(
      "pointermove",
      bounds.x + bounds.width / 2,
      bounds.y + bounds.height / 2,
      info,
    );
  }
  for (const action of ["undo", "bring-forward"]) {
    assert.equal(element(`editor-${action}`).hidden, true);
    assert.equal(overlayRect(`ui-toolbar-${action}`), undefined);
    assert.equal(
      editor.overlay.layers
        .flatMap((layer) => layer.icons ?? [])
        .some((icon) => icon.source === iconCatalog[action]),
      false,
    );
    assert.equal(
      targets().some((target) => target.id === `editor-${action}`),
      false,
    );
  }
  for (const [id, rectId] of [["editor-distribute-x", "ui-distribute-x"]]) {
    assert.equal(element(id).disabled, true);
    hover(rectId);
    assert.equal(tooltips.resolve(targets(), 0), undefined);
    assert.equal(tooltips.resolve(targets(), 400)?.id, undefined, id);
    assert.equal(
      targets().some((target) => target.id === id),
      false,
      id,
    );
  }

  select("a", true);
  hover("ui-distribute-x");
  assert.equal(tooltips.resolve(targets(), 500), undefined);
  assert.equal(tooltips.resolve(targets(), 900)?.id, "editor-distribute-x");
  select("a", true);
  assert.equal(
    tooltips.resolve(targets(), 901),
    undefined,
    "disabling an open tooltip dismisses it immediately",
  );
  assert.equal(tooltips.nextDeadline, undefined);
});

test("history actions appear only when available and restore focus when they disappear", (t) => {
  const { editor, element, select, overlayRect } = dragFixture(t, "a");
  const undo = element("editor-undo"),
    redo = element("editor-redo");
  function assertHistory(canUndo, canRedo) {
    for (const [action, button, available] of [
      ["undo", undo, canUndo],
      ["redo", redo, canRedo],
    ]) {
      assert.equal(button.hidden, !available, action);
      assert.equal(button.disabled, !available, action);
      assert.equal(
        overlayRect(`ui-toolbar-${action}`) !== undefined,
        available,
        action,
      );
      assert.equal(
        editor.overlay.layers
          .flatMap((layer) => layer.tooltipTargets ?? [])
          .some((target) => target.id === button.id),
        available,
        action,
      );
    }
    assert.equal(
      element("editor-reset").hidden,
      false,
      "reset remains available without history",
    );
  }
  assertHistory(false, false);
  select("a");
  assertIconOnlySelectionToolbar(editor, element("editor-duplicate"));
  emit(element("editor-duplicate"), "click");
  assert.equal(editor.scene.children.length, 2);
  assertHistory(true, false);
  undo.focus();
  emit(undo, "click");
  assert.equal(editor.scene.children.length, 1);
  assertHistory(false, true);
  assert.equal(document.activeElement, element("editor-select-tool"));
  redo.focus();
  emit(redo, "click");
  assert.equal(editor.scene.children.length, 2);
  assertHistory(true, false);
  assert.equal(document.activeElement, element("editor-select-tool"));
});

test("pointer clicks return focus to the canvas while keyboard and assistive clicks keep toolbar navigation", (t) => {
  const { element, surface } = setup(t);
  const snap = element("editor-snap");
  // Browsers focus the native button before dispatching a pointer-generated click.
  snap.focus();
  emit(snap, "click", { detail: 1 });
  assert.equal(snap.getAttribute("aria-pressed"), "false");
  assert.equal(document.activeElement, surface);

  snap.focus();
  emit(snap, "click", { detail: 0 });
  assert.equal(snap.getAttribute("aria-pressed"), "true");
  assert.equal(document.activeElement, snap);
  emit(snap, "keydown", { key: "ArrowLeft" });
  assert.equal(document.activeElement, element("editor-icon-tool"));
});

test("the snap toolbar toggle controls move and resize snapping and reflects temporary Alt bypass", (t) => {
  const { editor, element, surface, pointer, key } = setup(t, [
    { type: "rect", id: "moving", x: 300, y: 180, width: 100, height: 80 },
    { type: "rect", id: "target", x: 500, y: 340, width: 120, height: 100 },
  ]);
  const snap = element("editor-snap");
  const pressed = () => snap.attributes.get("aria-pressed");
  const moving = () => editor.scene.children[0];
  const guides = () =>
    foregroundRects(editor).filter((rect) => rect.id.startsWith("snap-guide-"));
  assert.equal(pressed(), "true");
  key("keydown", "Alt", { altKey: true });
  assert.equal(pressed(), "false");
  emit(window, "blur");
  assert.equal(pressed(), "true");

  emit(snap, "click");
  assert.equal(pressed(), "false");
  assert.equal(surface.dataset.tool, "select");
  assert.equal(element("editor-undo").disabled, true);

  pointer("pointerdown", 350, 220);
  pointer("pointermove", 446, 298);
  assert.deepEqual(getRectCorners(moving()).nw, { x: 396, y: 258 });
  key("keydown", "Alt", { altKey: true });
  key("keyup", "Alt");
  assert.equal(pressed(), "false");
  assert.deepEqual(guides(), []);
  assert.deepEqual(getRectCorners(moving()).nw, { x: 396, y: 258 });
  pointer("pointerup", 446, 298);
  emit(element("editor-undo"), "click");
  assert.equal(pressed(), "false");

  pointer("pointerdown", 400, 220);
  pointer("pointerup", 497, 220);
  assert.equal(moving().width, 197);
  emit(element("editor-undo"), "click");
  snap.focus();
  emit(snap, "click");
  assert.equal(pressed(), "true");
  assert.equal(document.activeElement, snap);

  pointer("pointerdown", 400, 220);
  pointer("pointermove", 497, 220);
  assert.equal(moving().width, 200);
  const guide = foregroundRect(editor, "snap-guide-x");
  assert.equal(guide.transform.tx, 500);
  assert.equal(guide.height, 1);
  assert.equal(foregroundRect(editor, "snap-guide-x-0-h").width, 6);
  assert.equal(foregroundRect(editor, "snap-guide-x-1-v").width, 6);
  key("keydown", "Alt", { altKey: true });
  assert.equal(pressed(), "false");
  assert.equal(moving().width, 197);
  assert.deepEqual(guides(), []);
  key("keyup", "Alt");
  assert.equal(pressed(), "true");
  assert.equal(moving().width, 200);
  pointer("pointerup", 497, 220);
});

test("selection actions follow frame eligibility and disappear when selection clears", (t) => {
  const { select, pointer, element, overlayRect } = treeFixture(t);
  function assertAction(action, available) {
    const id =
      action === "frameSelection"
        ? "frame-selection"
        : action === "unframeSelection"
          ? "unframe-selection"
          : action;
    assert.equal(element(`editor-${id}`).hidden, !available, action);
    assert.equal(
      overlayRect(`ui-toolbar-${action}`) !== undefined,
      available,
      action,
    );
  }
  for (const action of [
    "frameSelection",
    "unframeSelection",
    "duplicate",
    "delete",
  ])
    assertAction(action, false);
  select("x");
  assertAction("frameSelection", true);
  assertAction("unframeSelection", false);
  assertAction("duplicate", true);
  assertAction("delete", true);
  select("a", { metaKey: true });
  assertAction("frameSelection", false);
  assertAction("unframeSelection", false);
  assertAction("duplicate", true);
  assertAction("delete", true);
  select("frame");
  assertAction("frameSelection", true);
  assertAction("unframeSelection", true);
  pointer("pointerdown", 800, 400);
  pointer("pointerup", 800, 400);
  for (const action of [
    "frameSelection",
    "unframeSelection",
    "duplicate",
    "delete",
  ])
    assertAction(action, false);
});

test("the marquee paints a translucent fill and one-pixel outline during a drag", (t) => {
  const { editor, pointer } = setup(t, [
    { type: "rect", id: "a", x: 320, y: 180, width: 80, height: 60 },
    { type: "rect", id: "b", x: 500, y: 320, width: 60, height: 50 },
  ]);
  pointer("pointerdown", 300, 150);
  pointer("pointermove", 590, 390);
  const marquee = foregroundRect(editor, "selection-marquee");
  assert.deepEqual(
    [marquee.x, marquee.y, marquee.width, marquee.height],
    [299.5, 149.5, 291, 241],
  );
  assert.equal(marquee.stroke.width, 1);
  assert.equal(marquee.fill.color.a, themeColor("accent").a * 0.12);
  assert.ok(foregroundRect(editor, "selection-bounds"));
  pointer("pointerup", 590, 390);
  assert.equal(foregroundRect(editor, "selection-marquee"), undefined);
});

test("native bottom toolbar buttons own the spaces between icons and expose native interaction state", (t) => {
  const { editor, surface, element, overlayRect } = dragFixture(t, "a");
  const select = element("editor-select-tool"),
    rectangle = element("editor-rectangle-tool");
  const panel = overlayRect("ui-toolbar");
  const selectPaint = overlayRect("ui-toolbar-select"),
    rectanglePaint = overlayRect("ui-toolbar-rectangle");
  const boundary = (selectPaint.x + selectPaint.width + rectanglePaint.x) / 2;
  const selectHit = nativeBounds(select),
    rectangleHit = nativeBounds(rectangle);
  assert.equal(
    selectHit.x,
    panel.x,
    "the first button includes the outer padding",
  );
  assert.equal(selectHit.x + selectHit.width, boundary);
  assert.equal(
    rectangleHit.x,
    boundary,
    "native button cells meet at the visual midpoint",
  );
  assert.equal(rectangleHit.y, panel.y);
  assert.equal(rectangleHit.height, panel.height);
  const before = structuredClone(editor.scene);
  const targets = () =>
    editor.overlay.layers.flatMap((layer) => layer.tooltipTargets ?? []);
  rectangle.hovered = true;
  const tooltip = targets().find((target) => target.hovered);
  assert.equal(tooltip.id, rectangle.id);
  assert.deepEqual(tooltip.anchor, {
    x: rectanglePaint.x,
    width: rectanglePaint.width,
    y: panel.y,
    height: panel.height,
  });
  const hoverAlpha = overlayRect("ui-toolbar-rectangle").fill.color.a;
  rectangle.active = true;
  emit(rectangle, "pointerdown", { pointerId: 1, button: 0 });
  assert.ok(overlayRect("ui-toolbar-rectangle").fill.color.a > hoverAlpha);
  assert.equal(surface.captures.size, 0);
  assert.equal(surface.dataset.gesture, "");
  assert.equal(surface.dataset.tool, "select");
  rectangle.active = false;
  emit(rectangle, "pointerup", { pointerId: 1, button: 0 });
  assert.equal(
    surface.dataset.tool,
    "select",
    "only a native click activates the action",
  );
  emit(rectangle, "click");
  assert.equal(surface.dataset.tool, "rectangle");
  assert.equal(rectangle.getAttribute("aria-pressed"), "true");
  assert.deepEqual(
    overlayRect("ui-toolbar-rectangle").fill.color,
    themeColor("accent"),
  );
  assert.deepEqual(editor.scene, before);
});

test("crossing between native toolbar buttons cancels a touch click and leaves the next tap or keyboard click usable", (t) => {
  const { element, surface } = setup(t, [], false, undefined, {
    viewportWidth: 390,
  });
  const group = element("editor-toolbar"),
    rectangle = element("editor-rectangle-tool"),
    text = element("editor-text-tool");
  const boundary = nativeBounds(text).x;
  const { y, height } = nativeBounds(rectangle);
  const clientY = y + height / 2;
  document.elementFromPoint = (x, y) =>
    group.children.find((button) => {
      const bounds = nativeBounds(button);
      return (
        !button.hidden &&
        x >= bounds.x &&
        x < bounds.x + bounds.width &&
        y >= bounds.y &&
        y < bounds.y + bounds.height
      );
    });
  function pointer(type, target, clientX, pointerType = "touch") {
    const event = Object.assign(new Event(type, { bubbles: true }), {
      isPrimary: true,
      button: 0,
      pointerType,
      pointerId: 1,
      clientX,
      clientY,
    });
    // Dispatch to the listening ancestor while preserving the button target.
    Object.defineProperty(event, "target", { value: target });
    (type === "pointerup" ? window : group).dispatchEvent(event);
  }

  for (const clickTarget of [text, rectangle]) {
    pointer("pointerdown", rectangle, boundary - 2);
    pointer("pointerup", rectangle, boundary + 2); // Implicit touch capture still targets Rectangle.
    emit(clickTarget, "click", { detail: 1 });
    assert.equal(surface.dataset.tool, "select");
  }

  pointer("pointerdown", text, boundary + 2);
  pointer("pointerup", text, boundary + 2);
  emit(text, "click", { detail: 1 });
  assert.equal(surface.dataset.tool, "text");
  assert.equal(document.activeElement, surface);

  pointer("pointerdown", rectangle, boundary - 2, "mouse");
  assert.equal(
    emit(window, "keydown", { key: "Escape" }).defaultPrevented,
    true,
  );
  pointer("pointerup", rectangle, boundary - 2, "mouse");
  emit(rectangle, "click", { detail: 1 });
  assert.equal(
    surface.dataset.tool,
    "text",
    "Escape cancels a held toolbar press before it can change tools",
  );

  rectangle.focus();
  emit(rectangle, "click", { detail: 0 });
  assert.equal(surface.dataset.tool, "rectangle");
  assert.equal(document.activeElement, rectangle);
});

test("the gap between toolbar panels allows canvas drawing and wheel gestures", (t) => {
  const { editor, surface, pointer, wheel, element, overlayRect } = dragFixture(
    t,
    "a",
  );
  const modes = overlayRect("ui-toolbar"),
    selection = overlayRect("ui-toolbar-secondary");
  assert.ok(modes.x + modes.width < selection.x);
  const x = (modes.x + modes.width + selection.x) / 2;
  const y = modes.y + modes.height / 2;
  const camera = { ...editor.camera };
  for (const group of ["editor-toolbar", "editor-selection-toolbar"]) {
    assert.equal(
      emit(element(group), "wheel", { deltaY: 80, ctrlKey: true })
        .defaultPrevented,
      true,
    );
  }
  wheel(modes.x + modes.width / 2, y);
  wheel(selection.x + selection.width / 2, y);
  assert.deepEqual(
    editor.camera,
    camera,
    "each toolbar panel consumes wheel events",
  );
  wheel(x, y);
  assert.notDeepEqual(
    editor.camera,
    camera,
    "the gap leaves wheel events to the canvas",
  );
  emit(element("editor-reset"), "click");
  emit(element("editor-rectangle-tool"), "click");
  pointer("pointerdown", x, y);
  pointer("pointermove", x + 40, y - 30);
  pointer("pointerup", x + 40, y - 30);
  assert.equal(editor.scene.children.length, 2);
  const added = editor.scene.children.at(-1);
  assert.deepEqual(
    [added.x, added.y, added.width, added.height],
    [x, y - 30, 40, 30],
  );
  assert.equal(surface.captures.size, 0);
});

test("the focused toolbar button supplies the app tooltip and only its surface masks selection", (t) => {
  const { editor, surface, element } = setup(t);
  const tooltips = createTooltipController(
    window,
    new AbortController().signal,
  );
  const panels = chromeOccluders(editor).filter((rect) =>
    ["ui-toolbar", "ui-toolbar-secondary"].includes(rect.id),
  );
  assert.equal(panels.length, 2);
  const button = element("editor-rectangle-tool");
  const paintedButton = () =>
    editor.overlay.layers
      .flatMap((layer) => layer.rectangles)
      .find((rect) => rect.id === "ui-toolbar-rectangle");
  const first = element("editor-select-tool"),
    last = element("editor-reset");
  first.focus();
  assert.equal(
    emit(first, "keydown", { key: "ArrowLeft" }).defaultPrevented,
    true,
  );
  assert.equal(
    document.activeElement,
    last,
    "focus wraps from the modes to the available selection actions",
  );
  emit(last, "keydown", { key: "Home" });
  emit(first, "keydown", { key: "ArrowRight" });
  assert.equal(document.activeElement, button);
  assert.equal(paintedButton().shadow, undefined);
  button.focusVisible = true;
  assert.equal(paintedButton().shadow, "focus");
  const overlay = editor.overlay;
  const target = tooltips.resolve(
    overlay.layers.flatMap((layer) => layer.tooltipTargets ?? []),
  );
  assert.equal(target.id, "editor-rectangle-tool");
  const tooltip = renderTooltip(
    target,
    surface.clientWidth,
    surface.clientHeight,
  );
  const { x, y, width, height, shadow } = tooltip.rectangles[0];
  assert.equal(shadow, "tooltip");
  assert.equal(tooltip.clip, undefined);
  const content = tooltip.layers[0];
  assert.deepEqual(content.clip, { x, y, width, height });
  assert.deepEqual(
    content.labels.map((label) => label.text),
    ["Rectangle", "R"],
  );
  assert.deepEqual(content.rectangles, []);
  assert.equal(tooltip.rectangles[0].occludesForeground, true);
  assert.equal(paintedButton().occludesForeground, undefined);
});

test("zoom controls own pointer and wheel input, mask selection, and preserve the drawing tool", (t) => {
  const { editor, surface, select, element, wheel, overlayRect } = dragFixture(
    t,
    "a",
  );
  select("a");
  emit(element("editor-rectangle-tool"), "click");
  const scene = structuredClone(editor.scene);
  const center = { x: surface.clientWidth / 2, y: surface.clientHeight / 2 };
  const anchor = screenToWorld(editor.camera, center);
  const panel = overlayRect("ui-zoom-toolbar"),
    group = element("editor-zoom-toolbar");
  const button = element("editor-zoom-in"),
    reset = element("editor-zoom-reset");
  assert.equal(panel.fill.type, "liquid-glass");
  assert.equal(group.getAttribute("role"), "toolbar");
  assert.equal(panel.occludesForeground, true);
  const hit = nativeBounds(button);
  assert.equal(hit.y, panel.y);
  assert.equal(hit.height, panel.height);
  assert.equal(hit.x + hit.width, panel.x + panel.width);

  for (const modifiers of [{}, { ctrlKey: true }, { metaKey: true }]) {
    assert.equal(
      emit(group, "wheel", { deltaY: 80, ...modifiers }).defaultPrevented,
      true,
    );
  }
  assert.deepEqual(editor.camera, { x: 0, y: 0, zoom: 1 });
  button.focus();
  emit(group, "pointerdown", { pointerId: 1, isPrimary: true, button: 0 });
  wheel(center.x, center.y, { ctrlKey: true });
  assert.deepEqual(
    editor.camera,
    { x: 0, y: 0, zoom: 1 },
    "a held zoom button also blocks wheel input over the canvas",
  );
  emit(window, "pointercancel", { pointerId: 1 });
  assert.equal(surface.captures.size, 0);
  assert.equal(surface.dataset.gesture, "");
  assert.equal(
    editor.camera.zoom,
    1,
    "a canceled native press leaves zoom unchanged",
  );
  emit(button, "click", { detail: 1 });
  assert.equal(document.activeElement, surface);
  assert.equal(editor.camera.zoom, 1.25);
  assert.deepEqual(screenToWorld(editor.camera, center), anchor);
  assert.equal(surface.dataset.tool, "rectangle");
  assert.equal(surface.dataset.selectedId, "a");
  assert.deepEqual(editor.scene, scene);
  assert.equal(element("editor-undo").hidden, true);
  assert.equal(surface.captures.size, 0);
  reset.focus();
  emit(reset, "click", { detail: 0 });
  assert.equal(document.activeElement, reset);
  assert.equal(editor.camera.zoom, 1);
  assert.equal(surface.dataset.tool, "rectangle");
  assert.deepEqual(editor.scene, scene);
});

test("animated zoom keeps camera, percentage and Pigment selection synchronized while retargeting and then becomes idle", (t) => {
  let now = 0,
    requests = 0;
  const motion = createMotion(
    () => requests++,
    () => now,
  );
  const { editor, surface, select, element, frame, pendingFrames } =
    dragFixture(t, "a", true, motion);
  t.after(() => motion.destroy());
  select("a");
  const scene = structuredClone(editor.scene);
  const center = { x: surface.clientWidth / 2, y: surface.clientHeight / 2 };
  const anchor = screenToWorld(editor.camera, center);
  const corners = getRectCorners(scene.children[0]);

  function assertSynchronized() {
    const camera = editor.camera;
    const zoomLayer = editor.overlay.layers.find((layer) =>
      layer.rectangles.some((rect) => rect.id === "ui-zoom-toolbar"),
    );
    const percent = `${Math.round(camera.zoom * 100)}%`;
    assert.deepEqual(
      zoomLayer.labels.map((label) => label.text),
      [percent],
    );
    assert.equal(
      element("editor-zoom-reset").attributes.get("aria-label"),
      `Reset zoom to 100% (current: ${percent})`,
    );
    assert.equal(surface.dataset.zoom, String(camera.zoom));
    assert.equal(surface.dataset.cameraX, String(camera.x));
    assert.equal(surface.dataset.cameraY, String(camera.y));
    const points = ["nw", "ne", "se", "sw"].map((corner) => {
      const point = corners[corner];
      const x = camera.x + point.x * camera.zoom,
        y = camera.y + point.y * camera.zoom;
      const handle = foregroundRect(editor, `resize-handle-${corner}`);
      assert.equal(handle.x, x - 4.75);
      assert.equal(handle.y, y - 4.75);
      assert.equal(handle.width, 9.5);
      assert.equal(handle.stroke.width, 1.5);
      assert.equal(foregroundRect(editor, `selection-a-${corner}`).height, 1);
      return { x, y };
    });
    assert.deepEqual(outlineOrigins(editor, "a"), points);
    const fixed = screenToWorld(camera, center);
    assert.ok(Math.hypot(fixed.x - anchor.x, fixed.y - anchor.y) < 1e-9);
  }
  function sample(timestamp) {
    motion.sample((now = timestamp));
    editor.updateMotion();
    assertSynchronized();
    frame(timestamp);
  }

  assertSynchronized();
  frame(now);
  emit(element("editor-zoom-in"), "click");
  assert.equal(
    editor.camera.zoom,
    1,
    "requesting zoom retains the last displayed camera until the next sample",
  );
  sample(60);
  assert.ok(editor.camera.zoom > 1 && editor.camera.zoom < 1.25);
  const displayed = { ...editor.camera };
  emit(element("editor-zoom-in"), "click");
  assert.deepEqual(
    editor.camera,
    displayed,
    "rapid input retargets without jumping ahead of the displayed view",
  );
  sample(120);
  assert.ok(editor.camera.zoom > displayed.zoom && editor.camera.zoom < 1.5);
  sample(240);
  assert.equal(editor.camera.zoom, 1.5);
  assert.deepEqual(editor.scene, scene);
  assert.equal(surface.dataset.selectedId, "a");
  assert.equal(element("editor-undo").hidden, true);
  assert.equal(pendingFrames(), 0);
  const settledRequests = requests;
  sample(300);
  sample(500);
  assert.equal(
    requests,
    settledRequests,
    "settled camera and toolbar motion no longer invalidate frames",
  );
  assert.equal(pendingFrames(), 0);
  assert.equal(editor.camera.zoom, 1.5);
});

test("zoom percentage follows wheel input and limit actions disappear from paint, tooltips and focus order", (t) => {
  const { editor, surface, element, wheel, overlayRect } = dragFixture(t, "a");
  const percent = () =>
    editor.overlay.layers
      .flatMap((layer) => layer.labels)
      .find((label) => /^\d+%$/.test(label.text))?.text;
  function available(action, expected) {
    const overlay = editor.overlay;
    const button = element(`editor-${action}`);
    assert.equal(button.hidden, !expected);
    assert.equal(button.disabled, !expected);
    assert.equal(!!overlayRect(`ui-zoom-toolbar-${action}`), expected);
    assert.equal(
      overlay.layers.some((layer) =>
        layer.tooltipTargets?.some((target) => target.id === button.id),
      ),
      expected,
    );
  }
  assert.equal(percent(), "100%");
  const resetWidth = overlayRect("ui-zoom-toolbar-zoom-reset").width;
  wheel(400, 300, { ctrlKey: true, deltaY: -Math.log(1.37) / 0.002 });
  assert.equal(percent(), "137%");
  assert.match(
    element("editor-zoom-reset").attributes.get("aria-label"),
    /137%/,
  );
  assert.equal(overlayRect("ui-zoom-toolbar-zoom-reset").width, resetWidth);
  element("editor-zoom-in").focus();
  wheel(400, 300, { ctrlKey: true, deltaY: -1000 });
  assert.equal(editor.camera.zoom, 8);
  assert.equal(percent(), "800%");
  available("zoom-in", false);
  available("zoom-out", true);
  assert.equal(document.activeElement, element("editor-zoom-reset"));
  for (let count = 0; count < 3; count++)
    wheel(400, 300, { ctrlKey: true, deltaY: 1000 });
  assert.equal(editor.camera.zoom, 0.1);
  assert.equal(percent(), "10%");
  available("zoom-out", false);
  available("zoom-in", true);
  assert.equal(overlayRect("ui-zoom-toolbar-zoom-reset").width, resetWidth);
  emit(element("editor-zoom-reset"), "click");
  assert.equal(percent(), "100%");
  available("zoom-out", true);
  available("zoom-in", true);
  assert.equal(surface.dataset.zoom, "1");
  assert.equal(element("editor-undo").hidden, true);
});

test("a layer drag blocks semantic zoom actions until its pointer capture is released", (t) => {
  const { editor, surface, point, pointer, element, key, overlayRect } =
    dragFixture(t, "abc");
  const [x, y] = point("b");
  pointer("pointerdown", x, y);
  pointer("pointermove", x, y + 10);
  assert.ok(overlayRect("ui-layer-insertion"));
  assert.equal(surface.captures.size, 1);
  const camera = { ...editor.camera },
    scene = structuredClone(editor.scene);
  for (const action of ["zoom-out", "zoom-reset", "zoom-in"]) {
    assert.equal(element(`editor-${action}`).disabled, true);
    emit(element(`editor-${action}`), "click");
    assert.deepEqual(editor.camera, camera);
    assert.deepEqual(editor.scene, scene);
  }
  key("keydown", "Escape");
  assert.equal(surface.captures.size, 0);
  assert.equal(element("editor-zoom-in").disabled, false);
  emit(element("editor-zoom-in"), "click");
  assert.equal(editor.camera.zoom, 1.25);
  assert.deepEqual(editor.scene, scene);
  assert.equal(element("editor-undo").hidden, true);
});

test("drop shadow controls preview a field, undo a scrub in one step and cancel color edits", (t) => {
  const { editor, element, pointer, key } = setup(t);
  pointer("pointerdown", 180, 160);
  pointer("pointerup", 180, 160);
  const toggle = element("editor-shadow-toggle"),
    blur = element("editor-shadow-blur");
  for (const [target, label] of [
    ["fill", "Fill"],
    ["stroke", "Stroke"],
    ["shadow", "Drop shadow"],
  ]) {
    const input = element(`editor-${target}-toggle`);
    assert.equal(input.type, "checkbox");
    assert.equal(input.attributes.get("aria-label"), label);
    assert.equal(input.checked, false);
  }
  assert.equal(blur.disabled, true);
  changeCheckbox(toggle, true);
  assert.equal(blur.disabled, false);
  const shadow = () => editor.scene.children[0].dropShadow;
  blur.focus();
  assert.equal(blur.attributes.get("aria-label"), "Drop shadow blur");
  assert.ok(
    editor.overlay.layers.some((layer) =>
      layer.icons.some((icon) => icon.source === iconCatalog.blur),
    ),
  );
  blur.value = "20.5";
  emit(blur, "input");
  assert.equal(shadow().blur, 20.5);
  emit(blur, "keydown", { key: "Escape" });
  assert.equal(shadow().blur, 12);
  const offsetField = editor.overlay.layers.find((layer) =>
    layer.rectangles.some((rect) => rect.id === "editor-shadow-offset-x"),
  );
  const { x, y } = offsetField.labels.find((label) => label.text === "X");
  pointer("pointerdown", x, y);
  pointer("pointermove", x - 8, y);
  pointer("pointermove", x - 16, y);
  pointer("pointerup", x - 16, y);
  assert.equal(shadow().offsetX, -16);
  key("keydown", "z", { ctrlKey: true });
  assert.equal(shadow().offsetX, 0);
  key("keydown", "z", { ctrlKey: true, shiftKey: true });
  assert.equal(shadow().offsetX, -16);
  element("editor-shadow-paint").dispatchEvent(new Event("click"));
  assert.equal(element("editor-paint-picker-linear").hidden, true);
  element("editor-color-picker-swatch-accent").dispatchEvent(
    new Event("click"),
  );
  assert.equal(shadow().color.a, 1);
  key("keydown", "Escape");
  assert.deepEqual(shadow().color, { r: 0, g: 0, b: 0, a: 0.32 });
  const box = editor.overlay.layers
    .flatMap((layer) => layer.rectangles)
    .find((rect) => rect.id === toggle.id);
  pointer("pointerdown", box.x + box.width / 2, box.y + box.height / 2);
  pointer("pointerup", box.x + box.width / 2, box.y + box.height / 2);
  assert.equal(shadow().enabled, false);
  assert.equal(toggle.checked, false);
  assert.equal(document.activeElement, toggle);
  changeCheckbox(toggle, true);
  assert.equal(shadow().offsetX, -16);
  changeCheckbox(element("editor-fill-toggle"), true);
  element("editor-fill-paint").dispatchEvent(new Event("click"));
  assert.equal(element("editor-paint-picker-linear").hidden, false);
  assert.equal(element("editor-paint-picker-linear").disabled, false);
});

test("shadow fields display whole numbers and retain fractional edits", (t) => {
  const { editor, element, pointer } = setup(t);
  pointer("pointerdown", 180, 160);
  pointer("pointerup", 180, 160);
  changeCheckbox(element("editor-shadow-toggle"), true);
  for (const [id, draft, rounded] of [
    ["opacity", "37.5", "38"],
    ["offset-x", "-13.7", "-14"],
    ["offset-y", "4.25", "4"],
    ["blur", "6.5", "7"],
  ]) {
    const field = element(`editor-shadow-${id}`);
    field.focus();
    field.value = draft;
    emit(field, "input");
    emit(field, "keydown", { key: "Enter" });
    assert.equal(field.value, rounded);
    field.focus();
    assert.equal(field.value, rounded);
    field.blur();
  }
  const { color, offsetX, offsetY, blur } = editor.scene.children[0].dropShadow;
  assert.deepEqual(
    [color.a, offsetX, offsetY, blur],
    [0.375, -13.7, 4.25, 6.5],
  );
});

test("floating panel surfaces keep selection, drawing and camera gestures out of the document", (t) => {
  const { editor, scene, surface, pointer, key, wheel } = setup(t);
  pointer("pointerdown", 180, 160);
  pointer("pointerup", 180, 160);
  assert.equal(surface.dataset.selectedId, "shape");
  const layers = layoutLayers(1280, 720, 1, 0).panel;
  const properties = layoutPropertiesPanel(1280, 720).panel;
  const positions = [
    [layers.x + 20, layers.y + layers.height - 2],
    [properties.x + 20, properties.y + properties.height - 2],
  ];
  for (const [x, y] of positions) {
    for (const modifiers of [{}, { ctrlKey: true }, { metaKey: true }]) {
      assert.equal(
        pointer("pointerdown", x, y, modifiers).defaultPrevented,
        true,
      );
      pointer("pointermove", x - 40, y - 40, modifiers);
      pointer("pointerup", x - 40, y - 40, modifiers);
      assert.equal(surface.dataset.selectedId, "shape");
      assert.equal(surface.dataset.gesture, "");
      assert.equal(wheel(x, y, modifiers).defaultPrevented, true);
    }
    key("keydown", " ");
    pointer("pointerdown", x, y);
    pointer("pointermove", x - 40, y - 40);
    pointer("pointerup", x - 40, y - 40);
    key("keyup", " ");
    key("keydown", "r");
    pointer("pointerdown", x, y);
    pointer("pointermove", x - 40, y - 40);
    pointer("pointerup", x - 40, y - 40);
    key("keydown", "v");
  }
  assert.deepEqual(editor.scene, scene);
  assert.deepEqual(editor.camera, { x: 0, y: 0, zoom: 1 });
});

test("the gap and exterior insets of floating panels remain usable canvas", (t) => {
  const { editor, surface, pointer, key, wheel, select, overlayRect } =
    dragFixture(t, "a");
  select("a");
  const layers = overlayRect("ui-layers-panel"),
    properties = overlayRect("ui-properties-panel");
  const gap = [(layers.x + layers.width + properties.x) / 2, layers.y + 20];
  pointer("pointerdown", ...gap);
  pointer("pointerup", ...gap);
  assert.equal(
    surface.dataset.selectedCount,
    "0",
    "the space between panels accepts canvas selection",
  );
  select("a");

  const beforeWheel = { ...editor.camera };
  wheel(...gap);
  assert.notDeepEqual(
    editor.camera,
    beforeWheel,
    "the panel gap accepts canvas wheel gestures",
  );
  const beforePan = { ...editor.camera };
  const rightInset = surface.clientWidth - 4;
  key("keydown", " ");
  pointer("pointerdown", rightInset, 200);
  pointer("pointermove", rightInset - 40, 160);
  pointer("pointerup", rightInset - 40, 160);
  key("keyup", " ");
  assert.equal(editor.camera.x, beforePan.x - 40);
  assert.equal(editor.camera.y, beforePan.y - 40);

  const count = editor.scene.children.length;
  key("keydown", "r");
  pointer("pointerdown", layers.x - 3, 200);
  pointer("pointermove", layers.x - 12, 160);
  pointer("pointerup", layers.x - 12, 160);
  assert.equal(
    editor.scene.children.length,
    count + 1,
    "the inset beside the floating stack accepts drawing",
  );
  assert.equal(surface.captures.size, 0);
});

test("focusing Properties controls reveals clipped geometry and appearance rows in either direction", (t) => {
  const { editor, surface, element, select, overlayRect } = dragFixture(t, "a");
  surface.clientHeight = 350;
  select("a");
  const { clip } = layoutPropertiesPanel(1280, 350);
  function focusRow(id) {
    const control = element(id);
    assert.ok(!control.hidden && !control.disabled);
    control.focus();
    assert.equal(document.activeElement, control);
    const row = overlayRect(id);
    assert.ok(
      row.y >= clip.y && row.y + row.height <= clip.y + clip.height,
      id,
    );
    if (control.tagName === "input" && control.type !== "checkbox") {
      assert.equal(control.dataset.editing, "true");
      assert.equal(parseFloat(control.style["--numeric-top"]), row.y);
    }
    return control;
  }
  const radius = focusRow("editor-property-cornerRadius");
  radius.value = "18";
  emit(radius, "input");
  const toggle = focusRow("editor-shadow-toggle");
  assert.equal(editor.scene.children[0].cornerRadius, 18);
  assert.ok(element("editor-shadow-blur").disabled);
  changeCheckbox(toggle, true);
  const blur = focusRow("editor-shadow-blur");
  blur.value = "22";
  emit(blur, "input");
  focusRow("editor-property-x");
  assert.equal(editor.scene.children[0].dropShadow.blur, 22);
  assert.equal(overlayRect("editor-shadow-blur"), undefined);
  assert.equal(element("editor-property-lineHeight").hidden, true);
});

test("floating native fields and layer selection use the same live stack bounds", (t) => {
  const { editor, surface, element, pointer, key } = setup(t);
  pointer("pointerdown", 180, 160);
  pointer("pointerup", 180, 160);
  for (let count = 1; count <= 4; count++) {
    const layout = layoutPropertiesPanel(1280, 720);
    const width = layout.fields.find((field) => field.property === "width");
    const input = element("editor-property-width");
    assert.equal(input.style["--numeric-top"], `${width.value.y}px`);
    assert.equal(input.style["--numeric-left"], `${width.value.x}px`);
    if (count < 4) key("keydown", "d", { metaKey: true });
  }
  assert.equal(editor.scene.children.length, 4);
  const layers = layoutLayers(1280, 720, 4, 0);
  pointer(
    "pointerdown",
    layers.scroll.viewport.x + 15,
    layers.scroll.viewport.y + 16,
  );
  pointer(
    "pointerup",
    layers.scroll.viewport.x + 15,
    layers.scroll.viewport.y + 16,
  );
  assert.equal(surface.dataset.selectedId, editor.scene.children.at(-1).id);
});

test("point text sizes to explicit lines, preserves native composition and commits each session once", (t) => {
  const { editor, element, key, pointer, surface } = setup(t);
  const textarea = () =>
    descendants(surface).find((child) => child.tagName === "textarea");
  const type = (value) => {
    textarea().value = value;
    emit(textarea(), "input");
  };
  key("keydown", "t");
  pointer("pointerdown", 350, 200);
  pointer("pointerup", 350, 200);
  assert.equal(document.activeElement, textarea());
  type("A");
  emit(textarea(), "compositionstart");
  type("A\t字  \n\nB");
  assert.equal(
    emit(textarea(), "keydown", { key: "Escape" }).defaultPrevented,
    false,
  );
  emit(textarea(), "compositionend", { data: "\t字  \n\nB" });
  const node = editor.scene.children.at(-1);
  assert.equal(node.type, "text");
  assert.deepEqual([node.x, node.y], [350, 200]);
  assert.equal(
    node.width,
    (7 * node.fontSize) / 2,
    "tab stop and trailing spaces count towards selection width",
  );
  assert.equal(node.height, node.fontSize * 0.7 + 2 * (node.fontSize * 1.2));
  emit(textarea(), "keydown", { key: "Enter", ctrlKey: true });
  assert.equal(textarea(), undefined);
  key("keydown", "z", { metaKey: true });
  assert.equal(editor.scene.children.length, 1);
  assert.equal(element("editor-undo").disabled, true);
  key("keydown", "z", { metaKey: true, shiftKey: true });
  assert.deepEqual(editor.scene.children.at(-1), node);

  emit(surface, "dblclick", { clientX: 362, clientY: 211, button: 0 });
  type("temporary");
  emit(textarea(), "keydown", { key: "Escape" });
  assert.deepEqual(editor.scene.children.at(-1), node);
  key("keydown", "Enter");
  type("Changed");
  textarea().blur();
  assert.equal(editor.scene.children.at(-1).text, "Changed");
  key("keydown", "z", { metaKey: true });
  assert.deepEqual(editor.scene.children.at(-1), node);

  key("keydown", "Enter");
  type("");
  textarea().blur();
  assert.equal(editor.scene.children.length, 1);
  key("keydown", "z", { metaKey: true });
  assert.deepEqual(
    editor.scene.children.at(-1),
    node,
    "clearing an existing layer can be undone",
  );
  key("keydown", "t");
  pointer("pointerdown", 500, 400);
  pointer("pointerup", 500, 400);
  textarea().blur();
  assert.equal(editor.scene.children.length, 2);
  assert.equal(
    surface.dataset.selectedId,
    node.id,
    "an empty placement restores the previous selection",
  );
});

test("text decorations inherit nested rounded frame clips without replacing the focused textarea", (t) => {
  installDocumentFace(t);
  const label = {
    type: "text",
    id: "clipped-label",
    text: "Edit",
    x: 0,
    y: 0,
    width: 160,
    height: 100,
    fontSize: 24,
    sizing: "fixed",
    fill: { type: "solid", color: { r: 1, g: 1, b: 1, a: 1 } },
  };
  const inner = {
    type: "frame",
    id: "inner",
    x: 10,
    y: 12,
    width: 80,
    height: 60,
    cornerRadius: 60,
    clipContent: true,
    transform: { a: 0, b: 1, c: -1, d: 0, tx: 130, ty: 0 },
    children: [label],
  };
  const outer = {
    ...inner,
    id: "outer",
    width: 150,
    height: 130,
    cornerRadius: 20,
    transform: { a: 1, b: 0, c: 0, d: 1, tx: 300, ty: 40 },
    children: [inner],
  };
  const { editor, surface, element, key } = setup(t, [outer]);
  emit(
    element("editor-layers").children.find(
      (row) => row.dataset.layerId === label.id,
    ),
    "click",
  );
  key("keydown", "Enter");
  const input = document.activeElement;
  assert.equal(input.tagName, "textarea");
  const decoration = () =>
    editor.overlay.foreground.find((layer) => layer.clipFrames?.length);
  assert.deepEqual(
    decoration().clipFrames.map((clip) => [
      clip.id,
      clip.cornerRadius,
      clip.transform,
    ]),
    [
      ["outer", 20, outer.transform],
      ["inner", 60, { a: 0, b: 1, c: -1, d: 0, tx: 430, ty: 40 }],
    ],
  );
  assert.ok(foregroundRect(editor, "text-selection-0"));
  input.value = "Editing";
  emit(input, "input");
  assert.equal(document.activeElement, input);
  assert.equal(input.parent, surface);
  assert.ok(foregroundRect(editor, "text-caret"));
  emit(input, "keydown", { key: "Enter", metaKey: true });
  assert.equal(decoration(), undefined);
  assert.equal(surface.contains(input), false);
});

test("text inspector edits size and solid fill and restores rectangle controls on selection change", (t) => {
  const { editor, element, key, pointer, surface } = setup(t);
  emit(element("editor-text-tool"), "click");
  pointer("pointerdown", 350, 200);
  pointer("pointerup", 350, 200);
  const input = document.activeElement;
  input.value = "Title";
  emit(input, "input");
  emit(input, "keydown", { key: "Enter", metaKey: true });
  const original = editor.scene.children.at(-1);
  assert.equal(element("editor-property-width").hidden, false);
  assert.equal(element("editor-property-height").hidden, false);
  assert.equal(element("editor-text-sizing-auto-width").checked, true);
  for (const id of [
    "editor-property-cornerRadius",
    "editor-stroke-toggle",
    "editor-shadow-paint",
  ]) {
    assert.equal(element(id).hidden, true);
  }
  const size = element("editor-property-fontSize");
  assert.equal(size.hidden, false);
  size.focus();
  size.value = String(original.fontSize * 2);
  emit(size, "input");
  emit(size, "keydown", { key: "Enter" });
  assert.equal(editor.scene.children.at(-1).width, original.width * 2);
  assert.equal(editor.scene.children.at(-1).height, original.height * 2);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene.children.at(-1), original);
  emit(element("editor-fill-paint"), "click");
  assert.equal(element("editor-paint-picker-linear").hidden, true);
  emit(element("editor-color-picker-swatch-accent"), "click");
  assert.notDeepEqual(editor.scene.children.at(-1).fill, original.fill);
  key("keydown", "Escape");
  assert.deepEqual(editor.scene.children.at(-1).fill, original.fill);
  changeCheckbox(element("editor-fill-toggle"), false);
  assert.equal(editor.scene.children.at(-1).fillEnabled, false);

  pointer("pointerdown", 170, 155, { shiftKey: true });
  pointer("pointerup", 170, 155);
  assert.equal(surface.dataset.selectedCount, "2");
  key("keydown", "d", { metaKey: true });
  assert.deepEqual(
    editor.scene.children.map((node) => node.type),
    ["rect", "text", "rect", "text"],
  );
  assert.equal(editor.scene.children.at(-1).text, "Title");
  key("keydown", "z", { metaKey: true });
  pointer("pointerdown", 500, 400);
  pointer("pointerup", 500, 400);
  pointer("pointerdown", 170, 155);
  pointer("pointerup", 170, 155);
  assert.equal(size.hidden, true);
  assert.equal(element("editor-property-lineHeight").hidden, true);
  assert.equal(element("editor-property-width").hidden, false);
  assert.equal(element("editor-stroke-toggle").hidden, false);
});

test("a selected text layer exposes its own family choices and editable variable weight", (t) => {
  const { editor, surface, pointer, key, element } = setup(t);
  key("keydown", "t");
  pointer("pointerdown", 350, 220);
  pointer("pointerup", 350, 220);
  const textarea = document.activeElement;
  textarea.value = "Title";
  emit(textarea, "input");
  emit(textarea, "keydown", { key: "Enter", ctrlKey: true });
  const family = element("editor-property-fontFamily"),
    weight = element("editor-property-fontWeight");
  const selected = () => editor.scene.children.at(-1);
  assert.equal(family.attributes.get("aria-label"), "Font family");
  assert.equal(family.value, "katagami-sans");
  assert.equal(weight.value, "400");
  assert.deepEqual(
    element("editor-property-fontFamily-listbox").children.map(
      ({ textContent }) => textContent,
    ),
    ["Katagami Sans", "Katagami Serif", "Katagami Mono"],
  );
  surface.clientHeight = 410;
  void editor.overlay;
  family.focus();
  emit(family, "click");
  key("keydown", "ArrowDown");
  key("keydown", "Escape");
  assert.equal(family.value, "katagami-sans");
  emit(family, "click");
  const row = editor.overlay.layers
    .flatMap((layer) => layer.rectangles)
    .find((rect) => rect.id === "editor-property-fontFamily-row-2");
  const x = row.x + row.width / 2,
    y = row.y + row.height / 2;
  pointer("pointerdown", x, y);
  pointer("pointerup", x, y);
  assert.equal(selected().fontFamily, "katagami-mono");
  assert.equal(family.attributes.get("aria-expanded"), "false");
  weight.focus();
  weight.value = "701";
  emit(weight, "input");
  assert.equal(weight.attributes.get("aria-invalid"), "true");
  emit(weight, "keydown", { key: "Escape" });
  assert.equal(weight.value, "400");
  weight.focus();
  weight.value = "583.25";
  emit(weight, "input");
  emit(weight, "keydown", { key: "Enter" });
  assert.equal(weight.value, "583");
  assert.equal(selected().fontWeight, 583.25);
  const layer = element("editor-layers").children.find(
    (entry) => entry.dataset.layerId === "shape",
  );
  emit(layer, "click");
  assert.equal(family.hidden, true);
  assert.equal(weight.hidden, true);
});

test("line height previews, scrubs, and returns to automatic spacing through the text inspector", (t) => {
  const { editor, element, key, pointer, surface } = setup(t);
  key("keydown", "t");
  pointer("pointerdown", 400, 220);
  pointer("pointerup", 400, 220);
  const input = document.activeElement;
  input.value = "A\n\nB";
  emit(input, "input");
  emit(input, "keydown", { key: "Enter", ctrlKey: true });
  const layer = () => editor.scene.children.at(-1);
  const original = layer();
  const field = element("editor-property-lineHeight");
  const font = element("editor-property-fontSize");
  const draft = (field, value) => {
    field.focus();
    field.value = value;
    emit(field, "input");
  };
  const commit = (field) => emit(field, "keydown", { key: "Enter" });
  assert.equal(field.placeholder, "Auto");
  draft(field, "32.5px");
  assert.deepEqual(
    [layer().lineHeight, layer().height, layer().width],
    [32.5, original.fontSize * 0.7 + 65, original.width],
  );
  commit(field);
  assert.equal(field.value, "33");
  assert.ok(
    editor.overlay.layers.some((layer) =>
      layer.labels.some(({ text }) => text === "33 px"),
    ),
  );
  field.focus();
  assert.equal(field.value, "33");
  field.blur();
  assert.equal(layer().lineHeight, 32.5);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(layer(), original);
  key("keydown", "z", { ctrlKey: true, shiftKey: true });
  draft(field, "-2");
  assert.equal(field.attributes.get("aria-invalid"), "true");
  assert.equal(field.matches(":focus-visible"), false);
  const invalidLayer = editor.overlay.layers.find(({ rectangles }) =>
    rectangles.some(({ id }) => id === field.id),
  );
  const invalid = invalidLayer.rectangles.find(({ id }) => id === field.id);
  assert.equal(invalid.shadow, "invalid");
  assert.ok(invalidLayer.clip.width > invalid.width);
  emit(field, "keydown", { key: "Escape" });
  assert.equal(layer().lineHeight, 32.5);
  draft(font, "36");
  commit(font);
  assert.equal(layer().height, 36 * 0.7 + 65);
  draft(field, "");
  commit(field);
  assert.equal(layer().lineHeight, undefined);
  assert.equal(layer().height, 36 * 0.7 + 2 * (36 * 1.2));

  const layout = layoutPropertiesPanel(
    surface.clientWidth,
    surface.clientHeight,
    0,
    "text",
  );
  const { label } = layout.fields.find(
    ({ property }) => property === "lineHeight",
  );
  const x = label.x + label.width / 2,
    y = label.y + label.height / 2;
  pointer("pointerdown", x, y);
  pointer("pointermove", x + 5, y);
  pointer("pointerup", x + 8, y);
  assert.equal(
    layer().lineHeight,
    51.2,
    "scrubbing starts at the resolved automatic spacing",
  );
  assert.equal(field.value, "51");
  key("keydown", "z", { ctrlKey: true });
  assert.equal(layer().lineHeight, undefined);
  draft(field, "43.2");
  commit(field);
  assert.equal(
    layer().lineHeight,
    43.2,
    "an explicit value can match the current automatic spacing",
  );
  draft(field, "Auto");
  commit(field);
  assert.equal(layer().lineHeight, undefined);
  key("keydown", "z", { ctrlKey: true });
  assert.equal(
    layer().lineHeight,
    43.2,
    "the spacing mode is undoable even when the box dimensions match",
  );

  const width = element("editor-property-width"),
    height = element("editor-property-height");
  draft(width, "100");
  commit(width);
  draft(height, "8");
  commit(height);
  draft(field, "4");
  commit(field);
  assert.deepEqual([layer().height, layer().sizing], [8, "fixed"]);
  key("keydown", "Enter");
  assert.equal(document.activeElement.style.lineHeight, "4px");
});

test("outline text editing shares geometry, document history, and IME state inside a clipped transform", (t) => {
  installDocumentFace(t);
  const child = {
    type: "text",
    id: "document-label",
    x: 20,
    y: 30,
    width: 110,
    height: 1,
    text: "Alpha beta gamma",
    fontSize: 22,
    sizing: "auto-height",
  };
  const transform = { a: 0, b: 1, c: -1, d: 0, tx: 660, ty: 210 };
  const frame = {
    type: "frame",
    id: "text-frame",
    x: 0,
    y: 0,
    width: 180,
    height: 125,
    clipContent: true,
    transform,
    children: [child],
  };
  const { editor, element, pointer, key } = setup(t, [frame]);
  const current = () => findNode(editor.scene, child.id);
  const decoration = () =>
    editor.overlay.foreground.find((layer) => layer.clipFrames?.length);
  const press = (input, key, modifiers) =>
    emit(input, "keydown", { key, ...modifiers });
  const insert = (input, data) =>
    emit(input, "beforeinput", { inputType: "insertText", data });
  const layer = element("editor-layers").children.find(
    (row) => row.dataset.layerId === child.id,
  );
  emit(layer, "click");
  key("keydown", "Enter");
  const input = document.activeElement;
  assert.equal(input.attributes.get("aria-label"), "Edit text layer");
  assert.deepEqual(
    [input.selectionStart, input.selectionEnd],
    [0, child.text.length],
  );
  assert.equal(decoration().clipFrames[0].id, frame.id);
  assert.deepEqual(foregroundRect(editor, "text-selection-0").transform, {
    ...transform,
    tx: 630,
    ty: 230,
  });
  const paragraph = layoutOutlineText(current()).paragraph;
  const caret = paragraph.lines[0].carets[2];
  const at = transformPoint(transform, {
    x: child.x + caret.x,
    y: child.y + paragraph.capHeight / 2,
  });
  pointer("pointerdown", at.x, at.y, { pointerType: "mouse" });
  emit(window, "pointerup", {
    pointerId: 1,
    pointerType: "mouse",
    clientX: at.x,
    clientY: at.y,
  });
  assert.deepEqual([input.selectionStart, input.selectionEnd], [2, 2]);
  assert.equal(foregroundRect(editor, "text-caret").x, caret.x);
  assert.equal(foregroundRect(editor, "text-caret").width, 1.5);
  press(input, "ArrowLeft", { shiftKey: true, altKey: true });
  assert.deepEqual(
    [input.selectionStart, input.selectionEnd, input.selectionDirection],
    [0, 2, "backward"],
  );
  insert(input, "🌏");
  assert.equal(layoutOutlineText(current()).paragraph.missingCount, 1);
  press(input, "z", { metaKey: true });
  assert.equal(current().text, child.text);
  assert.equal(input.selectionDirection, "backward");

  emit(input, "compositionstart");
  input.value = "épha beta gamma";
  input.setSelectionRange(1, 1, "forward");
  emit(input, "input", {
    inputType: "insertCompositionText",
    data: "é",
    isComposing: true,
  });
  assert.equal(current().text, "épha beta gamma");
  assert.equal(foregroundRect(editor, "text-preedit-0").height, 1.5);
  emit(input, "compositionend", { data: "" });
  assert.equal(current().text, child.text);
  assert.deepEqual([input.selectionStart, input.selectionEnd], [0, 2]);
  insert(input, "Ox");
  press(input, "Enter", { ctrlKey: true });
  assert.equal(current().text, "Oxpha beta gamma");
  assert.equal(current().height, layoutOutlineText(current()).height);
  key("keydown", "z", { metaKey: true });
  assert.equal(current().text, child.text);
});

test("picking and dragging zoomed text respects a rectangle above it", (t) => {
  const { editor, key, pointer, surface, wheel } = setup(t);
  key("keydown", "t");
  pointer("pointerdown", 450, 130);
  pointer("pointerup", 450, 130);
  const input = document.activeElement;
  input.value = "Layer order";
  emit(input, "input");
  emit(input, "keydown", { key: "Enter", ctrlKey: true });
  const textId = editor.scene.children.at(-1).id;
  key("keydown", "r");
  pointer("pointerdown", 515, 110);
  pointer("pointerup", 600, 195);
  const topId = editor.scene.children.at(-1).id;
  key("keydown", "Escape");
  wheel(450, 130, { ctrlKey: true, deltaY: -220 });
  const position = (x, y) => [
    editor.camera.x + x * editor.camera.zoom,
    editor.camera.y + y * editor.camera.zoom,
  ];
  pointer("pointerdown", ...position(540, 145));
  pointer("pointerup", ...position(540, 145));
  assert.equal(surface.dataset.selectedId, topId);
  key("keydown", "Escape");
  const text = editor.scene.children[1];
  const middleY = text.y + text.height / 2;
  pointer("pointerdown", ...position(470, middleY));
  pointer("pointerup", ...position(470, middleY));
  assert.equal(surface.dataset.selectedId, textId);
  pointer("pointerdown", ...position(470, middleY));
  pointer("pointerup", ...position(495, middleY + 20), { altKey: true });
  const transform = editor.scene.children[1].transform;
  assert.ok(
    Math.abs(transform.tx - 25) < 1e-9 && Math.abs(transform.ty - 20) < 1e-9,
  );
  key("keydown", "z", { metaKey: true });
  assert.equal(editor.scene.children[1].transform, undefined);
});

test("dragging the text tool previews a fixed box and groups placement and typing in history", (t) => {
  const { editor, element, key, pointer, surface } = setup(t);
  const last = () => editor.scene.children.at(-1);
  key("keydown", "t");
  pointer("pointerdown", 600, 400);
  pointer("pointermove", 480, 378);
  assert.deepEqual(
    [last().sizing, last().x, last().y, last().width, last().height],
    ["fixed", 480, 378, 120, 22],
  );
  assert.equal(
    descendants(surface).some((child) => child.tagName === "textarea"),
    false,
  );
  key("keydown", "Escape");
  assert.equal(editor.scene.children.length, 1);
  assert.equal(element("editor-undo").disabled, true);

  key("keydown", "t");
  pointer("pointerdown", 600, 400);
  pointer("pointerup", 480, 378);
  const input = document.activeElement;
  assert.equal(input.tagName, "textarea");
  assert.equal(input.wrap, "off");
  input.value = "One\nTwo\nThree";
  emit(input, "input");
  emit(input, "keydown", { key: "Enter", metaKey: true });
  assert.deepEqual([last().width, last().height], [120, 22]);
  key("keydown", "z", { metaKey: true });
  assert.equal(editor.scene.children.length, 1);
  assert.equal(element("editor-undo").disabled, true);
  key("keydown", "z", { metaKey: true, shiftKey: true });
  assert.equal(last().text, "One\nTwo\nThree");
  assert.equal(last().sizing, "fixed");
  key("keydown", "Escape");
  pointer("pointerdown", 490, 450);
  pointer("pointerup", 490, 450);
  assert.equal(
    surface.dataset.selectedId,
    last().id,
    "visible overflow can be selected outside the box",
  );

  key("keydown", "t");
  pointer("pointerdown", 700, 220);
  pointer("pointerup", 640, 190);
  document.activeElement.blur();
  assert.deepEqual(
    [last().sizing, last().width, last().height, last().text],
    ["fixed", 60, 30, ""],
  );
  key("keydown", "z", { ctrlKey: true });
  assert.equal(
    editor.scene.children.length,
    2,
    "an intentionally drawn empty box is one undo step",
  );
});

test("handles, sizing buttons and dimension fields share text box modes and undo", (t) => {
  const { editor, element, key, pointer, surface } = setup(t);
  const last = () => editor.scene.children.at(-1);
  key("keydown", "t");
  pointer("pointerdown", 400, 160);
  pointer("pointerup", 401, 160);
  const input = document.activeElement;
  input.value = "Box";
  emit(input, "input");
  emit(input, "keydown", { key: "Enter", ctrlKey: true });
  const original = last();
  assert.equal(original.sizing, "auto-width");
  const mid = original.y + original.height / 2;
  const right = original.x + original.width;
  pointer("pointermove", right, mid, { buttons: 0 });
  const widthCursor = surface.style.cursor;
  pointer("pointermove", right + 2, mid, { buttons: 0 });
  assert.equal(
    surface.style.cursor,
    widthCursor,
    "both halves of the visible side handle resize the width",
  );
  pointer("pointerdown", right + 2, mid);
  pointer("pointerup", 502, mid, { altKey: true });
  assert.deepEqual(
    [last().sizing, last().width, last().height],
    ["auto-height", 100, original.height],
  );
  assert.equal(element("editor-text-sizing-auto-height").checked, true);
  const choose = (mode) => {
    const { bounds } = layoutPropertiesPanel(
      surface.clientWidth,
      surface.clientHeight,
      0,
      "text",
    ).sizing.find((item) => item.mode === mode);
    const x = bounds.x + bounds.width / 2,
      y = bounds.y + bounds.height / 2;
    pointer("pointerdown", x, y);
    pointer("pointerup", x, y);
  };
  choose("fixed");
  assert.equal(last().sizing, "fixed");
  key("keydown", "z", { ctrlKey: true });
  assert.equal(
    last().sizing,
    "auto-height",
    "a mode change is undoable even with identical dimensions",
  );
  const height = element("editor-property-height");
  height.focus();
  height.value = "14";
  emit(height, "input");
  emit(height, "keydown", { key: "Enter" });
  assert.deepEqual(
    [last().sizing, last().width, last().height],
    ["fixed", 100, 14],
  );
  pointer("pointerdown", 400, 160);
  pointer("pointerup", 380, 150, { altKey: true });
  assert.deepEqual(
    [last().x, last().y, last().width, last().height, last().fontSize],
    [380, 150, 120, 24, original.fontSize],
  );
  choose("auto-height");
  assert.deepEqual([last().width, last().height], [120, original.height]);
  choose("auto-width");
  assert.deepEqual(
    [last().width, last().height],
    [original.width, original.height],
  );
  const width = element("editor-property-width");
  width.focus();
  width.value = "145";
  emit(width, "input");
  emit(width, "keydown", { key: "Enter" });
  assert.deepEqual(
    [last().sizing, last().width, last().fontSize],
    ["auto-height", 145, original.fontSize],
  );
});

test("nested layer selection resolves canvas outlines and inspector edits through its parent", (t) => {
  const child = {
    type: "rect",
    id: "nested-child",
    x: 10,
    y: 20,
    width: 40,
    height: 30,
  };
  const parent = {
    type: "frame",
    id: "parent-frame",
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    transform: { a: 0, b: 1, c: -1, d: 0, tx: 500, ty: 100 },
    children: [child],
  };
  const { editor, element, surface, key } = setup(t, [parent]);
  const select = (id) =>
    emit(
      element("editor-layers").children.find(
        (row) => row.dataset.layerId === id,
      ),
      "click",
    );
  select(child.id);
  assert.deepEqual(outlineOrigins(editor, child.id), [
    { x: 480, y: 110 },
    { x: 480, y: 150 },
    { x: 450, y: 150 },
    { x: 450, y: 110 },
  ]);
  assert.equal(element("editor-property-x").value, "480");
  assert.equal(element("editor-property-y").value, "110");
  assert.equal(element("editor-property-rotation").value, "90");
  const x = element("editor-property-x");
  x.focus();
  x.value = "500";
  emit(x, "input");
  emit(x, "keydown", { key: "Enter" });
  assert.equal(editor.scene.children[0].children[0].transform.ty, -20);
  assert.deepEqual(outlineOrigins(editor, child.id), [
    { x: 500, y: 110 },
    { x: 500, y: 150 },
    { x: 470, y: 150 },
    { x: 470, y: 110 },
  ]);
  key("keydown", "z", { metaKey: true });
  assert.deepEqual(editor.scene.children[0].children[0], child);

  select(parent.id);
  emit(
    element("editor-layers").children.find(
      (row) => row.dataset.layerId === child.id,
    ),
    "click",
    { metaKey: true },
  );
  assert.equal(
    surface.dataset.selectedId,
    parent.id,
    "a selected descendant is covered by its selected frame",
  );
  assert.equal(surface.dataset.selectedCount, "1");
  for (const id of [
    "editor-fill-toggle",
    "editor-fill-paint",
    "editor-stroke-toggle",
    "editor-shadow-toggle",
  ]) {
    assert.equal(
      element(id).hidden,
      false,
      `${id} is available for the selected frame`,
    );
  }
  const beforeChild = structuredClone(editor.scene.children[0].children[0]);
  const width = element("editor-property-width");
  width.focus();
  width.value = "150";
  emit(width, "input");
  emit(width, "keydown", { key: "Enter" });
  assert.equal(editor.scene.children[0].width, 150);
  assert.deepEqual(
    editor.scene.children[0].children[0],
    beforeChild,
    "frame dimensions do not resize contents",
  );
});

test("a frame remembers its radius and records one history step for each checkbox or label activation", (t) => {
  const { editor, surface, pointer, select, element, key } = treeFixture(t);
  select("frame");
  const frame = () => editor.scene.children.find((node) => node.id === "frame");
  const radius = element("editor-property-cornerRadius");
  const clip = element("editor-frame-clip-content");
  assert.equal(clip.type, "checkbox");
  assert.equal(clip.parent.tagName, "label");
  assert.equal(clip.parent.textContent, "Clip content");
  assert.equal(clip.checked, false);
  radius.focus();
  radius.value = "18";
  emit(radius, "input");
  emit(radius, "keydown", { key: "Enter" });
  assert.equal(frame().cornerRadius, 18);
  assert.equal(frame().clipContent, undefined);

  clip.focus();
  function checkbox(checked) {
    const layers = editor.overlay.layers;
    const box = layers
      .flatMap((layer) => layer.rectangles)
      .find((rect) => rect.id === "ui-frame-clip-content");
    assert.ok(
      box && box.width > 0,
      "the inspector paints the checkbox in both states",
    );
    assert.equal(box.width, box.height);
    assert.ok(
      box.fill?.color.a > 0 || box.stroke?.paint.color.a > 0,
      "the indicator remains visible even when unchecked",
    );
    const label = layers
      .flatMap((layer) => layer.labels)
      .find((item) => item.text === "Clip content");
    assert.ok(label.x > box.x + box.width);
    assert.ok(label.y >= box.y && label.y <= box.y + box.height);
    const check = layers
      .flatMap((layer) => layer.icons)
      .find(
        (icon) =>
          icon.source === iconCatalog.check &&
          icon.x >= box.x &&
          icon.x + icon.width <= box.x + box.width &&
          icon.y >= box.y &&
          icon.y + icon.height <= box.y + box.height,
      );
    assert.equal(!!check, checked);
    assert.equal(clip.checked, checked);
    return { box, label };
  }
  const { box } = checkbox(false);
  const click = (x, y) => {
    pointer("pointerdown", x, y);
    pointer("pointerup", x, y);
  };
  surface.focus();
  click(box.x + box.width / 2, box.y + box.height / 2);
  assert.equal(frame().clipContent, true);
  assert.equal(document.activeElement, clip);
  const { label } = checkbox(true);
  surface.focus();
  click(label.x + 3, label.y);
  assert.equal(frame().clipContent, false);
  assert.equal(document.activeElement, clip);
  checkbox(false);
  clip.checked = true;
  emit(clip, "change");
  assert.equal(frame().clipContent, true);
  checkbox(true);
  assert.equal(frame().cornerRadius, 18);
  key("keydown", "z", { metaKey: true });
  checkbox(false);
  key("keydown", "z", { metaKey: true });
  checkbox(true);
  key("keydown", "z", { metaKey: true });
  assert.equal(frame().clipContent, undefined);
  checkbox(false);
  key("keydown", "z", { metaKey: true });
  assert.equal(frame().cornerRadius, undefined);
  key("keydown", "z", { metaKey: true, shiftKey: true });
  assert.equal(frame().cornerRadius, 18);
  select("a");
  assert.equal(clip.hidden, true);
  assert.equal(clip.disabled, true);
});

test("frame layout choices, gap edits and child sizing reflow the canvas and undo together with their geometry", (t) => {
  const first = {
    type: "rect",
    id: "first-stack-child",
    x: 12,
    y: 15,
    width: 20,
    height: 10,
  };
  const last = { ...first, id: "last-stack-child", x: 50 };
  const frame = {
    type: "frame",
    id: "test-stack",
    x: 100,
    y: 100,
    width: 120,
    height: 80,
    children: [first, last],
  };
  const { editor, element, key, pointer } = setup(t, [frame]);
  const root = () => editor.scene.children[0];
  const select = (id) =>
    emit(
      element("editor-layers").children.find(
        (row) => row.dataset.layerId === id,
      ),
      "click",
    );
  const choose = (choice) => {
    const radio = element(`editor-layout-${choice}`);
    assert.equal(radio.disabled, false, choice);
    radio.checked = true;
    emit(radio, "change");
  };
  const edit = (property, value) => {
    const field = element(`editor-property-${property}`);
    assert.equal(field.disabled, false, property);
    field.focus();
    field.value = String(value);
    emit(field, "input");
    emit(field, "keydown", { key: "Enter" });
  };
  const origins = () =>
    root().children.map((child) => getRectCorners(child).nw);

  select(frame.id);
  const layers = () => editor.overlay.layers;
  const rect = (id) =>
    layers()
      .flatMap(({ rectangles }) => rectangles)
      .find((item) => item.id === id);
  assert.equal(element("editor-layout-free").checked, true);
  assert.equal(element("editor-layout-align").hidden, true);
  assert.deepEqual(
    rect("editor-layout-flow-background").fill.color,
    themeColor("field-background"),
  );
  const row = rect("editor-layout-row");
  assert.equal(row.width, row.height);
  const x = row.x + row.width / 2,
    y = row.y + row.height / 2;
  pointer("pointermove", x, y, { buttons: 0 });
  const tooltip = layers()
    .flatMap(({ tooltipTargets }) => tooltipTargets ?? [])
    .find(({ id }) => id === row.id);
  assert.equal(tooltip.hovered, true);
  assert.equal(tooltip.label, "Horizontal flow");
  pointer("pointerdown", x, y);
  pointer("pointerup", x, y);
  assert.equal(root().layout.direction, "row");
  assert.equal(element("editor-layout-row").checked, true);
  assert.equal(element("editor-layout-align").hidden, false);
  const layoutIcons = () =>
    editor.overlay.layers.flatMap(({ icons }) =>
      icons.map(({ source }) => source),
    );
  assert.ok(layoutIcons().includes(iconCatalog["stretch-vertical"]));
  assert.ok(layoutIcons().includes(iconCatalog["square-padding-horizontal"]));
  assert.ok(layoutIcons().includes(iconCatalog["square-padding-vertical"]));
  assert.ok(layoutIcons().includes(iconCatalog["gap-horizontal"]));
  edit("gap", 5);
  edit("paddingX", 5);
  choose("center");
  assert.deepEqual(origins(), [
    { x: 105, y: 135 },
    { x: 130, y: 135 },
  ]);

  select(first.id);
  assert.equal(element("editor-property-x").disabled, true);
  const fill = element("editor-layout-fill");
  fill.checked = true;
  emit(fill, "change");
  assert.equal(root().children[0].width, 85);
  assert.equal(origins()[1].x, 195);
  assert.equal(element("editor-property-width").disabled, true);
  assert.equal(element("editor-property-height").disabled, false);
  key("keydown", "ArrowRight");
  assert.equal(origins()[0].x, 105);

  select(frame.id);
  edit("width", 100);
  assert.equal(root().children[0].width, 65);
  assert.equal(origins()[1].x, 175);
  key("keydown", "z", { metaKey: true });
  assert.equal(root().width, 120);
  assert.equal(root().children[0].width, 85);

  choose("column");
  assert.ok(layoutIcons().includes(iconCatalog["stretch-horizontal"]));
  assert.ok(layoutIcons().includes(iconCatalog["gap-vertical"]));
  assert.ok(!layoutIcons().includes(iconCatalog["gap-horizontal"]));
  assert.equal(root().children[0].height, 65);
  assert.equal(origins()[1].y, 170);
  const stacked = origins();
  choose("free");
  assert.equal(element("editor-layout-align").hidden, true);
  assert.deepEqual(origins(), stacked);
  const free = element("editor-layout-free");
  free.focus();
  const undo = Object.assign(new Event("keydown", { cancelable: true }), {
    key: "z",
    metaKey: true,
  });
  Object.defineProperty(undo, "target", { value: free });
  window.dispatchEvent(undo);
  assert.equal(root().layout.direction, "column");
  assert.deepEqual(origins(), stacked);

  select(first.id);
  key("keydown", "]", { metaKey: true });
  assert.deepEqual(
    root().children.map(({ id }) => id),
    [last.id, first.id],
  );
  assert.deepEqual(
    origins().map(({ y }) => y),
    [100, 115],
  );
});

test("Hug contents sizes a column, locks height, and switches back to Fixed at its current size", (t) => {
  const shapes = [
    { id: "first", type: "rect", x: 0, y: 0, width: 80, height: 30 },
    { id: "second", type: "rect", x: 0, y: 0, width: 50, height: 20 },
  ];
  const stack = {
    ...reparentFrame("stack", shapes),
    layout: { direction: "column", paddingY: 6, gap: 8 },
  };
  const { editor, element, select, key, overlayRect, pointer } = treeFixture(
    t,
    [stack],
  );
  const frame = () => editor.scene.children[0];
  select(stack.id);
  const hug = overlayRect("ui-stack-hug");
  assert.ok(hug);
  const point = [hug.x + hug.width / 2, hug.y + hug.height / 2];
  pointer("pointerdown", ...point);
  pointer("pointerup", ...point);
  assert.equal(frame().layout.mainSize, "hug");
  assert.equal(frame().height, 70);
  assert.deepEqual(getRectCorners(frame()).nw, { x: 200, y: 100 });
  assert.equal(element("editor-property-height").disabled, true);
  assert.equal(element("editor-property-width").disabled, false);
  const handles = editor.overlay.foreground
    .flatMap(({ rectangles }) => rectangles)
    .map(({ id }) => id);
  assert.ok(!handles.includes("resize-handle-s"));
  assert.ok(handles.includes("resize-handle-e"));
  select(shapes[0].id);
  assert.equal(element("editor-layout-fill").disabled, true);
  const height = element("editor-property-height");
  height.focus();
  height.value = "60";
  emit(height, "input");
  emit(height, "keydown", { key: "Enter" });
  assert.equal(frame().height, 100);
  select(stack.id);
  const fixed = element("editor-layout-size-fixed");
  fixed.checked = true;
  emit(fixed, "change");
  assert.equal(frame().height, 100);
  assert.equal(element("editor-property-height").disabled, false);
  key("keydown", "z", { metaKey: true });
  assert.equal(frame().layout.mainSize, "hug");
  assert.equal(frame().height, 100);
});

test("Stretch in a column owns component widths without changing their heights", (t) => {
  const select = {
    id: "size",
    type: "component",
    component: "select",
    version: 1,
    x: 0,
    y: 0,
    width: 160,
    height: 32,
    props: { label: "Size", options: [] },
  };
  const checkbox = {
    id: "updates",
    type: "component",
    component: "checkbox",
    version: 1,
    x: 0,
    y: 0,
    width: 120,
    height: 28,
    props: { label: "Send updates" },
  };
  const frame = {
    id: "form",
    type: "frame",
    x: 0,
    y: 0,
    width: 240,
    height: 144,
    layout: { direction: "column", paddingX: 12, paddingY: 8, gap: 6 },
    children: [select, checkbox],
  };
  const { editor, element, key } = setup(t, [frame]);
  const selectLayer = (id) =>
    emit(
      element("editor-layers").children.find(
        (row) => row.dataset.layerId === id,
      ),
      "click",
    );
  const choose = (choice) => {
    const input = element(`editor-layout-${choice}`);
    input.checked = true;
    emit(input, "change");
  };
  const sizes = () =>
    editor.scene.children[0].children.map(({ width, height }) => [
      width,
      height,
    ]);
  selectLayer(frame.id);
  choose("stretch");
  assert.deepEqual(sizes(), [
    [216, 32],
    [216, 20],
  ]);
  assert.deepEqual(
    editor.scene.children[0].children.map((child) => getRectCorners(child).nw),
    [
      { x: 12, y: 8 },
      { x: 12, y: 46 },
    ],
  );
  selectLayer(select.id);
  assert.equal(element("editor-property-width").disabled, true);
  assert.equal(element("editor-property-height").disabled, true);

  selectLayer(frame.id);
  const width = element("editor-property-width");
  width.focus();
  width.value = "300";
  emit(width, "input");
  emit(width, "keydown", { key: "Enter" });
  assert.deepEqual(sizes(), [
    [276, 32],
    [276, 20],
  ]);
  key("keydown", "z", { metaKey: true });
  assert.deepEqual(sizes(), [
    [216, 32],
    [216, 20],
  ]);
  key("keydown", "z", { metaKey: true });
  assert.deepEqual(sizes(), [
    [160, 32],
    [120, 20],
  ]);
  choose("row");
  choose("stretch");
  assert.deepEqual(sizes(), [
    [160, 32],
    [120, 20],
  ]);
});

for (const direction of ["row", "column"]) {
  test(`Layers follows the visual order of a ${direction} stack and dragging up moves a child earlier`, (t) => {
    const nested = reparentFrame("nested", orderingShapes("xy"));
    const stack = {
      ...reparentFrame("stack", [
        orderingShapes("a")[0],
        nested,
        orderingShapes("b")[0],
      ]),
      layout: { direction, gap: 6 },
    };
    const { editor, ids, bounds, point, pointer, key, overlayRect } =
      treeFixture(t, [stack]);
    const axis = direction === "row" ? "x" : "y";
    const position = (id) => worldGeometry(editor.scene).get(id).nw[axis];
    assert.ok(
      position("a") < position("nested") && position("nested") < position("b"),
    );
    assert.deepEqual(ids(), ["stack", "a", "nested", "y", "x", "b"]);

    const target = [point("a")[0], bounds("a").y + 1];
    pointer("pointerdown", ...point("b"));
    pointer("pointermove", ...target);
    assert.ok(overlayRect("ui-layer-insertion"));
    pointer("pointerup", ...target);
    assert.deepEqual(ids(), ["stack", "b", "a", "nested", "y", "x"]);
    assert.ok(position("b") < position("a"));
    key("keydown", "z", { metaKey: true });
    assert.deepEqual(ids(), ["stack", "a", "nested", "y", "x", "b"]);
    assert.ok(position("a") < position("b"));

    const afterSubtree = [
      point("nested")[0],
      bounds("nested").y + bounds("nested").height - 1,
    ];
    pointer("pointerdown", ...point("a"));
    pointer("pointermove", ...afterSubtree);
    pointer("pointerup", ...afterSubtree);
    assert.deepEqual(ids(), ["stack", "nested", "y", "x", "a", "b"]);
    assert.ok(
      position("nested") < position("a") && position("a") < position("b"),
    );
  });
}

test("Afterglow lists its cover, note, tracks and footer in canvas order", (t) => {
  const { editor, ids } = treeFixture(t, afterglow.children, {
    initialCollapsedFrameIds: AFTERGLOW_COLLAPSED_FRAMES,
  });
  const sectionIds = [
    "album-artwork",
    "album-note",
    "track-list",
    "album-footer",
  ];
  assert.deepEqual(
    ids().filter((id) => sectionIds.includes(id)),
    sectionIds,
  );
  const corners = worldGeometry(editor.scene);
  const topEdges = sectionIds.map((id) => corners.get(id).nw.y);
  assert.ok(
    topEdges.every((y, index) => index === 0 || y > topEdges[index - 1]),
  );
});

test("frame stroke and shadow edits round trip in history independently of children", (t) => {
  const { editor, element, key, select } = treeFixture(t);
  select("frame");
  const frame = () => findNode(editor.scene, "frame");
  const children = structuredClone(frame().children);
  const focus = (id) => {
    const input = element(id);
    input.focus();
    return input;
  };
  changeCheckbox(focus("editor-stroke-toggle"), true);
  const width = focus("editor-stroke-width");
  width.value = "6";
  emit(width, "input");
  emit(width, "keydown", { key: "Enter" });
  emit(focus("editor-stroke-paint"), "click");
  emit(element("editor-paint-picker-linear"), "click");
  emit(element("editor-color-picker-done"), "click");
  assert.equal(frame().stroke.width, 6);
  assert.equal(frame().stroke.paint.type, "linear-gradient");
  assert.equal(frame().fill, undefined);
  changeCheckbox(focus("editor-shadow-toggle"), true);
  const blur = focus("editor-shadow-blur");
  blur.value = "20";
  emit(blur, "input");
  assert.equal(frame().dropShadow.blur, 20);
  emit(blur, "keydown", { key: "Escape" });
  assert.equal(frame().dropShadow.blur, 12);
  key("keydown", "z", { metaKey: true });
  assert.equal(frame().dropShadow, undefined);
  key("keydown", "z", { metaKey: true });
  assert.equal(frame().stroke.paint.type, "solid");
  assert.equal(frame().stroke.width, 6);
  key("keydown", "z", { metaKey: true, shiftKey: true });
  assert.equal(frame().stroke.paint.type, "linear-gradient");
  assert.deepEqual(frame().children, children);
});

test("nested text editing places the native input in world coordinates and retains its parent", (t) => {
  const text = {
    type: "text",
    id: "nested-text",
    text: "Nested",
    fontSize: 20,
    x: 10,
    y: 20,
    width: 60,
    height: 14,
    fill: { type: "solid", color: { r: 1, g: 1, b: 1, a: 1 } },
  };
  const parent = {
    type: "frame",
    id: "text-frame",
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    transform: { a: 0, b: 1, c: -1, d: 0, tx: 500, ty: 100 },
    children: [text],
  };
  const { editor, element, key } = setup(t, [parent]);
  emit(
    element("editor-layers").children.find(
      (row) => row.dataset.layerId === text.id,
    ),
    "click",
  );
  key("keydown", "Enter");
  const input = document.activeElement;
  assert.equal(input.tagName, "textarea");
  assert.equal(input.style.transform, "matrix(0, 1, -1, 0, 480, 110)");
  input.value = "Edited";
  emit(input, "input");
  emit(input, "keydown", { key: "Enter", metaKey: true });
  assert.equal(editor.scene.children.length, 1);
  assert.equal(editor.scene.children[0].children[0].text, "Edited");
  assert.deepEqual(editor.scene.children[0].children[0].transform, {
    a: 1,
    b: 0,
    c: 0,
    d: 1,
    tx: 0,
    ty: 0,
  });
  key("keydown", "z", { metaKey: true });
  assert.equal(editor.scene.children[0].children[0].text, "Nested");
});

test("dropping onto an expanded frame previews parenting then commits one reversible structural edit", (t) => {
  const { editor, pointer, point, select, overlayRect, surface, element, key } =
    treeFixture(t);
  select("z");
  const before = structuredClone(editor.scene);
  const geometry = worldGeometry(editor.scene);
  const camera = { ...editor.camera };
  const target = point("frame");
  pointer("pointerdown", ...point("x"));
  pointer("pointermove", ...target);
  assert.ok(
    overlayRect("ui-layer-parent-target"),
    "the frame itself is highlighted as the destination",
  );
  assert.equal(
    overlayRect("ui-layer-insertion"),
    undefined,
    "parenting uses a distinct cue from a sibling insertion",
  );
  assert.deepEqual(
    editor.scene,
    before,
    "hovering does not reparent the canvas artwork",
  );
  assert.equal(
    surface.dataset.selectedId,
    "z",
    "hovering retains the pre-drag selection",
  );
  pointer("pointerup", ...target);
  assert.deepEqual(
    editor.scene.children.map((node) => node.id),
    ["frame", "z"],
  );
  assert.deepEqual(
    findNode(editor.scene, "frame").children.map((node) => node.id),
    ["a", "b", "c", "x"],
  );
  assert.equal(surface.dataset.selectedId, "x");
  assertWorldGeometry(editor.scene, geometry);
  assert.deepEqual(editor.camera, camera);
  assert.equal(surface.hasPointerCapture(1), false);
  assert.equal(overlayRect("ui-layer-parent-target"), undefined);
  key("keydown", "z", { metaKey: true });
  assert.deepEqual(editor.scene, before);
  assert.equal(surface.dataset.selectedId, "z");
  assert.equal(
    element("editor-undo").disabled,
    true,
    "the drop has exactly one undo step",
  );
  key("keydown", "z", { metaKey: true, shiftKey: true });
  assert.deepEqual(
    findNode(editor.scene, "frame").children.map((node) => node.id),
    ["a", "b", "c", "x"],
  );
  assertWorldGeometry(editor.scene, geometry);
});

test("a collapsed frame opens only on a successful drop and reveals an already selected moved layer", (t) => {
  const {
    editor,
    pointer,
    point,
    row,
    ids,
    select,
    overlayRect,
    surface,
    key,
    element,
  } = treeFixture(t);
  select("x");
  emit(row("frame"), "keydown", { key: "ArrowLeft" });
  const before = structuredClone(editor.scene);
  let target = point("frame");
  pointer("pointerdown", ...point("x"));
  pointer("pointermove", ...target);
  assert.ok(overlayRect("ui-layer-parent-target"));
  assert.equal(row("frame").attributes.get("aria-expanded"), "false");
  key("keydown", "Escape");
  pointer("pointerup", ...target);
  assert.equal(
    row("frame").attributes.get("aria-expanded"),
    "false",
    "cancel leaves expansion state intact",
  );
  assert.deepEqual(editor.scene, before);
  assert.equal(surface.dataset.selectedId, "x");
  assert.equal(element("editor-undo").disabled, true);
  target = point("frame");
  pointer("pointerdown", ...point("x"));
  pointer("pointermove", ...target);
  pointer("pointerup", ...target);
  assert.equal(row("frame").attributes.get("aria-expanded"), "true");
  assert.deepEqual(ids(), ["z", "frame", "x", "c", "b", "a"]);
  assert.equal(row("x").attributes.get("aria-level"), "2");
  assert.equal(
    surface.dataset.selectedId,
    "x",
    "unchanged selection still gets revealed in its new parent",
  );
  assert.equal(
    row("x").tabIndex,
    0,
    "keyboard entry remains on the moved selected layer after expanding its new parent",
  );
});

test("an empty transformed frame accepts a layer while preserving all canvas corners", (t) => {
  const leaf = {
    ...orderingShapes("a")[0],
    transform: { a: 0.8, b: 0.6, c: -0.3, d: 1.2, tx: 18, ty: 42 },
  };
  const parent = reparentFrame("destination", [], {
    a: -1.5,
    b: 0.4,
    c: 0.3,
    d: 2,
    tx: 520,
    ty: 80,
  });
  const { editor, pointer, point, row, surface } = treeFixture(t, [
    leaf,
    parent,
  ]);
  const geometry = worldGeometry(editor.scene);
  const target = point("destination");
  pointer("pointerdown", ...point("a"));
  pointer("pointermove", ...target);
  pointer("pointerup", ...target);
  assert.deepEqual(
    editor.scene.children.map((node) => node.id),
    ["destination"],
  );
  assert.deepEqual(
    findNode(editor.scene, "destination").children.map((node) => node.id),
    ["a"],
  );
  assert.equal(row("a").attributes.get("aria-level"), "2");
  assert.equal(surface.dataset.selectedId, "a");
  assertWorldGeometry(editor.scene, geometry);
});

test("moving between transformed frames preserves canvas geometry and retains the empty source frame", (t) => {
  const source = reparentFrame("source", orderingShapes("a"), {
    a: 0,
    b: 1,
    c: -1,
    d: 0,
    tx: 520,
    ty: 80,
  });
  const destination = reparentFrame("destination", orderingShapes("b"), {
    a: -2,
    b: 0.4,
    c: 0.2,
    d: 0.8,
    tx: 250,
    ty: 230,
  });
  const { editor, pointer, point, key, element } = treeFixture(t, [
    source,
    destination,
  ]);
  const before = structuredClone(editor.scene);
  const geometry = worldGeometry(editor.scene);
  const target = point("destination");
  pointer("pointerdown", ...point("a"));
  pointer("pointermove", ...target);
  pointer("pointerup", ...target);
  assert.deepEqual(
    editor.scene.children.map((node) => node.id),
    ["source", "destination"],
  );
  assert.deepEqual(findNode(editor.scene, "source").children, []);
  assert.deepEqual(
    findNode(editor.scene, "destination").children.map((node) => node.id),
    ["b", "a"],
  );
  assertWorldGeometry(editor.scene, geometry);
  key("keydown", "z", { metaKey: true });
  assert.deepEqual(editor.scene, before);
  assert.equal(element("editor-undo").disabled, true);
});

test("mixed-parent selections move together in their painter order rather than click order", (t) => {
  const children = [
    reparentFrame("source-a", orderingShapes("a")),
    reparentFrame("source-b", orderingShapes("b")),
    reparentFrame("destination", []),
  ];
  const { editor, pointer, point, select, surface, key } = treeFixture(
    t,
    children,
  );
  const before = structuredClone(editor.scene);
  const geometry = worldGeometry(editor.scene);
  select("b");
  select("a", { metaKey: true });
  const target = point("destination");
  pointer("pointerdown", ...point("a"));
  pointer("pointermove", ...target);
  pointer("pointerup", ...target);
  assert.deepEqual(
    findNode(editor.scene, "destination").children.map((node) => node.id),
    ["a", "b"],
  );
  assert.deepEqual(findNode(editor.scene, "source-a").children, []);
  assert.deepEqual(findNode(editor.scene, "source-b").children, []);
  assert.deepEqual(JSON.parse(surface.dataset.selectedIds), ["a", "b"]);
  assertWorldGeometry(editor.scene, geometry);
  key("keydown", "z", { metaKey: true });
  assert.deepEqual(editor.scene, before);
  assert.deepEqual(JSON.parse(surface.dataset.selectedIds), ["a", "b"]);
});

test("dragging a selected descendant with its selected ancestor reparents the complete subtree once", (t) => {
  const source = reparentFrame("source", [
    reparentFrame("inner", orderingShapes("a")),
  ]);
  const { editor, pointer, point, select, surface, row } = treeFixture(t, [
    source,
    reparentFrame("destination", []),
  ]);
  const geometry = worldGeometry(editor.scene);
  select("source");
  select("a", { metaKey: true });
  const target = point("destination");
  pointer("pointerdown", ...point("a"));
  pointer("pointermove", ...target);
  pointer("pointerup", ...target);
  assert.deepEqual(
    editor.scene.children.map((node) => node.id),
    ["destination"],
  );
  assert.deepEqual(
    findNode(editor.scene, "destination").children.map((node) => node.id),
    ["source"],
  );
  assert.deepEqual(
    findNode(editor.scene, "source").children.map((node) => node.id),
    ["inner"],
  );
  assert.deepEqual(
    findNode(editor.scene, "inner").children.map((node) => node.id),
    ["a"],
  );
  assert.equal(
    resolveScene(editor.scene).length,
    4,
    "descendants are not duplicated",
  );
  assert.equal(surface.dataset.selectedId, "source");
  assert.equal(row("source").attributes.get("aria-level"), "2");
  assertWorldGeometry(editor.scene, geometry);
});

test("self, descendant, and singular-parent drop targets are rejected without consuming history", (t) => {
  const source = reparentFrame("source", [
    reparentFrame("inner", orderingShapes("a")),
  ]);
  const singular = reparentFrame("singular", [], {
    a: 0,
    b: 0,
    c: 0,
    d: 1,
    tx: 0,
    ty: 0,
  });
  const { editor, pointer, point, select, overlayRect, surface, element } =
    treeFixture(t, [source, singular]);
  select("source");
  const before = structuredClone(editor.scene);
  for (const destination of ["source", "inner", "singular"]) {
    const target = point(destination);
    if (destination === "source") target[0] += 10;
    pointer("pointerdown", ...point("source"));
    pointer("pointermove", ...target);
    assert.equal(
      overlayRect("ui-layer-parent-target"),
      undefined,
      `${destination} has no valid parenting highlight`,
    );
    assert.equal(overlayRect("ui-layer-insertion"), undefined);
    assert.equal(surface.style.cursor, "not-allowed");
    pointer("pointerup", ...target);
    assert.deepEqual(editor.scene, before);
    assert.equal(surface.dataset.selectedId, "source");
    assert.equal(element("editor-undo").disabled, true);
    assert.equal(surface.hasPointerCapture(1), false);
  }
});

test("leftward movement at a subtree boundary changes the insertion parent and can unparent a child", (t) => {
  const { editor, pointer, point, bounds, overlayRect, key } = treeFixture(t);
  const before = structuredClone(editor.scene);
  const geometry = worldGeometry(editor.scene);
  const lastChild = bounds("a");
  const y = lastChild.y + lastChild.height - 1;
  pointer("pointerdown", ...point("b"));
  pointer("pointermove", lastChild.x + 80, y);
  const nestedLine = overlayRect("ui-layer-insertion");
  assert.ok(nestedLine);
  pointer("pointermove", lastChild.x + 4, y);
  const rootLine = overlayRect("ui-layer-insertion");
  assert.ok(rootLine);
  assert.ok(
    rootLine.x < nestedLine.x,
    "insertion indentation previews the new parent level",
  );
  assert.deepEqual(editor.scene, before);
  pointer("pointerup", lastChild.x + 4, y);
  assert.deepEqual(
    editor.scene.children.map((node) => node.id),
    ["x", "b", "frame", "z"],
  );
  assert.deepEqual(
    findNode(editor.scene, "frame").children.map((node) => node.id),
    ["a", "c"],
  );
  assertWorldGeometry(editor.scene, geometry);
  key("keydown", "z", { metaKey: true });
  assert.deepEqual(editor.scene, before);
});

test("Unframe toolbar promotes a collapsed frame at its layer position and restores it with one undo", (t) => {
  const { editor, select, row, ids, element, surface, key } = treeFixture(t);
  const button = element("editor-unframe-selection");
  assert.equal(
    button.hidden,
    true,
    "selection actions are absent before selecting",
  );
  select("x");
  assert.equal(button.hidden, true, "ordinary layers have no Unframe action");
  assert.equal(button.disabled, true, "ordinary layers cannot be unframed");
  select("frame");
  assert.equal(button.hidden, false);
  assert.equal(button.disabled, false);
  assert.equal(button.attributes.get("aria-label"), "Unframe selection");
  const before = structuredClone(editor.scene);
  const geometry = worldGeometry(editor.scene);
  geometry.delete("frame");
  row("frame").focus();
  emit(row("frame"), "keydown", { key: "ArrowLeft" });
  assert.deepEqual(ids(), ["z", "frame", "x"]);
  button.focus();
  emit(button, "click");
  assert.deepEqual(
    editor.scene.children.map((node) => node.id),
    ["x", "a", "b", "c", "z"],
  );
  assert.deepEqual(ids(), ["z", "c", "b", "a", "x"]);
  assert.deepEqual(JSON.parse(surface.dataset.selectedIds), ["a", "b", "c"]);
  assertWorldGeometry(editor.scene, geometry);
  for (const id of ["a", "b", "c"]) {
    assert.equal(row(id).attributes.get("aria-selected"), "true");
    assert.equal(row(id).attributes.get("aria-level"), "1");
    assert.deepEqual(
      outlineOrigins(editor, id),
      Object.values(geometry.get(id)),
    );
    assert.equal(foregroundRect(editor, "selection-bounds").stroke.width, 1);
    assert.equal(foregroundRect(editor, "resize-handle-nw"), undefined);
  }
  assert.equal(
    element("editor-property-x").hidden,
    true,
    "multi-selection replaces the single-layer inspector",
  );
  assert.equal(button.disabled, true);
  assert.equal(button.hidden, true);
  assert.equal(
    document.activeElement,
    element("editor-select-tool"),
    "focus leaves the hidden Unframe button",
  );
  key("keydown", "z", { metaKey: true });
  assert.deepEqual(editor.scene, before);
  assert.equal(surface.dataset.selectedId, "frame");
  assert.equal(
    element("editor-undo").disabled,
    true,
    "the whole unwrap takes one history entry",
  );
  assert.equal(
    row("frame").attributes.get("aria-expanded"),
    "false",
    "collapse state remains UI state",
  );
  key("keydown", "z", { metaKey: true, shiftKey: true });
  assert.deepEqual(
    editor.scene.children.map((node) => node.id),
    ["x", "a", "b", "c", "z"],
  );
  assert.deepEqual(JSON.parse(surface.dataset.selectedIds), ["a", "b", "c"]);
});

test("Unframe shortcut promotes one rotated child and presents its world geometry and appearance", (t) => {
  const child = {
    type: "rect",
    id: "unframe-child",
    x: 10,
    y: 20,
    width: 40,
    height: 30,
    cornerRadius: 8,
  };
  const frame = reparentFrame("unframe-parent", [child], {
    a: 0,
    b: 1,
    c: -1,
    d: 0,
    tx: 500,
    ty: 100,
  });
  const { editor, select, surface, element, key } = treeFixture(t, [frame]);
  select(frame.id);
  assert.equal(element("editor-property-cornerRadius").value, "0");
  assert.equal(element("editor-frame-clip-content").hidden, false);
  const event = key("keydown", "G", { ctrlKey: true, shiftKey: true });
  assert.equal(event.defaultPrevented, true);
  assert.equal(surface.dataset.selectedId, child.id);
  assert.deepEqual(
    editor.scene.children.map((node) => node.id),
    [child.id],
  );
  assert.equal(element("editor-property-x").value, "480");
  assert.equal(element("editor-property-y").value, "110");
  assert.equal(element("editor-property-rotation").value, "90");
  assert.equal(element("editor-property-cornerRadius").hidden, false);
  assert.equal(element("editor-property-cornerRadius").value, "8");
  assert.equal(element("editor-frame-clip-content").hidden, true);
  assert.deepEqual(outlineOrigins(editor, child.id), [
    { x: 480, y: 110 },
    { x: 480, y: 150 },
    { x: 450, y: 150 },
    { x: 450, y: 110 },
  ]);
});

test("Unframe applies once to a selected ancestor and retains a selected nested frame as a promoted child", (t) => {
  const inner = reparentFrame("inner-unframe", orderingShapes("a"));
  const outer = reparentFrame("outer-unframe", [inner, ...orderingShapes("b")]);
  const { editor, select, element, surface, row } = treeFixture(t, [outer]);
  const geometry = worldGeometry(editor.scene);
  geometry.delete(outer.id);
  select(outer.id);
  select(inner.id, { metaKey: true });
  select("a", { metaKey: true });
  emit(element("editor-unframe-selection"), "click");
  assert.deepEqual(
    editor.scene.children.map((node) => node.id),
    [inner.id, "b"],
  );
  assert.deepEqual(
    findNode(editor.scene, inner.id).children.map((node) => node.id),
    ["a"],
  );
  assert.deepEqual(JSON.parse(surface.dataset.selectedIds), [inner.id, "b"]);
  assert.equal(row(inner.id).attributes.get("aria-selected"), "true");
  assert.equal(
    row("a").attributes.get("aria-selected"),
    "false",
    "the promoted frame represents its descendants",
  );
  assert.equal(
    element("editor-unframe-selection").disabled,
    false,
    "a second action may unwrap the promoted inner frame",
  );
  assertWorldGeometry(editor.scene, geometry);
});

test("Unframe handles multiple frame parents together and keeps selected ordinary layers", (t) => {
  const outer = reparentFrame("retained-parent", [
    reparentFrame("nested-frame", orderingShapes("b")),
  ]);
  const children = [
    reparentFrame("root-frame", orderingShapes("a")),
    ...orderingShapes("x"),
    outer,
  ];
  const { editor, select, element, surface, key } = treeFixture(t, children);
  const before = structuredClone(editor.scene);
  const geometry = worldGeometry(editor.scene);
  geometry.delete("root-frame");
  geometry.delete("nested-frame");
  select("nested-frame");
  select("x", { metaKey: true });
  select("root-frame", { metaKey: true });
  emit(element("editor-unframe-selection"), "click");
  assert.deepEqual(
    editor.scene.children.map((node) => node.id),
    ["a", "x", "retained-parent"],
  );
  assert.deepEqual(
    findNode(editor.scene, "retained-parent").children.map((node) => node.id),
    ["b"],
  );
  assert.deepEqual(JSON.parse(surface.dataset.selectedIds), ["a", "x", "b"]);
  assertWorldGeometry(editor.scene, geometry);
  key("keydown", "z", { metaKey: true });
  assert.deepEqual(editor.scene, before);
  assert.equal(element("editor-undo").disabled, true);
});

function renameKey(input, key, extra = {}) {
  return emit(input, "keydown", {
    key,
    repeat: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...extra,
  });
}

test("renaming an indented layer preserves its glyph and starts at the painted label", (t) => {
  const { editor, element, surface, bounds } = treeFixture(t);
  const rowBounds = bounds("b");
  const rowLayer = () =>
    editor.overlay.layers.find((layer) =>
      layer.rectangles.some((rect) => rect.id === "ui-layer-b"),
    );
  const glyph = () =>
    rowLayer().icons.find(
      (icon) =>
        icon.source === iconCatalog.rectangle &&
        icon.y >= rowBounds.y &&
        icon.y + icon.height <= rowBounds.y + rowBounds.height,
    );
  const label = rowLayer().labels.find((label) => label.text === "B");
  const beforeGlyph = glyph();
  assert.ok(beforeGlyph);
  emit(surface, "dblclick", {
    clientX: beforeGlyph.x + beforeGlyph.width / 2,
    clientY: beforeGlyph.y + beforeGlyph.height / 2,
    button: 0,
  });
  assert.equal(
    element("editor-layer-name"),
    undefined,
    "double-clicking a type glyph does not rename",
  );
  emit(surface, "dblclick", {
    clientX: label.x + 1,
    clientY: label.y,
    button: 0,
  });
  const input = element("editor-layer-name");
  assert.ok(input);
  assert.equal(input.dataset.layerId, "b");
  assert.deepEqual(
    glyph(),
    beforeGlyph,
    "the layer type stays visible beside the rename field",
  );
  input.value = "Draft";
  input.setSelectionRange(1, 3, "forward");
  const value = editor.overlay.layers.find((layer) =>
    layer.rectangles.some(({ id }) => id === "ui-layer-name-selection"),
  );
  assert.equal(value.labels[0].text, "Draft");
  assert.equal(value.labels[0].x, label.x);
  assert.equal(
    rowLayer().labels.some((item) => item.text === "B"),
    false,
    "the active draft replaces the idle name",
  );
  assert.ok(parseFloat(input.style.left) >= beforeGlyph.x + beforeGlyph.width);
  assert.equal(
    parseFloat(input.style.left) + 5,
    label.x,
    "the invisible input retains the painted text inset",
  );
  assert.ok(
    parseFloat(input.style.left) + parseFloat(input.style.width) <=
      rowBounds.x + rowBounds.width,
  );
  assert.ok(rowLayer().icons.some((icon) => icon.source === iconCatalog.frame));
  assert.ok(
    rowLayer().icons.some(
      (icon) => icon.source === iconCatalog["chevron-down"],
    ),
  );
  renameKey(input, "Escape");
  assert.equal(rowLayer().labels.find((item) => item.text === "B").x, label.x);
  assert.deepEqual(glyph(), beforeGlyph);
});

test("double-clicking a layer name edits a local draft and Enter commits one undoable rename", (t) => {
  const { editor, element, surface, point, row, key } = treeFixture(t);
  const before = structuredClone(editor.scene);
  const [x, y] = point("b");
  emit(surface, "dblclick", { clientX: x, clientY: y, button: 0 });
  const input = element("editor-layer-name");
  assert.ok(input);
  assert.equal(input.attributes.get("aria-label"), "Layer name");
  assert.equal(input.dataset.layerId, "b");
  assert.equal(input.value, "B");
  assert.equal(document.activeElement, input);
  assert.equal(surface.dataset.selectedId, "b");
  input.value = "  Hero artwork  ";
  emit(input, "input");
  assert.deepEqual(
    editor.scene,
    before,
    "draft text does not mutate the document",
  );
  assert.equal(element("editor-undo").disabled, true);
  renameKey(input, "Enter");
  assert.equal(element("editor-layer-name"), undefined);
  assert.equal(findNode(editor.scene, "b").name, "Hero artwork");
  assert.equal(row("b").textContent, "Hero artwork");
  const expected = structuredClone(before);
  findNode(expected, "b").name = "Hero artwork";
  assert.deepEqual(
    editor.scene,
    expected,
    "renaming changes only the node display name",
  );
  assert.equal(document.activeElement, row("b"));
  key("keydown", "z", { metaKey: true });
  assert.deepEqual(editor.scene, before);
  assert.equal(row("b").textContent, "B");
  assert.equal(element("editor-undo").disabled, true);
  key("keydown", "z", { metaKey: true, shiftKey: true });
  assert.equal(row("b").textContent, "Hero artwork");
});

test("F2 targets the focused layer and Escape cancels without changing its name or undo history", (t) => {
  const { editor, element, row, select, key, surface } = treeFixture(t);
  select("a");
  row("c").focus();
  assert.equal(key("keydown", "F2").defaultPrevented, true);
  const input = element("editor-layer-name");
  assert.ok(input);
  assert.equal(input.dataset.layerId, "c");
  assert.equal(surface.dataset.selectedId, "c");
  input.value = "Discard me";
  emit(input, "input");
  renameKey(input, "Escape");
  assert.equal(element("editor-layer-name"), undefined);
  assert.equal(row("c").textContent, "C");
  assert.equal(findNode(editor.scene, "c").name, undefined);
  assert.equal(element("editor-undo").disabled, true);
  assert.equal(document.activeElement, row("c"));
});

test("renaming a text layer changes its label independently and clearing the name restores its generated label", (t) => {
  const text = {
    type: "text",
    id: "copy-layer",
    name: "Custom title",
    text: "Visible copy\nSecond line",
    x: 100,
    y: 100,
    width: 100,
    height: 30,
    fontSize: 20,
    fill: { type: "solid", color: { r: 1, g: 1, b: 1, a: 1 } },
  };
  const { editor, element, row, select, key, surface } = treeFixture(t, [text]);
  assert.equal(row(text.id).textContent, "Custom title");
  select(text.id);
  surface.focus();
  key("keydown", "F2");
  let input = element("editor-layer-name");
  assert.equal(input.value, "Custom title");
  input.value = "   ";
  renameKey(input, "Enter");
  assert.equal(findNode(editor.scene, text.id).name, undefined);
  assert.equal(Object.hasOwn(findNode(editor.scene, text.id), "name"), false);
  assert.equal(row(text.id).textContent, "Visible copy");
  assert.equal(findNode(editor.scene, text.id).text, text.text);
  key("keydown", "z", { ctrlKey: true });
  assert.equal(row(text.id).textContent, "Custom title");
  surface.focus();
  key("keydown", "F2");
  input = element("editor-layer-name");
  input.value = "Custom title";
  renameKey(input, "Enter");
  assert.equal(
    element("editor-undo").disabled,
    true,
    "an unchanged name does not add history",
  );
  assert.equal(
    element("editor-redo").disabled,
    false,
    "an unchanged name does not discard redo",
  );
});

test("rename Enter and Escape respect IME composition and ordinary input keys do not edit geometry", (t) => {
  const { editor, element, select, key, surface } = treeFixture(t);
  select("b");
  surface.focus();
  key("keydown", "F2");
  const input = element("editor-layer-name");
  const before = structuredClone(editor.scene);
  emit(input, "compositionstart");
  input.value = "漢字";
  emit(input, "input");
  renameKey(input, "Enter", { isComposing: true });
  renameKey(input, "Escape");
  assert.equal(element("editor-layer-name"), input);
  assert.deepEqual(editor.scene, before);
  for (const key of [
    "ArrowLeft",
    "ArrowRight",
    "Backspace",
    "Delete",
    "r",
    " ",
  ])
    renameKey(input, key);
  assert.deepEqual(editor.scene, before);
  assert.equal(surface.hasPointerCapture(1), false);
  emit(input, "compositionend");
  renameKey(input, "Enter");
  assert.equal(findNode(editor.scene, "b").name, "漢字");
  assert.equal(element("editor-layer-name"), undefined);
});

test("blur commits a layer rename while keeping focus on the newly focused control", (t) => {
  const { editor, element, select, key, surface } = treeFixture(t);
  select("b");
  surface.focus();
  key("keydown", "F2");
  const input = element("editor-layer-name");
  input.value = "Sidebar title";
  const target = element("editor-rectangle-tool");
  target.focus();
  assert.equal(findNode(editor.scene, "b").name, "Sidebar title");
  assert.equal(element("editor-layer-name"), undefined);
  assert.equal(document.activeElement, target);
  assert.equal(surface.dataset.selectedId, "b");
  key("keydown", "z", { ctrlKey: true });
  assert.equal(findNode(editor.scene, "b").name, undefined);
});

test("F2 reveals a selected child inside a collapsed frame and positions the input with its row", (t) => {
  const { editor, element, select, row, key, surface, bounds } = treeFixture(t);
  select("b");
  row("frame").focus();
  emit(row("frame"), "keydown", { key: "ArrowLeft" });
  assert.equal(row("b"), undefined);
  surface.focus();
  key("keydown", "F2");
  const input = element("editor-layer-name");
  assert.ok(input);
  assert.equal(input.dataset.layerId, "b");
  assert.equal(row("frame").attributes.get("aria-expanded"), "true");
  const current = bounds("b");
  assert.ok(parseFloat(input.style.left) >= current.x);
  assert.ok(parseFloat(input.style.top) >= current.y);
  assert.ok(
    parseFloat(input.style.top) + parseFloat(input.style.height) <=
      current.y + current.height,
  );
  assert.ok(
    parseFloat(input.style.left) + parseFloat(input.style.width) <=
      current.x + current.width,
  );
  const { top, left, width } = input.style;
  surface.clientWidth = 620;
  void editor.overlay;
  assert.equal(
    input.style.left,
    left,
    "the position stays anchored on the left",
  );
  assert.ok(
    parseFloat(input.style.width) < parseFloat(width),
    "the field follows the narrower panel",
  );
  assert.equal(input.style.top, top);
  renameKey(input, "Escape");
});

test("custom layer names appear in both GPU labels and drag destination feedback", (t) => {
  const frame = {
    ...reparentFrame("frame-id", orderingShapes("a")),
    name: "Card",
  };
  const loose = { ...orderingShapes("x")[0], name: "Badge" };
  const { editor, pointer, point, key, row } = treeFixture(t, [frame, loose]);
  assert.equal(row(frame.id).textContent, "Card");
  assert.equal(row(loose.id).textContent, "Badge");
  assert.ok(
    editor.overlay.layers
      .flatMap((layer) => layer.labels)
      .some((label) => label.text === "Card"),
  );
  pointer("pointerdown", ...point(loose.id));
  pointer("pointermove", ...point(frame.id));
  assert.ok(
    editor.overlay.layers
      .flatMap((layer) => layer.labels)
      .some(
        (label) => label.text.includes("Badge") && label.text.includes("Card"),
      ),
  );
  key("keydown", "Escape");
  assert.equal(findNode(editor.scene, loose.id).name, "Badge");
});

test("changing screens cancels an unfinished rename so a later blur cannot commit a stale draft", (t) => {
  const { editor, element, select, key, surface } = treeFixture(t);
  select("b");
  surface.focus();
  key("keydown", "F2");
  const input = element("editor-layer-name");
  input.value = "Stale draft";
  editor.setActive(false);
  assert.equal(element("editor-layer-name"), undefined);
  emit(input, "blur");
  assert.equal(findNode(editor.scene, "b").name, undefined);
  assert.equal(element("editor-undo").disabled, true);
  editor.setActive(true);
  assert.equal(element("editor-layer-name"), undefined);
});

test("accepting an unchanged generated name leaves it dynamic and adds no history", (t) => {
  const text = {
    type: "text",
    id: "generated-copy",
    text: "Generated title",
    x: 100,
    y: 100,
    width: 100,
    height: 30,
    fontSize: 20,
    fill: { type: "solid", color: { r: 1, g: 1, b: 1, a: 1 } },
  };
  const { editor, element, select, key, surface, row } = treeFixture(t, [text]);
  select(text.id);
  surface.focus();
  key("keydown", "F2");
  let input = element("editor-layer-name");
  assert.equal(input.value, text.text);
  renameKey(input, "Enter");
  assert.equal(Object.hasOwn(findNode(editor.scene, text.id), "name"), false);
  assert.equal(element("editor-undo").disabled, true);
  surface.focus();
  key("keydown", "F2");
  input = element("editor-layer-name");
  input.blur();
  assert.equal(Object.hasOwn(findNode(editor.scene, text.id), "name"), false);
  assert.equal(element("editor-undo").disabled, true);
  surface.focus();
  key("keydown", "Enter");
  const textInput = document.activeElement;
  assert.equal(textInput.tagName, "textarea");
  textInput.value = "Updated content";
  emit(textInput, "input");
  renameKey(textInput, "Enter", { metaKey: true });
  assert.equal(row(text.id).textContent, "Updated content");
});

test("an outside pointer press saves the draft before a different layer is selected", (t) => {
  const { editor, element, select, key, surface, point, pointer } =
    treeFixture(t);
  select("b");
  surface.focus();
  key("keydown", "F2");
  const input = element("editor-layer-name");
  input.value = "Saved before selection";
  const [x, y] = point("a");
  // Browser capture reaches the window before dispatching to the surface.
  emit(window, "pointerdown", {
    clientX: x,
    clientY: y,
    button: 0,
    pointerId: 1,
    isPrimary: true,
  });
  pointer("pointerdown", x, y);
  pointer("pointerup", x, y);
  assert.equal(findNode(editor.scene, "b").name, "Saved before selection");
  assert.equal(surface.dataset.selectedId, "a");
  assert.equal(element("editor-layer-name"), undefined);
  assert.equal(surface.hasPointerCapture(1), false);
  key("keydown", "z", { metaKey: true });
  assert.equal(findNode(editor.scene, "b").name, undefined);
});

test("external undo cancels a rename draft and a later input blur cannot overwrite restored history", (t) => {
  const { editor, element, select, key, surface, row } = treeFixture(t);
  select("b");
  surface.focus();
  key("keydown", "F2");
  let input = element("editor-layer-name");
  input.value = "Saved title";
  renameKey(input, "Enter");
  surface.focus();
  key("keydown", "F2");
  input = element("editor-layer-name");
  input.value = "Unsaved replacement";
  emit(element("editor-undo"), "click");
  assert.equal(element("editor-layer-name"), undefined);
  assert.equal(row("b").textContent, "B");
  emit(input, "blur");
  assert.equal(findNode(editor.scene, "b").name, undefined);
  assert.equal(element("editor-undo").disabled, true);
  assert.equal(element("editor-redo").disabled, false);
  key("keydown", "z", { metaKey: true, shiftKey: true });
  assert.equal(row("b").textContent, "Saved title");
});

test("double-clicking a frame disclosure and F2 on an unfocused multi-selection do not start renaming", (t) => {
  const { element, surface, bounds, select, key } = treeFixture(t);
  const frame = bounds("frame");
  emit(surface, "dblclick", {
    clientX: frame.x + 10,
    clientY: frame.y + frame.height / 2,
    button: 0,
  });
  assert.equal(element("editor-layer-name"), undefined);
  select("a");
  select("b", { metaKey: true });
  surface.focus();
  key("keydown", "F2");
  assert.equal(element("editor-layer-name"), undefined);
});

test("a scrolling layer list keeps its native rename field aligned and clipped to the row viewport", (t) => {
  const { editor, element, select, key, surface, wheel } = dragFixture(
    t,
    "abcdefghijklmnopqrstuvwxyz",
  );
  select("z");
  surface.focus();
  key("keydown", "F2");
  const input = element("editor-layer-name");
  assert.ok(input);
  const startTop = parseFloat(input.style.top);
  const layout = layoutLayers(surface.clientWidth, surface.clientHeight, 26, 0);
  // Scroll outside the input, while it keeps focus and owns its draft.
  wheel(layout.scroll.viewport.x + 3, layout.scroll.viewport.y + 80, {
    deltaY: 10,
  });
  void editor.overlay;
  assert.ok(parseFloat(input.style.top) < startTop);
  assert.match(input.style.clipPath, /^inset\(/);
  const clippedTop = Number(
    input.style.clipPath.match(/^inset\(([\d.]+)px/)[1],
  );
  assert.ok(
    clippedTop > 0,
    "the offscreen part of the native field cannot overlap the list heading",
  );
  const draft = editor.overlay.layers.find(({ labels }) =>
    labels.some(({ text }) => text === "Z"),
  );
  assert.ok(
    draft && draft.clip.y >= layout.rowClip.y,
    "the painted draft shares the list clip",
  );
  assert.equal(document.activeElement, input);
  assert.equal(element("editor-undo").disabled, true);
  renameKey(input, "Escape");
});

test("a rotated gradient shares canvas and picker edits under zoom in one undo step", (t) => {
  const fill = {
    type: "linear-gradient",
    start: { x: 0, y: 30 },
    end: { x: 180, y: 30 },
    colors: [
      { r: 1, g: 0, b: 0, a: 1 },
      { r: 0, g: 0, b: 1, a: 0 },
    ],
  };
  const shape = {
    type: "rect",
    id: "ramp",
    x: 10,
    y: 20,
    width: 180,
    height: 60,
    transform: { a: 0, b: 1, c: -1, d: 0, tx: 300, ty: 50 },
    fill,
  };
  const { editor, element, key, pointer } = setup(
    t,
    [shape],
    false,
    undefined,
    { initialCamera: { x: 40, y: 20, zoom: 2 } },
  );
  const click = (id) => emit(element(id), "click");
  const drag = (x, y, toX = x, toY = y) => {
    emit(window, "pointerdown", { clientX: x, clientY: y });
    pointer("pointerdown", x, y);
    pointer("pointermove", toX, toY);
    pointer("pointerup", toX, toY);
  };
  const current = () => editor.scene.children[0].fill;
  emit(element("editor-layers").children[0], "click");
  click("editor-fill-paint");
  const handles = () =>
    editor.overlay.foreground.flatMap((layer) => layer.rectangles);
  assert.equal(
    handles().some((rect) => rect.id.startsWith("resize-handle-")),
    false,
  );
  const start = handles().find((rect) => rect.id === "gradient-start");
  assert.deepEqual(
    [start.x + start.width / 2, start.y + start.height / 2],
    [540, 140],
  );
  drag(540, 320);
  assert.deepEqual(current().stops[1], {
    offset: 0.5,
    color: { r: 1, g: 0, b: 0, a: 0.5 },
  });
  drag(520, 320, 520, 230);
  assert.equal(current().stops[1].offset, 0.25);
  const position = element("editor-paint-picker-position");
  assert.equal(position.value, "25");
  click("editor-color-picker-swatch-accent");
  assert.deepEqual(current().stops[1].color, themeColor("accent"));
  drag(540, 500, 510, 460);
  assert.deepEqual(current().end, { x: 160, y: 45 });
  // The rotated midpoint comes within 5 screen px of the local center.
  pointer("pointerdown", 525, 300);
  pointer("pointermove", 545, 320);
  assert.deepEqual(current().start, { x: 10, y: 22.5 });
  assert.deepEqual(current().end, { x: 170, y: 37.5 });
  const guides = () =>
    handles().filter((rect) => rect.id.startsWith("gradient-snap-"));
  assert.equal(guides().length, 2);
  key("keydown", "Alt", { altKey: true });
  assert.deepEqual(current().start, { x: 10, y: 20 });
  assert.equal(guides().length, 0);
  key("keyup", "Alt");
  assert.equal(guides().length, 2);
  pointer("pointerup", 545, 320, { altKey: true });
  assert.equal(guides().length, 0);
  assert.deepEqual(current().start, { x: 10, y: 20 });
  assert.deepEqual(current().end, { x: 170, y: 35 });
  assert.deepEqual({ ...editor.scene.children[0], fill }, shape);
  click("editor-color-picker-done");
  const committed = current();
  key("keydown", "z", { metaKey: true });
  assert.deepEqual(current(), fill);
  key("keydown", "z", { metaKey: true, shiftKey: true });
  assert.deepEqual(current(), committed);
  click("editor-fill-paint");
  click("editor-paint-picker-add");
  assert.equal(current().stops.length, 4);
  key("keydown", "Delete");
  assert.equal(current().stops.length, 3);
  click("editor-paint-picker-remove");
  assert.equal(current().stops.length, 2);
  assert.equal(element("editor-paint-picker-remove").disabled, true);
  key("keydown", "Escape");
  assert.deepEqual(current(), committed);
});

test("background ramp drags follow the selected stop across neighbors and keep viewport coordinates", (t) => {
  const background = {
    type: "linear-gradient",
    start: { x: 320, y: 240 },
    end: { x: 620, y: 240 },
    colors: [
      { r: 1, g: 0, b: 0, a: 1 },
      { r: 0, g: 0, b: 1, a: 1 },
    ],
  };
  const { editor, element, pointer, key } = setup(t, [], false, undefined, {
    background,
    initialCamera: { x: 100, y: 120, zoom: 2 },
  });
  emit(element("editor-background-paint"), "click");
  const ramp = editor.overlay.layers
    .flatMap((layer) => layer.rectangles)
    .find((rect) => rect.id === "ui-paint-picker-gradient");
  const drag = (x, y, toX, toY) => {
    pointer("pointerdown", x, y);
    pointer("pointermove", toX, toY);
    pointer("pointerup", toX, toY);
  };
  drag(
    ramp.x + ramp.width / 2,
    ramp.y + 9,
    ramp.x + ramp.width / 2,
    ramp.y + 9,
  );
  drag(ramp.x, ramp.y + 9, ramp.x + ramp.width * 0.75 + 4, ramp.y + 9);
  assert.deepEqual(
    editor.scene.background.stops.map((s) => s.offset),
    [0.5, 0.75, 1],
  );
  emit(element("editor-color-picker-swatch-text"), "click");
  assert.deepEqual(editor.scene.background.stops[1].color, themeColor("text"));
  drag(320, 240, 338, 255);
  assert.deepEqual(editor.scene.background.start, { x: 338, y: 255 });
  key("keydown", "Escape");
  assert.deepEqual(editor.scene.background, background);
});

test("center, radii, and angular ring use a single editable ramp through all four modes", (t) => {
  const fill = { type: "solid", color: { r: 1, g: 0.5, b: 0, a: 1 } };
  const shape = {
    type: "rect",
    id: "centered",
    x: 320,
    y: 170,
    width: 300,
    height: 240,
    fill,
  };
  const { editor, element, key, pointer } = setup(t, [shape]);
  const click = (id) => emit(element(id), "click");
  const mode = (name) => click("editor-paint-picker-" + name);
  const current = () => editor.scene.children[0].fill;
  const drag = (x, y, tx = x, ty = y) => {
    emit(window, "pointerdown", { clientX: x, clientY: y });
    pointer("pointerdown", x, y);
    pointer("pointermove", tx, ty);
    pointer("pointerup", tx, ty);
  };
  emit(element("editor-layers").children[0], "click");
  click("editor-fill-paint");
  mode("radial");
  assert.deepEqual(current().start, { x: 150, y: 120 });
  assert.deepEqual(current().secondary, { x: 150, y: 240 });
  drag(470, 410, 470, 390);
  drag(470, 290, 450, 300);
  assert.deepEqual(current().start, { x: 130, y: 130 });
  assert.deepEqual(current().end, { x: 280, y: 130 });
  assert.deepEqual(current().secondary, { x: 130, y: 230 });
  mode("diamond");
  drag(600, 300, 450, 425);
  assert.deepEqual(current().end, { x: 130, y: 255 });
  assert.deepEqual(current().secondary, { x: 30, y: 130 });
  mode("angular");
  // A clockwise quarter turn lies on the secondary axis. Continue to half a turn.
  drag(350, 300, 454, 175);
  assert.equal(current().stops.length, 3);
  assert.ok(Math.abs(current().stops[1].offset - 0.5) < 1e-8);
  click("editor-color-picker-swatch-accent");
  drag(450, 425, 575, 300);
  assert.deepEqual(current().end, { x: 255, y: 130 });
  assert.deepEqual(current().secondary, { x: 130, y: 230 });
  drag(450, 400);
  assert.equal(current().stops.length, 4);
  assert.ok(Math.abs(current().stops[1].offset - 0.25) < 1e-8);
  mode("linear");
  const stops = current().stops;
  assert.deepEqual(stops[2].color, themeColor("accent"));
  assert.equal(element("editor-paint-picker-position").value, "25");
  mode("radial");
  assert.deepEqual(current().secondary, { x: 130, y: 230 });
  assert.deepEqual(current().stops, stops);
  click("editor-color-picker-done");
  const committed = current();
  key("keydown", "z", { metaKey: true });
  assert.deepEqual(current(), fill);
  key("keydown", "z", { metaKey: true, shiftKey: true });
  assert.deepEqual(current(), committed);
});

test("gradient handles follow the magnet, Shift constrains angles and OKLab inserts a matching stop", (t) => {
  const fill = {
    type: "linear-gradient",
    start: { x: 0, y: 100 },
    end: { x: 240, y: 100 },
    colors: [
      { r: 1, g: 0, b: 0, a: 1 },
      { r: 0, g: 0, b: 1, a: 1 },
    ],
  };
  const shape = {
    type: "rect",
    id: "ramp",
    x: 320,
    y: 160,
    width: 300,
    height: 200,
    fill,
  };
  const { editor, element, key, pointer } = setup(t, [shape]);
  const current = () => editor.scene.children[0].fill;
  const click = (id) => emit(element(id), "click");
  emit(element("editor-layers").children[0], "click");
  click("editor-fill-paint");
  const lab = element("editor-paint-picker-oklab");
  assert.equal(lab.getAttribute("aria-pressed"), "false");
  emit(lab, "click");
  assert.equal(lab.getAttribute("aria-pressed"), "true");
  click("editor-paint-picker-add");
  assert.ok(Math.abs(current().stops[1].color.g - 0.32562) < 1e-5);
  const ramp = editor.overlay.layers
    .flatMap((layer) => layer.rectangles)
    .find((r) => r.id === "ui-paint-picker-gradient");
  assert.equal(ramp.fill.interpolation, "oklab");
  click("editor-paint-picker-radial");
  assert.equal(current().interpolation, "oklab");
  assert.equal(element("editor-paint-picker-position").value, "50");
  pointer("pointerdown", 440, 340);
  pointer("pointerup", 440, 376);
  assert.deepEqual(current().secondary, { x: 120, y: 220 });
  click("editor-paint-picker-linear");
  pointer("pointerdown", 560, 260);
  pointer("pointermove", 615, 264);
  assert.deepEqual(current().end, { x: 300, y: 100 });
  pointer("pointermove", 500, 315);
  key("keydown", "Shift", { shiftKey: true });
  const end = current().end;
  assert.ok(Math.abs(Math.atan2(end.y - 100, end.x) - Math.PI / 12) < 1e-8);
  key("keyup", "Shift");
  assert.deepEqual(current().end, { x: 180, y: 155 });
  pointer("pointerup", 615, 264);
  click("editor-color-picker-done");
  key("keydown", "z", { metaKey: true });
  assert.deepEqual(current(), fill);
  click("editor-snap");
  click("editor-fill-paint");
  pointer("pointerdown", 560, 260);
  pointer("pointerup", 615, 264);
  assert.deepEqual(current().end, { x: 295, y: 104 });
  key("keydown", "Escape");
  assert.deepEqual(current(), fill);
});

test("bypassing and resuming a stop snap preserves both sides of a hard edge", (t) => {
  const red = { r: 1, g: 0, b: 0, a: 1 },
    blue = { r: 0, g: 0, b: 1, a: 1 };
  const background = {
    type: "linear-gradient",
    interpolation: "oklab",
    start: { x: 320, y: 240 },
    end: { x: 620, y: 240 },
    stops: [
      { offset: 0, color: red },
      { offset: 0.4, color: blue },
      { offset: 1, color: red },
    ],
  };
  const { editor, element, pointer, key } = setup(t, [], false, undefined, {
    background,
  });
  emit(element("editor-background-paint"), "click");
  const stops = () => editor.scene.background.stops;
  pointer("pointerdown", 320, 260);
  pointer("pointermove", 444, 260);
  assert.deepEqual(
    stops().map((s) => s.offset),
    [0.4, 0.4, 1],
  );
  key("keydown", "Alt", { altKey: true });
  assert.equal(stops()[1].offset, 124 / 300);
  key("keyup", "Alt");
  pointer("pointerup", 444, 260);
  assert.deepEqual(stops(), [
    { offset: 0.4, color: red },
    { offset: 0.4, color: blue },
    { offset: 1, color: red },
  ]);
  assert.equal(editor.scene.background.interpolation, "oklab");
});
