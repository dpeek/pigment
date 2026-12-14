import test from "node:test";
import assert from "node:assert/strict";
import { mock } from "bun:test";
import { createEditorView, useEditorView } from "./editor-view-stub.mjs";
import { rotation, transformPoint } from "../src/core/geometry.ts";
import { getRectCorners } from "../src/editor/geometry.ts";
import { resolveScene, findNode } from "../src/editor/scene-tree.ts";
import { MAX_ZOOM, MIN_ZOOM, screenToWorld } from "../src/core/camera.ts";
import { createMotion } from "../src/core/motion.ts";

mock.module("../src/editor/view.ts", () => ({ createEditorView }));
const { createEditor } = await import("../src/editor/editor.ts");

class ElementStub extends EventTarget {
  closest() {
    return null;
  }
}

class HTMLElementStub extends ElementStub {
  isContentEditable = false;
}

function emit(target, type, properties = {}) {
  const event = new Event(type, { cancelable: true });
  for (const [key, value] of Object.entries(properties))
    Object.defineProperty(event, key, { value });
  target.dispatchEvent(event);
  return event;
}

function assertResizeCursor(cursor, angle, fallback) {
  const match = cursor.match(
    /^url\("data:image\/svg\+xml,([^"]+)"\) 16 16, ([a-z-]+)$/,
  );
  assert.ok(match, "resize uses an SVG cursor with its hotspot at the center");
  assert.equal(match[2], fallback);
  const svg = decodeURIComponent(match[1]);
  assert.match(svg, /width="32" height="32"/);
  const rotation = svg.match(/transform="rotate\(([-+\d.eE]+) 16 16\)"/);
  assert.ok(rotation, "cursor artwork is rotated inside the SVG");
  assert.ok(
    Math.abs(Number(rotation[1]) - angle) < 1e-9,
    `expected cursor angle ${angle}, got ${rotation[1]}`,
  );
}

class SurfaceStub extends ElementStub {
  clientWidth = 1000;
  clientHeight = 800;
  style = {};
  captures = new Set();
  focus() {}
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
    if (!this.captures.delete(id)) return;
    // Exercise release reentry: owners must clear their gesture before this event.
    emit(this, "lostpointercapture", { pointerId: id, clientX: 0, clientY: 0 });
  }
}

const initialScene = {
  background: { type: "solid", color: { r: 0, g: 0, b: 0, a: 1 } },
  children: [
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
};

function fixture(t, scene = initialScene, options = {}) {
  const globals = ["window", "Element", "HTMLElement", "WheelEvent"];
  const originals = globals.map((name) =>
    Object.getOwnPropertyDescriptor(globalThis, name),
  );
  const window = new EventTarget();
  Object.assign(globalThis, {
    window,
    Element: ElementStub,
    HTMLElement: HTMLElementStub,
    WheelEvent: { DOM_DELTA_PIXEL: 0, DOM_DELTA_LINE: 1, DOM_DELTA_PAGE: 2 },
  });
  const surface = new SurfaceStub();
  const view = {
    surface,
    overlay: { rectangles: [], labels: [], icons: [] },
    blockPointer: false,
    blockWheel: false,
    hasUiPointer: false,
    isLayerDragging: false,
    cancelLayerDrag() {
      const dragging = this.isLayerDragging;
      this.isLayerDragging = false;
      return dragging;
    },
    setUiOccluders() {},
    hitText() {
      return false;
    },
    selectText() {
      return false;
    },
    hitUi: () => false,
    handleUiPointer() {
      return this.blockPointer;
    },
    handleUiWheel() {
      return this.blockWheel;
    },
    clearUiHover() {},
    update(scene, selectedIds, state, camera) {
      this.selectedIds = [...selectedIds];
      this.selectedId = selectedIds.length === 1 ? selectedIds[0] : null;
      this.state = state;
      this.camera = { ...camera };
    },
    destroy() {},
  };
  useEditorView(view);
  const editor = createEditor(surface, scene, options);
  t.after(() => {
    editor.destroy();
    useEditorView(undefined);
    globals.forEach((name, index) => {
      if (originals[index])
        Object.defineProperty(globalThis, name, originals[index]);
      else delete globalThis[name];
    });
  });
  const pointerOn = (target, type, x, y, extra = {}) =>
    emit(target, type, {
      pointerId: 1,
      isPrimary: true,
      button: 0,
      buttons: type === "pointerdown" || type === "pointermove" ? 1 : 0,
      clientX: x,
      clientY: y,
      shiftKey: false,
      ...extra,
    });
  const pointer = (type, x, y, extra) => pointerOn(surface, type, x, y, extra);
  const windowPointer = (type, x, y, extra) =>
    pointerOn(window, type, x, y, extra);
  const key = (type, value, extra = {}) =>
    emit(window, type, {
      key: value,
      code: value === " " ? "Space" : value,
      target: surface,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      repeat: false,
      ...extra,
    });
  const wheel = (x, y, extra = {}) =>
    emit(surface, "wheel", {
      clientX: x,
      clientY: y,
      deltaX: 0,
      deltaY: 0,
      deltaMode: 0,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      ...extra,
    });
  const drag = (from, to) => {
    pointer("pointerdown", ...from);
    pointer("pointermove", ...to);
    pointer("pointerup", ...to);
  };
  const zoom2 = (x = 100, y = 100) =>
    wheel(x, y, { deltaY: -Math.log(2) / 0.002, ctrlKey: true });
  return {
    editor,
    view,
    surface,
    window,
    pointer,
    windowPointer,
    key,
    wheel,
    drag,
    zoom2,
  };
}

function animatedFixture(t) {
  let now = 0,
    requests = 0;
  const motion = createMotion(
    () => requests++,
    () => now,
  );
  const current = fixture(t, initialScene, {
    motion,
    clock: { invalidate: () => requests++ },
  });
  t.after(() => motion.destroy());
  return {
    ...current,
    motion,
    sample(time) {
      now = time;
      motion.sample(time);
      current.editor.updateMotion();
    },
    requests: () => requests,
    clearRequests() {
      requests = 0;
    },
  };
}

test("an opening camera is copied once, restored by reset, and not reapplied on later viewport changes", (t) => {
  const initialCamera = { x: 120, y: 80, zoom: 0.5 };
  const { editor, view, surface, wheel } = fixture(t, initialScene, {
    initialCamera,
  });
  assert.deepEqual(editor.camera, initialCamera);
  assert.notEqual(editor.camera, initialCamera);
  assert.deepEqual(view.selectedIds, []);
  assert.equal(view.state.canUndo, false);
  assert.deepEqual(editor.scene, initialScene);
  initialCamera.x = 999;
  assert.equal(
    editor.camera.x,
    120,
    "the caller cannot mutate the live camera through its initial value",
  );

  view.actions.select("shape");
  view.actions.duplicate();
  wheel(200, 200, { deltaX: 10, deltaY: 20 });
  const panned = { x: 110, y: 60, zoom: 0.5 };
  assert.deepEqual(editor.camera, panned);
  view.actions.reset();
  assert.deepEqual(editor.scene, initialScene);
  assert.deepEqual(editor.camera, { x: 120, y: 80, zoom: 0.5 });
  view.actions.undo();
  assert.equal(editor.scene.children.length, 2);
  assert.deepEqual(
    editor.camera,
    { x: 120, y: 80, zoom: 0.5 },
    "document undo does not restore camera history",
  );
  wheel(200, 200, { deltaX: 10, deltaY: 20 });
  assert.deepEqual(editor.camera, panned);
  surface.clientWidth = 1400;
  surface.clientHeight = 1000;
  editor.updateMotion();
  editor.setActive(false);
  editor.setActive(true);
  assert.deepEqual(
    editor.camera,
    panned,
    "resizing and screen changes do not refit the document",
  );
  view.actions.resetZoom();
  assert.equal(
    editor.camera.zoom,
    1,
    "reset zoom retains its 100 percent semantics",
  );
});

test("layer font edits retain fixed bounds, cancel drafts and undo a family change with its weight clamp", (t) => {
  const text = {
    type: "text",
    id: "text",
    x: 310,
    y: 100,
    width: 100,
    height: 30,
    sizing: "fixed",
    text: "Sample",
    fontSize: 16,
    fill: initialScene.background,
  };
  const { editor, view } = fixture(t, {
    ...initialScene,
    children: [...initialScene.children, text],
  });
  const { actions } = view;
  const layer = () => findNode(editor.scene, "text");
  actions.select("text");
  actions.setFontFamily("katagami-sans");
  assert.equal(
    view.state.canUndo,
    false,
    "choosing the implicit default is a no-op",
  );
  actions.beginPropertyEdit("fontWeight");
  actions.previewPropertyEdit(485);
  actions.previewPropertyEdit(637.5);
  assert.equal(layer().fontWeight, 637.5);
  actions.endPropertyEdit(false);
  assert.deepEqual(layer(), text);
  actions.beginPropertyEdit("fontWeight");
  actions.previewPropertyEdit(815.5);
  actions.endPropertyEdit(true);
  actions.setFontFamily("katagami-mono");
  assert.deepEqual(layer(), {
    ...text,
    fontFamily: "katagami-mono",
    fontWeight: 700,
  });
  actions.undo();
  assert.deepEqual(layer(), { ...text, fontWeight: 815.5 });
  actions.undo();
  assert.deepEqual(layer(), text);
  assert.equal(view.state.canUndo, false);
  actions.redo();
  actions.redo();
  actions.beginPropertyEdit("fontWeight");
  actions.previewPropertyEdit(587.25);
  actions.previewPropertyEdit(701);
  assert.equal(
    layer().fontWeight,
    587.25,
    "an invalid draft keeps the last valid preview",
  );
  actions.endPropertyEdit(true);
  actions.select("shape");
  assert.equal(actions.beginPropertyEdit("fontWeight"), false);
  actions.setFontFamily("katagami-serif");
  assert.deepEqual(layer(), {
    ...text,
    fontFamily: "katagami-mono",
    fontWeight: 587.25,
  });
});

test("Space-drag preserves selection and history, even when Space is released before the pointer", (t) => {
  const { editor, view, surface, pointer, key, wheel } = fixture(t);
  pointer("pointerdown", 200, 160);
  pointer("pointerup", 200, 160);
  assert.equal(view.selectedId, "shape");
  assert.equal(view.state.canUndo, false);

  assert.equal(key("keydown", " ").defaultPrevented, true);
  pointer("pointerdown", 200, 160);
  assert.equal(view.state.gesture, "pan");
  assert.equal(surface.hasPointerCapture(1), true);
  pointer("pointermove", 300, 260);
  assert.deepEqual(editor.camera, { x: 100, y: 100, zoom: 1 });
  assert.equal(
    wheel(300, 260, { deltaY: -200, ctrlKey: true }).defaultPrevented,
    true,
  );
  assert.deepEqual(editor.camera, { x: 100, y: 100, zoom: 1 });
  key("keyup", " ");
  assert.equal(surface.style.cursor, "grabbing");
  pointer("pointermove", 320, 270);
  pointer("pointerup", 320, 270);
  assert.deepEqual(editor.camera, { x: 120, y: 110, zoom: 1 });
  assert.deepEqual(editor.scene, initialScene);
  assert.equal(view.selectedId, "shape");
  assert.equal(view.state.gesture, null);
  assert.equal(view.state.canUndo, false);
  assert.equal(surface.hasPointerCapture(1), false);
});

test("Escape cancels pan and blur releases capture and the held Space state", (t) => {
  const { editor, view, surface, window, pointer, key } = fixture(t);
  for (const cancel of ["Escape", "blur"]) {
    key("keydown", " ");
    pointer("pointerdown", 200, 160);
    pointer("pointermove", 250, 190);
    assert.deepEqual(editor.camera, { x: 50, y: 30, zoom: 1 });
    if (cancel === "Escape") {
      key("keydown", "Escape");
      key("keyup", " ");
    } else emit(window, "blur");
    assert.deepEqual(editor.camera, { x: 0, y: 0, zoom: 1 });
    assert.equal(surface.hasPointerCapture(1), false);
    assert.equal(view.state.gesture, null);
    pointer("pointerdown", 200, 160);
    assert.equal(view.state.gesture, "move");
    pointer("pointercancel", 200, 160);
  }
  assert.equal(view.state.canUndo, false);
});

test("Ctrl-wheel zoom anchors the document point while ordinary and Shift wheels pan", (t) => {
  const { editor, view, wheel, zoom2 } = fixture(t);
  assert.equal(zoom2(300, 200).defaultPrevented, true);
  assert.deepEqual(editor.camera, { x: -300, y: -200, zoom: 2 });
  // The document point (300,200) remains under the pointer (300,200).
  assert.equal(300 * editor.camera.zoom + editor.camera.x, 300);
  assert.equal(200 * editor.camera.zoom + editor.camera.y, 200);
  wheel(500, 400, { deltaX: 30, deltaY: -40 });
  assert.deepEqual(editor.camera, { x: -330, y: -160, zoom: 2 });
  wheel(500, 400, { deltaY: 2, deltaMode: 1, shiftKey: true });
  assert.deepEqual(editor.camera, { x: -362, y: -160, zoom: 2 });
  assert.deepEqual(editor.scene, initialScene);
  assert.equal(view.state.canUndo, false);
});

test("pinching a shape rolls back its drag and keeps the world point under the moving midpoint", (t) => {
  const { editor, view, pointer } = fixture(t);
  const first = { pointerType: "touch", pointerId: 1 };
  const second = { pointerType: "touch", pointerId: 2, isPrimary: false };
  pointer("pointerdown", 180, 160, first);
  pointer("pointermove", 200, 160, first);
  assert.notDeepEqual(editor.scene, initialScene);
  pointer("pointerdown", 400, 160, second);
  assert.equal(view.state.gesture, "pinch");
  pointer("pointermove", 600, 160, second);
  assert.deepEqual(editor.camera, { x: -200, y: -160, zoom: 2 });
  assert.deepEqual(screenToWorld(editor.camera, { x: 400, y: 160 }), {
    x: 300,
    y: 160,
  });
  assert.deepEqual(editor.scene, initialScene);
  assert.deepEqual(view.selectedIds, []);
  assert.equal(view.state.canUndo, false);
  pointer("pointerup", 600, 160, second);
  pointer("pointermove", 220, 180, first);
  pointer("pointerup", 220, 180, first);
  assert.equal(view.state.gesture, null);
  assert.deepEqual(view.selectedIds, []);
  assert.deepEqual(editor.scene, initialScene);
  pointer("pointerdown", 200, 160, first);
  pointer("pointerup", 200, 160, first);
  assert.deepEqual(view.selectedIds, ["shape"]);
});

test("pinching during rectangle placement preserves the tool and leaves no new shape or undo step", (t) => {
  const { editor, view, pointer } = fixture(t);
  view.actions.setTool("rectangle");
  const first = { pointerType: "touch" };
  const second = { pointerType: "touch", pointerId: 2, isPrimary: false };
  pointer("pointerdown", 400, 400, first);
  pointer("pointermove", 450, 450, first);
  assert.equal(editor.scene.children.length, 2);
  pointer("pointerdown", 550, 450, second);
  pointer("pointermove", 500, 450, second);
  assert.equal(editor.camera.zoom, 0.5);
  pointer("pointerup", 450, 450, first);
  pointer("pointerup", 500, 450, second);
  assert.deepEqual(editor.scene, initialScene);
  assert.equal(view.state.tool, "rectangle");
  assert.equal(view.state.canUndo, false);
});

test("a second touch on editor chrome leaves the first touch in control of its drag", (t) => {
  const { editor, view, pointer } = fixture(t);
  view.hitUi = ({ x }) => x > 500;
  const first = { pointerType: "touch" };
  const second = { pointerType: "touch", pointerId: 2, isPrimary: false };
  pointer("pointerdown", 200, 160, first);
  pointer("pointerdown", 600, 160, second);
  pointer("pointermove", 700, 160, second);
  pointer("pointerup", 700, 160, second);
  assert.equal(view.state.gesture, "move");
  pointer("pointerup", 250, 180, first);
  assert.deepEqual(editor.camera, { x: 0, y: 0, zoom: 1 });
  assert.notDeepEqual(editor.scene, initialScene);
  assert.equal(view.state.canUndo, true);
});

test("clamped pinch keeps its focal point and switching screens releases both touches", (t) => {
  const { editor, view, surface, pointer } = fixture(t);
  const first = { pointerType: "touch", pointerId: 1 };
  const second = { pointerType: "touch", pointerId: 2, isPrimary: false };
  pointer("pointerdown", 450, 300, first);
  pointer("pointerdown", 550, 300, second);
  for (const [right, zoom] of [
    [1450, MAX_ZOOM],
    [451, MIN_ZOOM],
  ]) {
    pointer("pointermove", right, 300, second);
    assert.equal(editor.camera.zoom, zoom);
    assert.deepEqual(
      screenToWorld(editor.camera, { x: (450 + right) / 2, y: 300 }),
      { x: 500, y: 300 },
    );
  }
  const displayed = { ...editor.camera };
  editor.setActive(false);
  assert.equal(surface.captures.size, 0);
  pointer("pointerup", 450, 300, first);
  pointer("pointerup", 550, 300, second);
  editor.setActive(true);
  assert.deepEqual(editor.camera, displayed);
  assert.equal(view.state.gesture, null);
  const x = displayed.x + 200 * displayed.zoom;
  const y = displayed.y + 160 * displayed.zoom;
  pointer("pointerdown", x, y, first);
  pointer("pointerup", x, y, first);
  assert.deepEqual(view.selectedIds, ["shape"]);
  assert.equal(view.state.canUndo, false);
});

test("zoom actions step from arbitrary wheel magnification through presets and keep the canvas center fixed", (t) => {
  const { editor, view, surface, wheel } = fixture(t);
  const center = { x: surface.clientWidth / 2, y: surface.clientHeight / 2 };
  wheel(220, 180, { deltaX: 35, deltaY: -20 });
  wheel(220, 180, { ctrlKey: true, deltaY: -Math.log(1.37) / 0.002 });
  assert.ok(Math.abs(editor.camera.zoom - 1.37) < 1e-9);
  const anchored = screenToWorld(editor.camera, center);
  function change(action, expected) {
    view.actions[action]();
    assert.equal(editor.camera.zoom, expected);
    const current = screenToWorld(editor.camera, center);
    assert.ok(
      Math.abs(current.x - anchored.x) < 1e-9 &&
        Math.abs(current.y - anchored.y) < 1e-9,
      `${action} preserves the world point at the canvas center`,
    );
  }
  change("zoomIn", 1.5);
  change("zoomOut", 1.25);
  for (const zoom of [1, 0.75, 0.5, 0.25, MIN_ZOOM]) change("zoomOut", zoom);
  const minimum = { ...editor.camera };
  change("zoomOut", MIN_ZOOM);
  assert.deepEqual(editor.camera, minimum);
  for (const zoom of [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, MAX_ZOOM])
    change("zoomIn", zoom);
  const maximum = { ...editor.camera };
  change("zoomIn", MAX_ZOOM);
  assert.deepEqual(editor.camera, maximum);
  change("resetZoom", 1);
  assert.deepEqual(editor.scene, initialScene);
  assert.equal(view.state.canUndo, false);
});

test("zoom changes preserve selection, drawing mode, pending redo and the panned center", (t) => {
  const { editor, view, surface, drag, wheel, zoom2 } = fixture(t);
  drag([200, 160], [220, 170]);
  const edited = structuredClone(editor.scene);
  view.actions.undo();
  view.actions.select("shape");
  view.actions.setTool("rectangle");
  wheel(300, 250, { deltaX: 37, deltaY: -21 });
  zoom2(300, 250);
  const center = { x: surface.clientWidth / 2, y: surface.clientHeight / 2 };
  const anchored = screenToWorld(editor.camera, center);
  for (const action of ["zoomIn", "zoomOut", "resetZoom"]) {
    view.actions[action]();
    const current = screenToWorld(editor.camera, center);
    assert.ok(
      Math.abs(current.x - anchored.x) < 1e-9 &&
        Math.abs(current.y - anchored.y) < 1e-9,
    );
    assert.deepEqual(editor.scene, initialScene);
    assert.deepEqual(view.selectedIds, ["shape"]);
    assert.equal(view.state.tool, "rectangle");
    assert.equal(view.state.canUndo, false);
    assert.equal(view.state.canRedo, true);
  }
  assert.equal(editor.camera.zoom, 1);
  assert.notDeepEqual(
    editor.camera,
    { x: 0, y: 0, zoom: 1 },
    "reset zoom preserves the panned center",
  );
  const camera = { ...editor.camera };
  view.actions.redo();
  assert.deepEqual(editor.scene, edited);
  assert.deepEqual(editor.camera, camera);
  view.actions.undo();
  assert.deepEqual(editor.scene, initialScene);
  assert.deepEqual(editor.camera, camera);
});

test("zoom actions cannot interrupt canvas gestures, captured controls, layer drags or inactive screens", (t) => {
  const { editor, view, surface, pointer, key, zoom2 } = fixture(t);
  zoom2();
  function blocked() {
    const camera = { ...editor.camera },
      scene = structuredClone(editor.scene);
    const gesture = view.state.gesture,
      captures = [...surface.captures];
    for (const action of ["zoomIn", "zoomOut", "resetZoom"]) {
      view.actions[action]();
      assert.deepEqual(editor.camera, camera);
      assert.deepEqual(editor.scene, scene);
      assert.equal(view.state.gesture, gesture);
      assert.deepEqual([...surface.captures], captures);
    }
  }
  pointer("pointerdown", 300, 220);
  pointer("pointermove", 320, 230);
  assert.equal(view.state.gesture, "move");
  blocked();
  key("keydown", "Escape");
  key("keydown", " ");
  pointer("pointerdown", 600, 500);
  pointer("pointermove", 620, 520);
  assert.equal(view.state.gesture, "pan");
  blocked();
  key("keydown", "Escape");
  key("keyup", " ");
  pointer("pointerdown", 40, 40);
  pointer("pointermove", 80, 80);
  assert.equal(view.state.gesture, "marquee");
  blocked();
  key("keydown", "Escape");
  view.actions.setTool("rectangle");
  pointer("pointerdown", 600, 400);
  pointer("pointermove", 650, 450);
  assert.equal(view.state.gesture, "draw");
  blocked();
  key("keydown", "Escape");
  view.hasUiPointer = true;
  blocked();
  view.hasUiPointer = false;
  view.isLayerDragging = true;
  blocked();
  view.isLayerDragging = false;
  editor.setActive(false);
  blocked();
  editor.setActive(true);
  view.actions.resetZoom();
  assert.equal(
    editor.camera.zoom,
    1,
    "zoom resumes after the editor becomes idle and active",
  );
  assert.equal(view.state.canUndo, false);
});

test("animated zoom updates camera and view on the shared sample while preserving center, document and history", (t) => {
  const {
    editor,
    view,
    surface,
    drag,
    wheel,
    sample,
    requests,
    clearRequests,
  } = animatedFixture(t);
  drag([200, 160], [220, 170]);
  const edited = structuredClone(editor.scene);
  view.actions.undo();
  view.actions.select("shape");
  view.actions.setTool("rectangle");
  wheel(250, 180, { deltaX: 35, deltaY: -20 });
  wheel(250, 180, { ctrlKey: true, deltaY: -Math.log(1.37) / 0.002 });
  const start = { ...editor.camera };
  const center = { x: surface.clientWidth / 2, y: surface.clientHeight / 2 };
  const anchored = screenToWorld(start, center);
  clearRequests();
  view.actions.zoomIn();
  assert.deepEqual(
    editor.camera,
    start,
    "the action starts at the displayed camera",
  );
  assert.ok(requests() > 0, "Motion wakes the shared frame clock");
  let previous = start.zoom;
  for (const time of [45, 90, 135]) {
    clearRequests();
    sample(time);
    assert.ok(editor.camera.zoom > previous && editor.camera.zoom < 1.5);
    assert.equal(
      requests(),
      1,
      "only Motion requests the next animation frame",
    );
    previous = editor.camera.zoom;
    assert.deepEqual(
      view.camera,
      editor.camera,
      "view geometry and displayed camera use the same sample",
    );
    const point = screenToWorld(editor.camera, center);
    assert.ok(
      Math.abs(point.x - anchored.x) < 1e-9 &&
        Math.abs(point.y - anchored.y) < 1e-9,
    );
    assert.deepEqual(editor.scene, initialScene);
    assert.deepEqual(view.selectedIds, ["shape"]);
    assert.equal(view.state.tool, "rectangle");
    assert.equal(view.state.canUndo, false);
    assert.equal(view.state.canRedo, true);
  }
  sample(180);
  assert.equal(editor.camera.zoom, 1.5);
  assert.deepEqual(view.camera, editor.camera);
  clearRequests();
  sample(360);
  sample(540);
  assert.equal(
    requests(),
    0,
    "settled zoom does not keep the frame clock awake",
  );
  view.actions.redo();
  assert.deepEqual(
    editor.scene,
    edited,
    "animation leaves the existing redo entry intact",
  );
  assert.equal(editor.camera.zoom, 1.5);
});

test("rapid zoom actions step from their pending target and reverse or reset from the displayed sample", (t) => {
  const { editor, view, pointer, sample } = animatedFixture(t);
  view.actions.zoomIn();
  view.blockPointer = true;
  pointer("pointerdown", 850, 40);
  pointer("pointerup", 850, 40);
  view.actions.zoomIn();
  view.actions.zoomIn();
  assert.equal(editor.camera.zoom, 1);
  sample(60);
  const rising = { ...editor.camera };
  assert.ok(
    rising.zoom > 1.5 && rising.zoom < 2,
    "three rapid clicks target 200%",
  );
  view.actions.zoomOut();
  assert.deepEqual(
    editor.camera,
    rising,
    "reversing does not jump to a pending destination",
  );
  sample(90);
  assert.ok(editor.camera.zoom < rising.zoom && editor.camera.zoom > 1.5);
  sample(240);
  assert.equal(
    editor.camera.zoom,
    1.5,
    "Zoom out steps down from the pending 200% target",
  );
  view.actions.resetZoom();
  assert.equal(editor.camera.zoom, 1.5);
  sample(300);
  const resetting = { ...editor.camera };
  assert.ok(resetting.zoom > 1 && resetting.zoom < 1.25);
  view.actions.zoomIn();
  assert.deepEqual(editor.camera, resetting);
  sample(480);
  assert.equal(
    editor.camera.zoom,
    1.25,
    "Zoom in steps from the pending reset target",
  );
  view.actions.resetZoom();
  sample(660);
  assert.equal(editor.camera.zoom, 1);
  assert.ok(
    Math.abs(editor.camera.x) < 1e-9 && Math.abs(editor.camera.y) < 1e-9,
  );
});

test("reduced motion snaps new zoom actions and settles an animation already in progress", (t) => {
  const { editor, view, motion, sample, clearRequests, requests } =
    animatedFixture(t);
  motion.setReducedMotion(true);
  view.actions.zoomIn();
  assert.equal(editor.camera.zoom, 1.25);
  view.actions.resetZoom();
  assert.equal(editor.camera.zoom, 1);
  motion.setReducedMotion(false);
  view.actions.zoomIn();
  sample(60);
  assert.ok(editor.camera.zoom > 1 && editor.camera.zoom < 1.25);
  motion.setReducedMotion(true);
  editor.updateMotion();
  assert.equal(editor.camera.zoom, 1.25);
  assert.deepEqual(view.camera, editor.camera);
  clearRequests();
  sample(360);
  assert.equal(requests(), 0);
});

test("direct wheel panning and zooming interrupt animation at the displayed camera", (t) => {
  const { editor, view, wheel, sample, clearRequests, requests } =
    animatedFixture(t);
  for (let step = 0; step < 4; step++) view.actions.zoomIn();
  sample(30);
  const displayed = { ...editor.camera };
  assert.ok(displayed.zoom > 1.5 && displayed.zoom < 2);
  wheel(300, 250, { deltaX: 25, deltaY: -10 });
  assert.deepEqual(editor.camera, {
    x: displayed.x - 25,
    y: displayed.y + 10,
    zoom: displayed.zoom,
  });
  const panned = { ...editor.camera };
  clearRequests();
  sample(300);
  assert.deepEqual(editor.camera, panned);
  assert.equal(requests(), 0);
  view.actions.zoomIn();
  sample(480);
  assert.equal(
    editor.camera.zoom,
    2,
    "new steps use the interrupted value, not the abandoned 300% target",
  );

  view.actions.zoomIn();
  sample(540);
  const anchor = { x: 300, y: 250 };
  const before = screenToWorld(editor.camera, anchor);
  const zoom = editor.camera.zoom;
  wheel(anchor.x, anchor.y, { ctrlKey: true, deltaY: 100 });
  assert.equal(editor.camera.zoom, zoom * Math.exp(-0.2));
  const after = screenToWorld(editor.camera, anchor);
  assert.ok(
    Math.abs(after.x - before.x) < 1e-9 && Math.abs(after.y - before.y) < 1e-9,
  );
  const pinched = { ...editor.camera };
  clearRequests();
  sample(900);
  assert.deepEqual(editor.camera, pinched);
  assert.equal(requests(), 0);
});

for (const kind of ["move", "pan", "marquee"]) {
  test(`starting a ${kind} freezes animated zoom before capturing document coordinates`, (t) => {
    const { editor, view, pointer, key, sample } = animatedFixture(t);
    view.actions.zoomIn();
    sample(60);
    const displayed = { ...editor.camera };
    const start =
      kind === "move"
        ? [
            200 * displayed.zoom + displayed.x,
            160 * displayed.zoom + displayed.y,
          ]
        : [700, 500];
    if (kind === "pan") key("keydown", " ");
    pointer("pointerdown", ...start);
    assert.equal(view.state.gesture, kind);
    sample(300);
    assert.deepEqual(editor.camera, displayed);
    pointer("pointermove", start[0] + 20, start[1] + 10);
    pointer("pointerup", start[0] + 20, start[1] + 10);
    if (kind === "pan") {
      key("keyup", " ");
      assert.deepEqual(editor.camera, {
        ...displayed,
        x: displayed.x + 20,
        y: displayed.y + 10,
      });
    } else {
      assert.deepEqual(editor.camera, displayed);
      if (kind === "move") {
        const transform = editor.scene.children[0].transform;
        assert.ok(Math.abs(transform.tx - 20 / displayed.zoom) < 1e-9);
        assert.ok(Math.abs(transform.ty - 10 / displayed.zoom) < 1e-9);
      }
    }
  });
}

for (const interruption of [
  "blur",
  "deactivate",
  "reset",
  "destroy",
  "resize",
  "layer drag",
]) {
  test(`${interruption} disposes an unfinished zoom without a late camera change`, (t) => {
    const { editor, view, surface, window, sample, requests, clearRequests } =
      animatedFixture(t);
    view.actions.zoomIn();
    sample(60);
    assert.ok(editor.camera.zoom > 1 && editor.camera.zoom < 1.25);
    if (interruption === "blur") emit(window, "blur");
    else if (interruption === "deactivate") editor.setActive(false);
    else if (interruption === "reset") view.actions.reset();
    else if (interruption === "destroy") editor.destroy();
    else if (interruption === "resize") {
      surface.clientWidth = 800;
      editor.updateMotion();
    } else {
      view.isLayerDragging = true;
      editor.updateMotion();
    }
    const stopped = { ...editor.camera };
    if (interruption === "reset")
      assert.deepEqual(stopped, { x: 0, y: 0, zoom: 1 });
    clearRequests();
    sample(360);
    sample(720);
    assert.deepEqual(editor.camera, stopped);
    assert.equal(requests(), 0);
    if (interruption === "deactivate") {
      editor.setActive(true);
      sample(900);
      assert.deepEqual(
        editor.camera,
        stopped,
        "returning to the screen does not resume the old target",
      );
    }
  });
}

test("at 200% zoom, body movement, resize and drawing use document coordinates", (t) => {
  const { editor, view, pointer, key, drag, zoom2 } = fixture(t);
  zoom2();
  drag([300, 220], [340, 240]);
  assert.equal(view.selectedId, "shape");
  assert.deepEqual(editor.scene.children[0].transform, {
    a: 1,
    b: 0,
    c: 0,
    d: 1,
    tx: 20,
    ty: 10,
  });

  // Screen southeast is (540,360); a 40px drag adds only 20 document units.
  drag([540, 360], [580, 400]);
  const resized = editor.scene.children[0];
  for (const [key, expected] of Object.entries({
    x: 100,
    y: 100,
    width: 220,
    height: 140,
  })) {
    assert.ok(
      Math.abs(resized[key] - expected) < 1e-9,
      `${key}: expected ${expected}, got ${resized[key]}`,
    );
  }
  assert.equal(resized.cornerRadius, 10);

  pointer("pointerdown", 600, 400); // Twenty screen pixels from the corner: rotation ring.
  assert.equal(view.state.gesture, "rotate");
  pointer("pointerup", 600, 400);
  pointer("pointerdown", 588, 400); // Eight screen pixels from it: resize disk.
  assert.equal(view.state.gesture, "resize");
  pointer("pointerup", 588, 400);

  key("keydown", "r");
  drag([500, 500], [620, 580]);
  const drawn = editor.scene.children[1];
  assert.deepEqual(
    [drawn.x, drawn.y, drawn.width, drawn.height],
    [300, 300, 60, 40],
  );
  assert.equal(view.state.tool, "select");
  assert.deepEqual(editor.camera, { x: -100, y: -100, zoom: 2 });
});

test("a small rectangle drawn at high zoom resizes without jumping to an eight-unit minimum", (t) => {
  const { editor, key, drag, zoom2 } = fixture(t);
  zoom2();
  key("keydown", "r");
  drag([500, 500], [508, 508]);
  assert.equal(editor.scene.children.length, 2);
  assert.equal(editor.scene.children[1].width, 4);
  drag([508, 508], [510, 510]);
  assert.equal(editor.scene.children[1].width, 5);
  assert.equal(editor.scene.children[1].height, 5);
});

test("undo and redo change document edits without restoring an earlier camera", (t) => {
  const { editor, view, drag, wheel, key, zoom2 } = fixture(t);
  drag([200, 160], [220, 170]);
  assert.equal(view.state.canUndo, true);
  wheel(300, 250, { deltaX: 50, deltaY: 75 });
  zoom2(300, 250);
  const camera = { ...editor.camera };
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, initialScene);
  assert.deepEqual(editor.camera, camera);
  assert.equal(view.state.canUndo, false);
  assert.equal(view.state.canRedo, true);
  key("keydown", "z", { ctrlKey: true, shiftKey: true });
  assert.equal(editor.scene.children[0].transform.tx, 20);
  assert.equal(editor.scene.children[0].transform.ty, 10);
  assert.deepEqual(editor.camera, camera);
});

test("UI-consumed input and Space on a semantic button do not start camera gestures", (t) => {
  const { editor, view, pointer, key, wheel } = fixture(t);
  view.blockPointer = true;
  view.blockWheel = true;
  key("keydown", " ");
  pointer("pointerdown", 850, 50);
  pointer("pointermove", 950, 80);
  pointer("pointerup", 950, 80);
  key("keyup", " ");
  wheel(850, 50, { deltaY: 80 });
  wheel(850, 50, { deltaY: -200, ctrlKey: true });
  assert.deepEqual(editor.camera, { x: 0, y: 0, zoom: 1 });
  assert.deepEqual(editor.scene, initialScene);
  assert.equal(view.state.gesture, null);

  const button = new HTMLElementStub();
  button.closest = (selector) => (selector.includes("button") ? button : null);
  assert.equal(key("keydown", " ", { target: button }).defaultPrevented, false);
  view.blockPointer = false;
  pointer("pointerdown", 200, 160);
  assert.equal(view.state.gesture, "move");
  pointer("pointerup", 200, 160);
});

const transformGestures = [
  {
    kind: "move",
    start: [200, 160],
    preview: [230, 180],
    release: [250, 200],
    assertFinal(node) {
      assert.deepEqual(node.transform, {
        a: 1,
        b: 0,
        c: 0,
        d: 1,
        tx: 50,
        ty: 40,
      });
    },
  },
  {
    kind: "resize",
    start: [300, 220],
    preview: [320, 240],
    release: [340, 250],
    assertFinal(node) {
      assert.deepEqual(
        [node.x, node.y, node.width, node.height],
        [100, 100, 240, 150],
      );
    },
  },
  {
    kind: "rotate",
    start: [320, 220],
    preview: [290, 250],
    release: [140, 280],
    assertFinal(node) {
      // A quarter turn about (200,160), starting in the southeast rotation ring.
      for (const [key, expected] of Object.entries({
        a: 0,
        b: 1,
        c: -1,
        d: 0,
        tx: 360,
        ty: -40,
      })) {
        assert.ok(
          Math.abs(node.transform[key] - expected) < 1e-9,
          `${key}: ${node.transform[key]}`,
        );
      }
    },
  },
];

for (const scenario of transformGestures) {
  test(`${scenario.kind} commits the release position once, including subsequent capture-loss events`, (t) => {
    const { editor, view, pointer, key } = fixture(t);
    pointer("pointerdown", 200, 160);
    pointer("pointerup", 200, 160);
    pointer("pointerdown", ...scenario.start);
    assert.equal(view.state.gesture, scenario.kind);
    pointer("pointermove", ...scenario.preview);
    pointer("pointerup", ...scenario.release);
    scenario.assertFinal(editor.scene.children[0]);
    const committed = structuredClone(editor.scene);
    pointer("lostpointercapture", 0, 0);
    pointer("pointerup", ...scenario.preview);
    assert.deepEqual(editor.scene, committed);
    assert.equal(view.state.gesture, null);
    key("keydown", "z", { ctrlKey: true });
    assert.deepEqual(editor.scene, initialScene);
    assert.equal(
      view.state.canUndo,
      false,
      "the completed drag creates exactly one undo entry",
    );
    key("keydown", "z", { ctrlKey: true, shiftKey: true });
    assert.deepEqual(editor.scene, committed);
  });

  for (const interruption of ["lostpointercapture", "pointercancel", "blur"]) {
    test(`${scenario.kind} preserves its last preview after ${interruption}`, (t) => {
      const { editor, view, surface, window, pointer, key } = fixture(t);
      pointer("pointerdown", 200, 160);
      pointer("pointerup", 200, 160);
      pointer("pointerdown", ...scenario.start);
      pointer("pointermove", ...scenario.preview);
      const preview = structuredClone(editor.scene);
      assert.notDeepEqual(preview, initialScene);
      if (interruption === "lostpointercapture") surface.captures.delete(1);
      // Lifecycle-event coordinates are not a final input sample and may be zero.
      if (interruption === "blur") emit(window, "blur");
      else pointer(interruption, 0, 0);
      assert.deepEqual(editor.scene, preview);
      assert.equal(view.state.gesture, null);
      assert.equal(view.state.canUndo, true);
      pointer("pointermove", ...scenario.release, { buttons: 0 });
      pointer("pointerup", ...scenario.release);
      assert.deepEqual(
        editor.scene,
        preview,
        "late input cannot resume the finished drag",
      );
      key("keydown", "z", { ctrlKey: true });
      assert.deepEqual(editor.scene, initialScene);
      assert.equal(
        view.state.canUndo,
        false,
        "interruption commits only one undo entry",
      );
    });
  }
}

test("a release outside the SVG applies its final coordinates once and ignores other pointers", (t) => {
  const { editor, view, pointer, windowPointer, key } = fixture(t);
  pointer("pointerdown", 200, 160);
  pointer("pointermove", 230, 180);
  windowPointer("pointerup", 900, 700, { pointerId: 2 });
  assert.equal(view.state.gesture, "move");
  assert.equal(editor.scene.children[0].transform.tx, 30);
  windowPointer("pointerup", 1200, 900);
  assert.equal(view.state.gesture, null);
  assert.deepEqual(editor.scene.children[0].transform, {
    a: 1,
    b: 0,
    c: 0,
    d: 1,
    tx: 1000,
    ty: 740,
  });
  const committed = structuredClone(editor.scene);
  pointer("pointerup", 1200, 900);
  pointer("lostpointercapture", 0, 0);
  assert.deepEqual(editor.scene, committed);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, initialScene);
  assert.equal(view.state.canUndo, false);
});

for (const buttons of [0, 2]) {
  test(`a move with buttons=${buttons} finishes a missed release without applying hover coordinates`, (t) => {
    const { editor, view, surface, pointer, drag, key } = fixture(t);
    pointer("pointerdown", 200, 160);
    pointer("pointermove", 230, 180);
    const preview = structuredClone(editor.scene);
    pointer("pointermove", 900, 700, { buttons: 0, pointerId: 2 });
    assert.equal(
      view.state.gesture,
      "move",
      "another pointer cannot finish this gesture",
    );
    pointer("pointermove", 900, 700, { buttons });
    assert.deepEqual(editor.scene, preview);
    assert.equal(view.state.gesture, null);
    assert.equal(surface.hasPointerCapture(1), false);
    pointer("pointerup", 900, 700);
    drag([230, 180], [240, 190]);
    assert.equal(editor.scene.children[0].transform.tx, 40);
    assert.equal(editor.scene.children[0].transform.ty, 30);
    key("keydown", "z", { ctrlKey: true });
    assert.deepEqual(editor.scene, preview);
    key("keydown", "z", { ctrlKey: true });
    assert.deepEqual(editor.scene, initialScene);
    assert.equal(view.state.canUndo, false);
  });
}

test("Escape and Undo remain explicit cancellation rather than committing an unfinished edit", (t) => {
  const { editor, view, pointer, key } = fixture(t);
  for (const cancel of ["Escape", "z"]) {
    pointer("pointerdown", 200, 160);
    pointer("pointermove", 250, 200);
    key("keydown", cancel, { ctrlKey: cancel === "z" });
    assert.deepEqual(editor.scene, initialScene);
    assert.equal(view.state.gesture, null);
    assert.equal(view.state.canUndo, false);
    pointer("lostpointercapture", 0, 0);
    pointer("pointerup", 250, 200);
    assert.deepEqual(editor.scene, initialScene);
    assert.equal(view.state.canUndo, false);
  }
});

test("a missed pan release keeps the last camera position without adding document history", (t) => {
  const { editor, view, surface, pointer, key } = fixture(t);
  key("keydown", " ");
  pointer("pointerdown", 500, 400);
  pointer("pointermove", 550, 430);
  key("keyup", " ");
  pointer("pointermove", 900, 700, { buttons: 0 });
  assert.deepEqual(editor.camera, { x: 50, y: 30, zoom: 1 });
  assert.equal(view.state.gesture, null);
  assert.equal(surface.hasPointerCapture(1), false);
  pointer("pointerup", 900, 700);
  assert.deepEqual(editor.camera, { x: 50, y: 30, zoom: 1 });
  assert.deepEqual(editor.scene, initialScene);
  assert.equal(view.state.canUndo, false);
});

test("a fresh press after a missed release starts a separate undoable gesture", (t) => {
  const { editor, view, pointer, key } = fixture(t);
  pointer("pointerdown", 200, 160);
  pointer("pointermove", 230, 180);
  const first = structuredClone(editor.scene);
  pointer("pointerdown", 900, 700, { pointerId: 2 });
  assert.equal(view.state.gesture, "move");
  assert.deepEqual(editor.scene, first);
  // No release or button-up hover arrives before the next primary press.
  pointer("pointerdown", 250, 200);
  assert.deepEqual(
    editor.scene,
    first,
    "new press coordinates must not change the old edit",
  );
  pointer("pointermove", 270, 210);
  pointer("pointerup", 270, 210);
  assert.equal(editor.scene.children[0].transform.tx, 50);
  assert.equal(editor.scene.children[0].transform.ty, 30);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, first);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, initialScene);
  assert.equal(view.state.canUndo, false);
});

test("property editing requires a selection and cannot start during a document or camera drag", (t) => {
  const { editor, view, pointer, key } = fixture(t);
  const actions = view.actions;
  assert.equal(actions.beginPropertyEdit("width"), false);
  actions.previewPropertyEdit(300);
  actions.endPropertyEdit(true);
  assert.deepEqual(editor.scene, initialScene);
  pointer("pointerdown", 200, 160);
  assert.equal(actions.beginPropertyEdit("width"), false);
  pointer("pointerup", 200, 160);
  key("keydown", " ");
  pointer("pointerdown", 500, 400);
  assert.equal(actions.beginPropertyEdit("height"), false);
  pointer("pointerup", 500, 400);
  key("keyup", " ");
  assert.equal(actions.beginPropertyEdit("width"), true);
  actions.endPropertyEdit(false);
  assert.equal(view.state.canUndo, false);
});

test("repeated property previews commit one undo step in document units at any camera zoom", (t) => {
  const { editor, view, pointer, key, zoom2 } = fixture(t);
  pointer("pointerdown", 200, 160);
  pointer("pointerup", 200, 160);
  zoom2();
  const camera = { ...editor.camera };
  const actions = view.actions;
  assert.equal(actions.beginPropertyEdit("width"), true);
  for (const width of [250, 270, 300]) actions.previewPropertyEdit(width);
  assert.equal(editor.scene.children[0].width, 300);
  assert.equal(editor.scene.children[0].x, 100);
  assert.equal(editor.scene.children[0].height, 120);
  assert.equal(editor.scene.children[0].cornerRadius, 10);
  assert.equal(
    view.state.canUndo,
    false,
    "previews do not create history entries",
  );
  actions.endPropertyEdit(true);
  const committed = structuredClone(editor.scene);
  assert.equal(view.state.canUndo, true);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, initialScene);
  assert.deepEqual(editor.camera, camera);
  assert.equal(view.state.canUndo, false, "all previews are one edit");
  key("keydown", "z", { ctrlKey: true, shiftKey: true });
  assert.deepEqual(editor.scene, committed);
  assert.deepEqual(editor.camera, camera);
});

test("property cancellation restores the original and invalid previews leave the latest valid value intact", (t) => {
  const { editor, view, pointer } = fixture(t);
  pointer("pointerdown", 200, 160);
  pointer("pointerup", 200, 160);
  const actions = view.actions;
  assert.equal(actions.beginPropertyEdit("height"), true);
  actions.previewPropertyEdit(180);
  for (const value of [NaN, Infinity, -Infinity, -1, 0, 1_000_001]) {
    actions.previewPropertyEdit(value);
    assert.equal(editor.scene.children[0].height, 180);
  }
  actions.endPropertyEdit(false);
  assert.deepEqual(editor.scene, initialScene);
  assert.equal(view.state.canUndo, false);
  actions.previewPropertyEdit(900);
  actions.endPropertyEdit(true);
  assert.deepEqual(
    editor.scene,
    initialScene,
    "late callbacks cannot resume a finished edit",
  );
  assert.equal(view.state.canUndo, false);
});

test("radius-only edits enter history and unchanged property edits do not", (t) => {
  const { editor, view, pointer, key } = fixture(t);
  pointer("pointerdown", 200, 160);
  pointer("pointerup", 200, 160);
  const actions = view.actions;
  actions.beginPropertyEdit("width");
  actions.previewPropertyEdit(240);
  actions.previewPropertyEdit(200);
  actions.endPropertyEdit(true);
  assert.deepEqual(editor.scene, initialScene);
  assert.equal(view.state.canUndo, false);
  actions.beginPropertyEdit("cornerRadius");
  actions.previewPropertyEdit(35);
  actions.previewPropertyEdit(40);
  actions.endPropertyEdit(true);
  assert.equal(editor.scene.children[0].cornerRadius, 40);
  assert.equal(view.state.canUndo, true);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, initialScene);
  assert.equal(view.state.canUndo, false);
  key("keydown", "z", { ctrlKey: true, shiftKey: true });
  assert.equal(editor.scene.children[0].cornerRadius, 40);
});

test("selection and tool changes finish a property edit before accepting other actions", (t) => {
  const { editor, view, pointer, key } = fixture(t);
  pointer("pointerdown", 200, 160);
  pointer("pointerup", 200, 160);
  const actions = view.actions;
  actions.beginPropertyEdit("width");
  actions.previewPropertyEdit(260);
  actions.select("missing");
  assert.equal(view.selectedId, null);
  assert.equal(editor.scene.children[0].width, 260);
  actions.previewPropertyEdit(999);
  assert.equal(editor.scene.children[0].width, 260);
  key("keydown", "z", { ctrlKey: true });
  assert.equal(view.selectedId, "shape");
  assert.deepEqual(editor.scene, initialScene);
  assert.equal(view.state.canUndo, false);
  actions.beginPropertyEdit("height");
  actions.previewPropertyEdit(170);
  actions.setTool("rectangle");
  assert.equal(view.state.tool, "rectangle");
  assert.equal(editor.scene.children[0].height, 170);
  actions.previewPropertyEdit(999);
  assert.equal(editor.scene.children[0].height, 170);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, initialScene);
  assert.equal(view.state.canUndo, false);
});

test("deleting during a property edit records the value edit and deletion as separate undo steps", (t) => {
  const { editor, view, pointer, key } = fixture(t);
  pointer("pointerdown", 200, 160);
  pointer("pointerup", 200, 160);
  const actions = view.actions;
  actions.beginPropertyEdit("width");
  actions.previewPropertyEdit(250);
  actions.deleteSelection();
  assert.equal(editor.scene.children.length, 0);
  actions.previewPropertyEdit(999);
  actions.endPropertyEdit(true);
  assert.equal(editor.scene.children.length, 0);
  key("keydown", "z", { ctrlKey: true });
  assert.equal(editor.scene.children[0].width, 250);
  assert.equal(view.selectedId, "shape");
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, initialScene);
  assert.equal(view.state.canUndo, false);
});

test("Escape and Undo cancel the pending property edit before touching earlier history", (t) => {
  const { editor, view, pointer, key } = fixture(t);
  pointer("pointerdown", 200, 160);
  pointer("pointerup", 200, 160);
  const actions = view.actions;
  actions.beginPropertyEdit("cornerRadius");
  actions.previewPropertyEdit(40);
  actions.endPropertyEdit(true);
  const previous = structuredClone(editor.scene);
  for (const cancel of ["Escape", "z"]) {
    actions.beginPropertyEdit("width");
    actions.previewPropertyEdit(320);
    key("keydown", cancel, { ctrlKey: cancel === "z" });
    assert.deepEqual(editor.scene, previous);
    assert.equal(view.selectedId, "shape");
    assert.equal(
      view.state.canUndo,
      true,
      "cancelling leaves earlier history intact",
    );
    actions.previewPropertyEdit(999);
    assert.deepEqual(editor.scene, previous);
  }
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, initialScene);
  assert.equal(view.state.canUndo, false);
});

test("starting a document drag commits a pending property edit as its own history step", (t) => {
  const { editor, view, pointer, drag, key } = fixture(t);
  pointer("pointerdown", 200, 160);
  pointer("pointerup", 200, 160);
  view.actions.beginPropertyEdit("width");
  view.actions.previewPropertyEdit(280);
  const resized = structuredClone(editor.scene);
  drag([200, 160], [220, 180]);
  assert.equal(editor.scene.children[0].width, 280);
  assert.equal(editor.scene.children[0].transform.tx, 20);
  assert.equal(editor.scene.children[0].transform.ty, 20);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, resized);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, initialScene);
  assert.equal(view.state.canUndo, false);
});

test("document arrow nudges do not interfere with an active property scrub", (t) => {
  const { editor, view, pointer, key } = fixture(t);
  pointer("pointerdown", 200, 160);
  pointer("pointerup", 200, 160);
  view.actions.beginPropertyEdit("width");
  view.actions.previewPropertyEdit(250);
  const preview = structuredClone(editor.scene);
  for (const direction of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]) {
    key("keydown", direction, { shiftKey: true });
    assert.deepEqual(editor.scene, preview);
    assert.equal(view.state.canUndo, false);
  }
  view.actions.previewPropertyEdit(280);
  assert.equal(editor.scene.children[0].transform, undefined);
  view.actions.endPropertyEdit(false);
  assert.deepEqual(editor.scene, initialScene);
  assert.equal(
    view.state.canUndo,
    false,
    "cancellation must not leave an unrelated nudge history entry",
  );
});

test("rotation property previews accept negative angles and commit as one reversible edit", (t) => {
  const { editor, view, key, zoom2 } = fixture(t);
  view.actions.select("shape");
  zoom2();
  const camera = { ...editor.camera };
  const actions = view.actions;
  assert.equal(actions.beginPropertyEdit("rotation"), true);
  for (const angle of [-15, -45, -90]) actions.previewPropertyEdit(angle);
  const transform = editor.scene.children[0].transform;
  assert.ok(
    Math.abs((Math.atan2(transform.b, transform.a) * 180) / Math.PI + 90) <
      1e-9,
  );
  assert.equal(view.state.canUndo, false);
  actions.endPropertyEdit(true);
  const committed = structuredClone(editor.scene);
  assert.equal(view.state.canUndo, true);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, initialScene);
  assert.deepEqual(editor.camera, camera);
  assert.equal(
    view.state.canUndo,
    false,
    "one undo removes every rotation preview",
  );
  key("keydown", "z", { ctrlKey: true, shiftKey: true });
  assert.deepEqual(editor.scene, committed);

  actions.beginPropertyEdit("rotation");
  actions.previewPropertyEdit(30);
  key("keydown", "Escape");
  assert.deepEqual(
    editor.scene,
    committed,
    "Escape restores the original orientation",
  );
  actions.beginPropertyEdit("rotation");
  actions.previewPropertyEdit(270);
  actions.endPropertyEdit(true);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(
    editor.scene,
    initialScene,
    "equivalent full turns do not create an extra undo entry",
  );
});

test("each edge resizes one axis with a stable grab offset and one undo entry", (t) => {
  const { editor, view, surface, pointer, key } = fixture(t);
  view.actions.select("shape");
  const scenarios = [
    {
      start: [304, 160],
      preview: [324, 170],
      release: [344, 190],
      bounds: [100, 100, 240, 120],
      cursor: "ew-resize",
    },
    {
      start: [96, 160],
      preview: [76, 170],
      release: [56, 190],
      bounds: [60, 100, 240, 120],
      cursor: "ew-resize",
    },
    {
      start: [200, 96],
      preview: [210, 76],
      release: [230, 56],
      bounds: [100, 60, 200, 160],
      cursor: "ns-resize",
    },
    {
      start: [200, 224],
      preview: [210, 244],
      release: [230, 264],
      bounds: [100, 100, 200, 160],
      cursor: "ns-resize",
    },
  ];
  for (const scenario of scenarios) {
    pointer("pointerdown", ...scenario.start);
    assert.equal(view.state.gesture, "resize");
    assertResizeCursor(
      surface.style.cursor,
      scenario.cursor === "ew-resize" ? 0 : 90,
      scenario.cursor,
    );
    pointer("pointerup", ...scenario.start);
    assert.deepEqual(
      editor.scene,
      initialScene,
      "pressing off the edge without moving cannot jump its geometry",
    );
    assert.equal(view.state.canUndo, false);

    pointer("pointerdown", ...scenario.start);
    pointer("pointermove", ...scenario.preview, { shiftKey: true });
    pointer("pointerup", ...scenario.release, { shiftKey: true });
    const node = editor.scene.children[0];
    assert.deepEqual(
      [node.x, node.y, node.width, node.height],
      scenario.bounds,
      "release position wins and Shift still changes one axis",
    );
    assert.equal(node.cornerRadius, 10);
    assert.equal(node.transform, undefined);
    assert.equal(view.state.gesture, null);
    key("keydown", "z", { ctrlKey: true });
    assert.deepEqual(editor.scene, initialScene);
    assert.equal(view.state.canUndo, false);
  }
});

test("edge hit bands stay in screen pixels while resize deltas follow camera zoom", (t) => {
  const { editor, view, surface, pointer, key, zoom2 } = fixture(t);
  view.actions.select("shape");
  zoom2();
  const camera = { ...editor.camera };
  // The right edge is now x=500; seven CSS pixels outside is beyond its hit band.
  pointer("pointermove", 507, 220, { buttons: 0 });
  assert.equal(surface.style.cursor, "default");
  pointer("pointermove", 506, 220, { buttons: 0 });
  assertResizeCursor(surface.style.cursor, 0, "ew-resize");
  pointer("pointerdown", 504, 220);
  assert.equal(view.state.gesture, "resize");
  pointer("pointermove", 544, 240);
  pointer("pointerup", 584, 260);
  assert.deepEqual(editor.scene.children[0], {
    ...initialScene.children[0],
    width: 240,
  });
  assert.deepEqual(editor.camera, camera);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, initialScene);
  assert.equal(view.state.canUndo, false);
});

test("edge capture loss commits the latest preview and ignores late pointer events", (t) => {
  const { editor, view, surface, pointer, key } = fixture(t);
  view.actions.select("shape");
  pointer("pointerdown", 304, 160);
  pointer("pointermove", 344, 190);
  const preview = structuredClone(editor.scene);
  assert.equal(preview.children[0].width, 240);
  surface.captures.delete(1);
  pointer("lostpointercapture", 0, 0);
  assert.deepEqual(editor.scene, preview);
  assert.equal(view.state.gesture, null);
  pointer("pointermove", 400, 300, { buttons: 0 });
  pointer("pointerup", 400, 300);
  assert.deepEqual(editor.scene, preview);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, initialScene);
  assert.equal(view.state.canUndo, false);
});

test("Escape cancels an edge resize without adding document history", (t) => {
  const { editor, view, surface, pointer, key } = fixture(t);
  view.actions.select("shape");
  pointer("pointerdown", 200, 96);
  pointer("pointermove", 230, 56);
  assert.equal(editor.scene.children[0].height, 160);
  assert.equal(surface.hasPointerCapture(1), true);
  key("keydown", "Escape");
  assert.deepEqual(editor.scene, initialScene);
  assert.equal(surface.hasPointerCapture(1), false);
  assert.equal(view.state.gesture, null);
  assert.equal(view.state.canUndo, false);
});

test("edge cursors retain the exact fractional angle through hover and resize", (t) => {
  const { editor, view, surface, pointer } = fixture(t);
  view.actions.select("shape");
  view.actions.beginPropertyEdit("rotation");
  view.actions.previewPropertyEdit(17.25);
  view.actions.endPropertyEdit(true);
  const angle = (17.25 * Math.PI) / 180;
  const ux = Math.cos(angle);
  const uy = Math.sin(angle);
  const edge = [200 + 100 * ux, 160 + 100 * uy];
  pointer("pointermove", ...edge, { buttons: 0 });
  assertResizeCursor(surface.style.cursor, 17.25, "ew-resize");
  pointer("pointerdown", ...edge);
  pointer("pointermove", edge[0] + 40 * ux, edge[1] + 40 * uy);
  assert.equal(view.state.gesture, "resize");
  assert.ok(Math.abs(editor.scene.children[0].width - 240) < 1e-9);
  assertResizeCursor(surface.style.cursor, 17.25, "ew-resize");
  pointer("pointerup", edge[0] + 40 * ux, edge[1] + 40 * uy);
  assertResizeCursor(surface.style.cursor, 17.25, "ew-resize");
  pointer("pointermove", 200, 160, { buttons: 0 });
  assert.equal(
    surface.style.cursor,
    "move",
    "the body retains the ordinary move cursor",
  );
  pointer("pointermove", 900, 700, { buttons: 0 });
  assert.equal(surface.style.cursor, "default");
});

test("the rectangle corner cursor stays diagonal as a free resize changes aspect ratio", (t) => {
  const { view, surface, pointer } = fixture(t);
  view.actions.select("shape");
  pointer("pointermove", 300, 220, { buttons: 0 });
  assertResizeCursor(surface.style.cursor, 45, "nwse-resize");
  pointer("pointerdown", 300, 220);
  pointer("pointermove", 400, 160);
  assertResizeCursor(surface.style.cursor, 45, "nwse-resize");
  pointer("pointerup", 410, 165);
  assertResizeCursor(surface.style.cursor, 45, "nwse-resize");
});

test("a wide text box keeps its rotated corner cursor from hover through release", (t) => {
  const angle = 31.5;
  const transform = { ...rotation((angle * Math.PI) / 180), tx: 300, ty: 180 };
  const text = {
    type: "text",
    id: "label",
    x: 0,
    y: 0,
    width: 200,
    height: 64,
    transform,
    text: "Label",
    fontSize: 24,
    sizing: "fixed",
    fill: initialScene.background,
  };
  const { editor, view, surface, pointer } = fixture(t, {
    ...initialScene,
    children: [text],
  });
  const point = (type, x, y, options) => {
    const p = transformPoint(transform, { x, y });
    pointer(type, p.x, p.y, options);
  };
  view.actions.select(text.id);
  point("pointermove", 2, 2, { buttons: 0 });
  assertResizeCursor(surface.style.cursor, angle + 45, "ns-resize");
  point("pointermove", 7, 4, { buttons: 0 });
  assertResizeCursor(surface.style.cursor, angle + 45, "ns-resize");
  point("pointerdown", 7, 4);
  point("pointermove", -13, -6, { altKey: true });
  assertResizeCursor(surface.style.cursor, angle + 45, "ns-resize");
  point("pointerup", -13, -6, { altKey: true });
  assertResizeCursor(surface.style.cursor, angle + 45, "ns-resize");
  const resized = editor.scene.children[0];
  assert.ok(
    Math.abs(resized.width - 220) < 1e-9 &&
      Math.abs(resized.height - 74) < 1e-9,
  );
  assert.deepEqual(getRectCorners(resized).se, getRectCorners(text).se);
});

const appearanceScene = {
  ...initialScene,
  children: [
    {
      ...initialScene.children[0],
      fill: {
        type: "linear-gradient",
        start: { x: 0, y: 0 },
        end: { x: 200, y: 120 },
        colors: [
          { r: 1, g: 0.2, b: 0.1, a: 1 },
          { r: 0.1, g: 0.4, b: 1, a: 0.4 },
        ],
      },
      stroke: {
        width: 4,
        paint: { type: "solid", color: { r: 1, g: 1, b: 1, a: 0.8 } },
      },
    },
  ],
};

test("appearance sessions require an idle selection and expose unique identities", (t) => {
  const { editor, view, pointer, key } = fixture(t, appearanceScene);
  const actions = view.actions;
  assert.equal(actions.beginAppearanceEdit(), null);
  assert.equal(view.state.propertyEditId, undefined);
  pointer("pointerdown", 200, 160);
  assert.equal(actions.beginAppearanceEdit(), null);
  pointer("pointerup", 200, 160);
  key("keydown", " ");
  pointer("pointerdown", 500, 400);
  assert.equal(actions.beginAppearanceEdit(), null);
  pointer("pointerup", 500, 400);
  key("keyup", " ");
  const first = actions.beginAppearanceEdit();
  assert.equal(typeof first, "number");
  assert.equal(view.state.propertyEditId, first);
  actions.previewPropertyEdit(500);
  assert.deepEqual(
    editor.scene,
    appearanceScene,
    "geometry callbacks cannot change an appearance session",
  );
  actions.endPropertyEdit(false);
  assert.equal(view.state.propertyEditId, undefined);
  const second = actions.beginAppearanceEdit();
  assert.ok(second > first);
  actions.endPropertyEdit(false);
  actions.beginPropertyEdit("width");
  assert.ok(view.state.propertyEditId > second);
  actions.previewAppearanceEdit({ kind: "strokeWidth", width: 10 });
  assert.deepEqual(
    editor.scene,
    appearanceScene,
    "appearance callbacks cannot change a geometry session",
  );
  actions.endPropertyEdit(false);
  assert.equal(view.state.canUndo, false);
});

test("color previews preserve gradients and commit as one undoable appearance edit", (t) => {
  const { editor, view, key, zoom2 } = fixture(t, appearanceScene);
  view.actions.select("shape");
  zoom2();
  const camera = { ...editor.camera };
  const actions = view.actions;
  const id = actions.beginAppearanceEdit();
  for (const color of [
    { r: 0.2, g: 0.8, b: 0.3, a: 0.5 },
    { r: 0.7, g: 0.1, b: 0.9, a: 0.25 },
  ])
    actions.previewAppearanceEdit({
      kind: "color",
      target: "fill",
      stop: 1,
      color,
    });
  const current = editor.scene.children[0];
  const original = appearanceScene.children[0];
  assert.deepEqual(current.fill.colors[1], { r: 0.7, g: 0.1, b: 0.9, a: 0.25 });
  assert.deepEqual(current.fill.colors[0], original.fill.colors[0]);
  assert.deepEqual(current.fill.start, original.fill.start);
  assert.deepEqual(current.fill.end, original.fill.end);
  assert.deepEqual(current.stroke, original.stroke);
  assert.equal(current.width, original.width);
  assert.equal(view.state.propertyEditId, id);
  assert.equal(view.state.canUndo, false);
  actions.endPropertyEdit(true);
  const committed = structuredClone(editor.scene);
  assert.equal(view.state.propertyEditId, undefined);
  assert.equal(view.state.canUndo, true);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, appearanceScene);
  assert.deepEqual(editor.camera, camera);
  assert.equal(view.state.canUndo, false);
  key("keydown", "z", { ctrlKey: true, shiftKey: true });
  assert.deepEqual(editor.scene, committed);
  assert.deepEqual(editor.camera, camera);
});

test("appearance opacity previews start from the original and stroke width creates separate history", (t) => {
  const { editor, view, key } = fixture(t, appearanceScene);
  const actions = view.actions;
  actions.select("shape");
  actions.beginAppearanceEdit();
  for (const opacity of [10, 60, 25])
    actions.previewAppearanceEdit({ kind: "opacity", target: "fill", opacity });
  assert.equal(editor.scene.children[0].fill.colors[0].a, 0.25);
  assert.equal(editor.scene.children[0].fill.colors[1].a, 0.1);
  actions.endPropertyEdit(true);
  const faded = structuredClone(editor.scene);
  actions.beginAppearanceEdit();
  for (const width of [7, 12, 20])
    actions.previewAppearanceEdit({ kind: "strokeWidth", width });
  assert.equal(editor.scene.children[0].stroke.width, 20);
  actions.endPropertyEdit(true);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, faded);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, appearanceScene);
  assert.equal(view.state.canUndo, false);
});

test("invalid, cancelled, and unchanged appearance edits leave history intact", (t) => {
  const { editor, view, key } = fixture(t, appearanceScene);
  const actions = view.actions;
  actions.select("shape");
  actions.beginAppearanceEdit();
  actions.previewAppearanceEdit({ kind: "strokeWidth", width: 16 });
  const valid = structuredClone(editor.scene);
  for (const change of [
    { kind: "strokeWidth", width: NaN },
    { kind: "strokeWidth", width: -1 },
    { kind: "strokeWidth", width: 1_000_001 },
    { kind: "opacity", target: "fill", opacity: 101 },
    {
      kind: "color",
      target: "fill",
      stop: 0,
      color: { r: Infinity, g: 0, b: 0, a: 1 },
    },
  ]) {
    actions.previewAppearanceEdit(change);
    assert.deepEqual(editor.scene, valid);
  }
  key("keydown", "Escape");
  assert.deepEqual(editor.scene, appearanceScene);
  assert.equal(view.state.propertyEditId, undefined);
  assert.equal(view.state.canUndo, false);
  actions.previewAppearanceEdit({ kind: "strokeWidth", width: 99 });
  assert.deepEqual(
    editor.scene,
    appearanceScene,
    "late previews cannot restart the edit",
  );
  actions.beginAppearanceEdit();
  actions.previewAppearanceEdit({ kind: "strokeWidth", width: 4 });
  actions.endPropertyEdit(true);
  assert.equal(view.state.canUndo, false);
  actions.beginAppearanceEdit();
  actions.previewAppearanceEdit({
    kind: "enabled",
    target: "fill",
    enabled: false,
  });
  actions.endPropertyEdit(true);
  assert.equal(editor.scene.children[0].fillEnabled, false);
  assert.deepEqual(
    editor.scene.children[0].fill,
    appearanceScene.children[0].fill,
  );
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, appearanceScene);
});

test("UI pointer presses keep an appearance session active until a canvas interaction commits it", (t) => {
  const { editor, view, pointer, key } = fixture(t, appearanceScene);
  const actions = view.actions;
  actions.select("shape");
  const id = actions.beginAppearanceEdit();
  actions.previewAppearanceEdit({ kind: "strokeWidth", width: 12 });
  view.blockPointer = true;
  pointer("pointerdown", 800, 400);
  pointer("pointermove", 810, 410);
  pointer("pointerup", 810, 410);
  assert.equal(view.state.propertyEditId, id);
  assert.equal(view.state.canUndo, false);
  actions.previewAppearanceEdit({ kind: "strokeWidth", width: 20 });
  assert.equal(editor.scene.children[0].stroke.width, 20);
  view.blockPointer = false;
  pointer("pointerdown", 200, 160);
  assert.equal(view.state.propertyEditId, undefined);
  assert.equal(view.state.canUndo, true);
  pointer("pointerup", 200, 160);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, appearanceScene);
  assert.equal(view.state.canUndo, false);
});

test("selection and tool changes finish appearance edits while Undo cancels an open session", (t) => {
  const { editor, view, key } = fixture(t, appearanceScene);
  const actions = view.actions;
  actions.select("shape");
  actions.beginAppearanceEdit();
  actions.previewAppearanceEdit({ kind: "strokeWidth", width: 12 });
  actions.select("missing");
  assert.equal(view.selectedId, null);
  assert.equal(view.state.propertyEditId, undefined);
  assert.equal(editor.scene.children[0].stroke.width, 12);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, appearanceScene);
  assert.equal(view.selectedId, "shape");
  actions.beginAppearanceEdit();
  actions.previewAppearanceEdit({
    kind: "opacity",
    target: "stroke",
    opacity: 30,
  });
  actions.setTool("rectangle");
  assert.equal(view.state.propertyEditId, undefined);
  assert.equal(editor.scene.children[0].stroke.paint.color.a, 0.3);
  const previous = structuredClone(editor.scene);
  actions.setTool("select");
  actions.beginAppearanceEdit();
  actions.previewAppearanceEdit({ kind: "strokeWidth", width: 30 });
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(
    editor.scene,
    previous,
    "Undo cancels only the active appearance preview",
  );
  assert.equal(view.state.canUndo, true);
  assert.equal(view.state.propertyEditId, undefined);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, appearanceScene);
  assert.equal(view.state.canUndo, false);
});

test("both gradient stops and paint modes compose into one reversible picker session", (t) => {
  const { editor, view, key } = fixture(t, appearanceScene);
  const actions = view.actions;
  const start = { r: 0.2, g: 0.7, b: 0.4, a: 0.6 };
  const end = { r: 0.8, g: 0.3, b: 0.9, a: 0.2 };
  const solid = { r: 0.4, g: 0.9, b: 0.8, a: 0.7 };
  actions.select("shape");
  const id = actions.beginAppearanceEdit();
  actions.previewAppearanceEdit({
    kind: "color",
    target: "fill",
    stop: 0,
    color: start,
  });
  actions.previewAppearanceEdit({
    kind: "color",
    target: "fill",
    stop: 1,
    color: end,
  });
  assert.deepEqual(editor.scene.children[0].fill.colors, [start, end]);
  actions.previewAppearanceEdit({
    kind: "paintMode",
    target: "fill",
    mode: "solid",
  });
  actions.previewAppearanceEdit({
    kind: "color",
    target: "fill",
    stop: 0,
    color: solid,
  });
  actions.previewAppearanceEdit({
    kind: "paintMode",
    target: "fill",
    mode: "linear-gradient",
  });
  assert.deepEqual(editor.scene.children[0].fill.colors, [start, end]);
  assert.deepEqual(editor.scene.children[0].fillAlternate, {
    type: "solid",
    color: solid,
  });
  assert.equal(view.state.propertyEditId, id);
  assert.equal(view.state.canUndo, false);
  actions.endPropertyEdit(true);
  const committed = structuredClone(editor.scene);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, appearanceScene);
  assert.equal(view.state.canUndo, false);
  key("keydown", "z", { ctrlKey: true, shiftKey: true });
  assert.deepEqual(editor.scene, committed);
  actions.select("missing");
  actions.select("shape");
  actions.beginAppearanceEdit();
  actions.previewAppearanceEdit({
    kind: "paintMode",
    target: "fill",
    mode: "solid",
  });
  assert.deepEqual(editor.scene.children[0].fill, {
    type: "solid",
    color: solid,
  });
  actions.endPropertyEdit(false);
  assert.deepEqual(
    editor.scene,
    committed,
    "reopening and cancellation restore both retained modes",
  );
});

for (const cancel of ["Escape", "Undo"]) {
  test(`${cancel} cancels all mode and color previews without changing remembered paints`, (t) => {
    const { editor, view, key } = fixture(t, appearanceScene);
    const actions = view.actions;
    actions.select("shape");
    actions.beginAppearanceEdit();
    actions.previewAppearanceEdit({
      kind: "paintMode",
      target: "fill",
      mode: "solid",
    });
    actions.endPropertyEdit(true);
    const committed = structuredClone(editor.scene);
    actions.beginAppearanceEdit();
    actions.previewAppearanceEdit({
      kind: "paintMode",
      target: "fill",
      mode: "linear-gradient",
    });
    actions.previewAppearanceEdit({
      kind: "color",
      target: "fill",
      stop: 1,
      color: { r: 0, g: 1, b: 0, a: 1 },
    });
    actions.previewAppearanceEdit({
      kind: "paintMode",
      target: "fill",
      mode: "solid",
    });
    if (cancel === "Escape") key("keydown", "Escape");
    else key("keydown", "z", { ctrlKey: true });
    assert.deepEqual(editor.scene, committed);
    assert.equal(view.state.propertyEditId, undefined);
    assert.equal(view.state.canUndo, true);
    key("keydown", "z", { ctrlKey: true });
    assert.deepEqual(editor.scene, appearanceScene);
    assert.equal(view.state.canUndo, false);
  });
}

test("remembered mode changes enter history even when the visible paint returns to its original value", (t) => {
  const { editor, view, key } = fixture(t, appearanceScene);
  const actions = view.actions;
  actions.select("shape");
  actions.beginAppearanceEdit();
  actions.previewAppearanceEdit({
    kind: "paintMode",
    target: "fill",
    mode: "solid",
  });
  actions.previewAppearanceEdit({
    kind: "paintMode",
    target: "fill",
    mode: "linear-gradient",
  });
  assert.deepEqual(
    editor.scene.children[0].fill,
    appearanceScene.children[0].fill,
  );
  assert.equal(editor.scene.children[0].fillAlternate.type, "solid");
  actions.select("missing");
  assert.equal(view.state.canUndo, true);
  assert.equal(view.state.propertyEditId, undefined);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, appearanceScene);
  assert.equal(view.selectedId, "shape");
  assert.equal(view.state.canUndo, false);
});

const multiScene = {
  background: initialScene.background,
  children: [
    {
      type: "rect",
      id: "a",
      x: 100,
      y: 100,
      width: 100,
      height: 100,
      cornerRadius: 12,
      fill: { type: "solid", color: { r: 1, g: 0.5, b: 0, a: 1 } },
    },
    {
      type: "rect",
      id: "b",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      cornerRadius: 20,
      transform: { a: 0, b: 1, c: -1, d: 0, tx: 400, ty: 100 },
      stroke: {
        width: 4,
        paint: { type: "solid", color: { r: 0, g: 1, b: 1, a: 0.7 } },
      },
    },
    { type: "rect", id: "c", x: 550, y: 350, width: 100, height: 100 },
  ],
};

function assertSelection(view, expected) {
  assert.deepEqual([...view.selectedIds].sort(), [...expected].sort());
  assert.equal(view.state.hasSelection, expected.length > 0);
}

function assertTranslation(before, after, dx, dy) {
  const a = getRectCorners(before);
  const b = getRectCorners(after);
  for (const corner of ["nw", "ne", "se", "sw"]) {
    assert.ok(Math.abs(b[corner].x - a[corner].x - dx) < 1e-9);
    assert.ok(Math.abs(b[corner].y - a[corner].y - dy) < 1e-9);
  }
  for (const key of [
    "x",
    "y",
    "width",
    "height",
    "cornerRadius",
    "fill",
    "stroke",
  ]) {
    assert.deepEqual(
      after[key],
      before[key],
      `${key} remains unchanged when moving`,
    );
  }
}

test("Shift-click on the canvas and explicit toggles preserve selection without document history", (t) => {
  const { editor, view, pointer } = fixture(t, multiScene);
  pointer("pointerdown", 150, 150);
  pointer("pointerup", 150, 150);
  assertSelection(view, ["a"]);
  pointer("pointerdown", 350, 150, { shiftKey: true });
  pointer("pointerup", 350, 150, { shiftKey: true });
  assertSelection(view, ["a", "b"]);
  pointer("pointerdown", 150, 150, { shiftKey: true });
  pointer("pointerup", 150, 150, { shiftKey: true });
  assertSelection(view, ["b"]);
  view.actions.select("c", true);
  assertSelection(view, ["b", "c"]);
  view.actions.select("b", true);
  assertSelection(view, ["c"]);
  view.actions.select("a");
  assertSelection(view, ["a"]);
  assert.deepEqual(editor.scene, multiScene);
  assert.equal(view.state.canUndo, false);
});

test("dragging a selected member moves the whole selection and commits the release position once", (t) => {
  const { editor, view, pointer, windowPointer, key } = fixture(t, multiScene);
  view.actions.select("a");
  view.actions.select("b", true);
  assert.equal(
    view.actions.beginPropertyEdit("x"),
    false,
    "single-shape fields cannot edit an arbitrary member",
  );
  assert.equal(view.actions.beginAppearanceEdit(), null);
  pointer("pointerdown", 150, 150);
  assertSelection(view, ["a", "b"]);
  assert.equal(view.state.gesture, "move");
  pointer("pointermove", 170, 160);
  windowPointer("pointerup", 200, 180);
  for (let index = 0; index < 2; index++)
    assertTranslation(
      multiScene.children[index],
      editor.scene.children[index],
      50,
      30,
    );
  assert.deepEqual(editor.scene.children[2], multiScene.children[2]);
  const committed = structuredClone(editor.scene);
  pointer("lostpointercapture", 0, 0);
  pointer("pointerup", 170, 160);
  assert.deepEqual(editor.scene, committed);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, multiScene);
  assertSelection(view, ["a", "b"]);
  assert.equal(view.state.canUndo, false, "the whole move is one undo entry");
  key("keydown", "z", { ctrlKey: true, shiftKey: true });
  assert.deepEqual(editor.scene, committed);
  assertSelection(view, ["a", "b"]);
});

test("capture loss commits the last multi-move preview and Escape cancels the whole move", (t) => {
  const { editor, view, surface, pointer, key } = fixture(t, multiScene);
  view.actions.select("a");
  view.actions.select("b", true);
  pointer("pointerdown", 350, 150);
  pointer("pointermove", 375, 165);
  const preview = structuredClone(editor.scene);
  surface.captures.delete(1);
  pointer("lostpointercapture", 0, 0);
  assert.deepEqual(editor.scene, preview);
  assert.equal(view.state.gesture, null);
  pointer("pointermove", 900, 700, { buttons: 0 });
  assert.deepEqual(editor.scene, preview);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, multiScene);
  assert.equal(view.state.canUndo, false);
  pointer("pointerdown", 150, 150);
  pointer("pointermove", 200, 200);
  key("keydown", "Escape");
  assert.deepEqual(editor.scene, multiScene);
  assertSelection(view, ["a", "b"]);
  assert.equal(view.state.canUndo, false);
});

test("duplicate and delete operate on all selected shapes with painter order and one undo step", (t) => {
  const { editor, view, key } = fixture(t, multiScene);
  // Selection order differs from painter order.
  view.actions.select("b");
  view.actions.select("a", true);
  view.actions.duplicate();
  assert.equal(editor.scene.children.length, 5);
  const copies = editor.scene.children.slice(3);
  assertSelection(
    view,
    copies.map((node) => node.id),
  );
  assert.notEqual(copies[0].id, copies[1].id);
  assertTranslation(multiScene.children[0], copies[0], 20, 20);
  assertTranslation(multiScene.children[1], copies[1], 20, 20);
  assert.notEqual(
    copies[0].fill,
    editor.scene.children[0].fill,
    "duplicate owns its paint data",
  );
  assert.notEqual(copies[1].stroke, editor.scene.children[1].stroke);
  const duplicated = structuredClone(editor.scene);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, multiScene);
  assertSelection(view, ["a", "b"]);
  assert.equal(view.state.canUndo, false);
  key("keydown", "z", { ctrlKey: true, shiftKey: true });
  assert.deepEqual(editor.scene, duplicated);
  assertSelection(
    view,
    copies.map((node) => node.id),
  );
  view.actions.deleteSelection();
  assert.deepEqual(editor.scene, multiScene);
  assertSelection(view, []);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, duplicated);
  assertSelection(
    view,
    copies.map((node) => node.id),
  );
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, multiScene);
  assert.equal(view.state.canUndo, false);
});

test("arrow keys nudge every selected member in document units and undo as one edit", (t) => {
  const { editor, view, key, zoom2 } = fixture(t, multiScene);
  view.actions.select("a");
  view.actions.select("b", true);
  zoom2();
  const camera = { ...editor.camera };
  key("keydown", "ArrowRight", { shiftKey: true });
  for (let index = 0; index < 2; index++)
    assertTranslation(
      multiScene.children[index],
      editor.scene.children[index],
      10,
      0,
    );
  assert.deepEqual(editor.scene.children[2], multiScene.children[2]);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, multiScene);
  assert.deepEqual(editor.camera, camera);
  assertSelection(view, ["a", "b"]);
  assert.equal(view.state.canUndo, false);
});

test("marquee selection intersects shapes in either direction and Shift adds to the selection", (t) => {
  const { editor, view, pointer, drag } = fixture(t, multiScene);
  drag([50, 50], [325, 175]);
  assertSelection(view, ["a", "b"]);
  assert.equal(view.state.gesture, null);
  assert.equal(view.state.marquee, undefined);
  drag([450, 250], [150, 150]);
  assertSelection(view, ["a", "b"]);
  view.actions.select("c");
  pointer("pointerdown", 50, 50, { shiftKey: true });
  pointer("pointermove", 325, 175, { shiftKey: true });
  assert.equal(view.state.gesture, "marquee");
  assert.deepEqual(view.state.marquee, {
    x: 50,
    y: 50,
    width: 275,
    height: 125,
  });
  pointer("pointerup", 325, 175, { shiftKey: true });
  assertSelection(view, ["a", "b", "c"]);
  assert.deepEqual(editor.scene, multiScene);
  assert.equal(
    view.state.canUndo,
    false,
    "selection does not create a document edit",
  );
});

test("marquee uses the final release sample, cancels with Escape, and an empty click clears selection", (t) => {
  const { editor, view, pointer, windowPointer, key } = fixture(t, multiScene);
  view.actions.select("c");
  pointer("pointerdown", 50, 50);
  pointer("pointermove", 250, 250);
  assertSelection(view, ["a"]);
  key("keydown", "Escape");
  assertSelection(view, ["c"]);
  assert.equal(view.state.gesture, null);
  assert.equal(view.state.marquee, undefined);
  pointer("pointerup", 250, 250);
  assertSelection(view, ["c"]);
  pointer("pointerdown", 50, 50);
  pointer("pointermove", 250, 250);
  windowPointer("pointerup", 450, 250);
  assertSelection(view, ["a", "b"]);
  pointer("pointerdown", 800, 600);
  pointer("pointerup", 800, 600);
  assertSelection(view, []);
  assert.deepEqual(editor.scene, multiScene);
  assert.equal(view.state.canUndo, false);
});

test("marquee follows pan and zoom and capture loss retains its latest preview", (t) => {
  const { editor, view, surface, pointer, wheel, zoom2 } = fixture(
    t,
    multiScene,
  );
  zoom2(0, 0);
  wheel(500, 300, { deltaX: 40, deltaY: 20 });
  const camera = { ...editor.camera };
  assert.deepEqual(camera, { x: -40, y: -20, zoom: 2 });
  pointer("pointerdown", 60, 80); // Document (50, 50).
  pointer("pointermove", 610, 330); // Document (325, 175), touching both shapes.
  assertSelection(view, ["a", "b"]);
  assert.deepEqual(view.state.marquee, {
    x: 50,
    y: 50,
    width: 275,
    height: 125,
  });
  surface.captures.delete(1);
  pointer("lostpointercapture", 0, 0);
  assert.equal(view.state.gesture, null);
  assert.equal(view.state.marquee, undefined);
  assertSelection(view, ["a", "b"]);
  pointer("pointermove", 900, 700, { buttons: 0 });
  pointer("pointerup", 900, 700);
  assertSelection(view, ["a", "b"]);
  assert.deepEqual(editor.scene, multiScene);
  assert.deepEqual(editor.camera, camera);
  assert.equal(view.state.canUndo, false);
});

const arrangementScene = {
  background: initialScene.background,
  children: [
    { ...multiScene.children[0], width: 80, height: 60 },
    {
      ...multiScene.children[1],
      width: 60,
      height: 40,
      transform: { a: 0, b: 1, c: -1, d: 0, tx: 350, ty: 200 },
    },
    { ...multiScene.children[2], x: 600, y: 400, width: 120, height: 100 },
    { type: "rect", id: "unselected", x: 850, y: 50, width: 40, height: 30 },
  ],
};

function logicalBounds(node) {
  const corners = Object.values(getRectCorners(node));
  const left = Math.min(...corners.map((point) => point.x));
  const top = Math.min(...corners.map((point) => point.y));
  const right = Math.max(...corners.map((point) => point.x));
  const bottom = Math.max(...corners.map((point) => point.y));
  return { left, top, right, bottom };
}

test("alignment moves selected world bounds in one undo step without changing camera or shape geometry", (t) => {
  const { editor, view, key, wheel, zoom2 } = fixture(t, arrangementScene);
  view.actions.select("c");
  view.actions.select("b", true);
  view.actions.select("a", true);
  assert.equal(view.state.selectionCount, 3);
  zoom2(0, 0);
  wheel(500, 300, { deltaX: 20, deltaY: 30 });
  const camera = { ...editor.camera };
  view.actions.arrange("align-left");
  const aligned = structuredClone(editor.scene);
  for (const [index, dx] of [
    [0, 0],
    [1, -210],
    [2, -500],
  ]) {
    assertTranslation(
      arrangementScene.children[index],
      editor.scene.children[index],
      dx,
      0,
    );
    assert.equal(logicalBounds(editor.scene.children[index]).left, 100);
  }
  assert.deepEqual(editor.scene.children[3], arrangementScene.children[3]);
  assert.deepEqual(
    editor.scene.children.map((node) => node.id),
    ["a", "b", "c", "unselected"],
  );
  assertSelection(view, ["a", "b", "c"]);
  assert.deepEqual(editor.camera, camera);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, arrangementScene);
  assertSelection(view, ["a", "b", "c"]);
  assert.equal(view.state.canUndo, false);
  key("keydown", "z", { ctrlKey: true, shiftKey: true });
  assert.deepEqual(editor.scene, aligned);
  assertSelection(view, ["a", "b", "c"]);
  assert.deepEqual(editor.camera, camera);
});

test("distribution keeps outer shapes fixed and equalizes edge gaps for rotated unequal shapes", (t) => {
  const { editor, view, key } = fixture(t, arrangementScene);
  view.actions.select("c");
  view.actions.select("a", true);
  view.actions.select("b", true);
  for (const [action, dx, dy, start, end, gap] of [
    ["distribute-x", 60, 0, "left", "right", 190],
    ["distribute-y", 0, 50, "top", "bottom", 90],
  ]) {
    view.actions.arrange(action);
    const bounds = editor.scene.children.slice(0, 3).map(logicalBounds);
    assert.equal(bounds[1][start] - bounds[0][end], gap);
    assert.equal(bounds[2][start] - bounds[1][end], gap);
    assertTranslation(
      arrangementScene.children[1],
      editor.scene.children[1],
      dx,
      dy,
    );
    for (const index of [0, 2, 3])
      assert.deepEqual(
        editor.scene.children[index],
        arrangementScene.children[index],
      );
    assert.deepEqual(
      editor.scene.children.map((node) => node.id),
      ["a", "b", "c", "unselected"],
    );
    const arranged = structuredClone(editor.scene);
    view.actions.arrange(action);
    assert.deepEqual(
      editor.scene,
      arranged,
      "repeating distribution is a no-op",
    );
    key("keydown", "z", { ctrlKey: true });
    assert.deepEqual(editor.scene, arrangementScene);
    assert.equal(
      view.state.canUndo,
      false,
      "the repeated command adds no undo entry",
    );
    assertSelection(view, ["a", "b", "c"]);
  }
});

test("arrangement undercounts and already aligned bounds leave history and redo untouched", (t) => {
  const { editor, view, key } = fixture(t, multiScene);
  view.actions.arrange("align-left");
  assert.equal(view.state.selectionCount, 0);
  view.actions.select("a");
  view.actions.arrange("align-right");
  view.actions.arrange("distribute-x");
  view.actions.select("b", true);
  view.actions.arrange("distribute-y");
  view.actions.arrange("align-top");
  assert.deepEqual(editor.scene, multiScene);
  assert.equal(view.state.canUndo, false);
  view.actions.arrange("align-left");
  key("keydown", "z", { ctrlKey: true });
  assert.equal(view.state.canRedo, true);
  view.actions.arrange("align-top");
  assert.equal(view.state.canUndo, false);
  assert.equal(view.state.canRedo, true);
  assert.deepEqual(editor.scene, multiScene);
});

test("arrangement cannot interrupt movement, panning, or marquee selection", (t) => {
  const { editor, view, pointer, key } = fixture(t, multiScene);
  view.actions.select("a");
  view.actions.select("b", true);
  pointer("pointerdown", 150, 150);
  pointer("pointermove", 170, 160);
  const moving = structuredClone(editor.scene);
  view.actions.arrange("align-left");
  assert.deepEqual(editor.scene, moving);
  assert.equal(view.state.gesture, "move");
  key("keydown", "Escape");
  key("keydown", " ");
  pointer("pointerdown", 500, 300);
  pointer("pointermove", 520, 320);
  const camera = { ...editor.camera };
  view.actions.arrange("align-left");
  assert.deepEqual(editor.scene, multiScene);
  assert.deepEqual(editor.camera, camera);
  assert.equal(view.state.gesture, "pan");
  key("keydown", "Escape");
  key("keyup", " ");
  pointer("pointerdown", 50, 50);
  pointer("pointermove", 450, 250);
  assertSelection(view, ["a", "b"]);
  view.actions.arrange("align-left");
  assert.deepEqual(editor.scene, multiScene);
  assert.equal(view.state.gesture, "marquee");
  key("keydown", "Escape");
  assertSelection(view, ["a", "b"]);
  assert.equal(view.state.canUndo, false);
});

test("arrangement finishes a pending single property edit without adding an undercount edit", (t) => {
  const { editor, view, key } = fixture(t, multiScene);
  view.actions.select("a");
  assert.equal(view.actions.beginPropertyEdit("width"), true);
  view.actions.previewPropertyEdit(140);
  view.actions.arrange("align-left");
  assert.equal(view.state.propertyEditId, undefined);
  assert.equal(editor.scene.children[0].width, 140);
  assert.equal(view.state.canUndo, true);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, multiScene);
  assertSelection(view, ["a"]);
  assert.equal(view.state.canUndo, false);
});

const orderingScene = {
  background: initialScene.background,
  children: [
    ...multiScene.children,
    { type: "rect", id: "d", x: 700, y: 350, width: 70, height: 60 },
    { type: "rect", id: "e", x: 800, y: 500, width: 40, height: 90 },
  ],
};
const orderingActions = [
  "bring-forward",
  "send-backward",
  "bring-to-front",
  "send-to-back",
];
const sceneOrder = (editor) => editor.scene.children.map((node) => node.id);

test("ordering a disjoint selection preserves its layers and camera in one undo step per command", (t) => {
  const { editor, view, key, wheel } = fixture(t, orderingScene);
  view.actions.select("d");
  view.actions.select("b", true);
  wheel(400, 300, { deltaX: 25, deltaY: 35 });
  const camera = { ...editor.camera };
  for (const [action, expected] of [
    ["bring-forward", ["a", "c", "b", "e", "d"]],
    ["send-backward", ["b", "a", "d", "c", "e"]],
    ["bring-to-front", ["a", "c", "e", "b", "d"]],
    ["send-to-back", ["b", "d", "a", "c", "e"]],
  ]) {
    const originals = new Map(
      editor.scene.children.map((node) => [node.id, node]),
    );
    const selection = [...view.selectedIds];
    assert.equal(view.state.ordering[action], true);
    view.actions.order(action);
    assert.deepEqual(sceneOrder(editor), expected);
    assert.deepEqual(
      view.selectedIds,
      selection,
      "ordering does not change the active selection",
    );
    for (const node of editor.scene.children)
      assert.equal(
        node,
        originals.get(node.id),
        "geometry and appearance stay untouched",
      );
    assert.deepEqual(editor.camera, camera);
    assert.equal(view.state.canUndo, true);
    key("keydown", "z", { ctrlKey: true });
    assert.deepEqual(editor.scene, orderingScene);
    assertSelection(view, ["b", "d"]);
    assert.equal(
      view.state.canUndo,
      false,
      "one undo restores the entire operation",
    );
    key("keydown", "z", { ctrlKey: true, shiftKey: true });
    assert.deepEqual(sceneOrder(editor), expected);
    assertSelection(view, ["b", "d"]);
    assert.deepEqual(editor.camera, camera);
    key("keydown", "z", { ctrlKey: true });
  }
});

test("one-step ordering moves a contiguous selection together and disables completed directions", (t) => {
  const { editor, view, key } = fixture(t, orderingScene);
  view.actions.select("b");
  view.actions.select("c", true);
  view.actions.order("bring-forward");
  assert.deepEqual(sceneOrder(editor), ["a", "d", "b", "c", "e"]);
  view.actions.order("bring-forward");
  assert.deepEqual(sceneOrder(editor), ["a", "d", "e", "b", "c"]);
  assert.equal(view.state.ordering["bring-forward"], false);
  assert.equal(view.state.ordering["bring-to-front"], false);
  assert.equal(view.state.ordering["send-backward"], true);
  assert.equal(view.state.ordering["send-to-back"], true);
  view.actions.order("bring-forward");
  view.actions.order("bring-to-front");
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(
    sceneOrder(editor),
    ["a", "d", "b", "c", "e"],
    "boundary no-ops add no history",
  );
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, orderingScene);
  view.actions.order("send-backward");
  assert.deepEqual(sceneOrder(editor), ["b", "c", "a", "d", "e"]);
  assert.equal(view.state.ordering["send-backward"], false);
  assert.equal(view.state.ordering["send-to-back"], false);
});

test("empty, all-selected, and boundary ordering no-ops preserve history and redo", (t) => {
  const { editor, view, key } = fixture(t, orderingScene);
  for (const action of orderingActions) {
    assert.equal(view.state.ordering[action], false);
    view.actions.order(action);
  }
  view.actions.select("a");
  view.actions.order("bring-to-front");
  key("keydown", "z", { ctrlKey: true });
  assert.equal(view.state.canRedo, true);
  view.actions.order("send-backward");
  view.actions.order("send-to-back");
  assert.equal(view.state.canUndo, false);
  assert.equal(
    view.state.canRedo,
    true,
    "boundary commands do not discard redo",
  );
  for (const id of ["b", "c", "d", "e"]) view.actions.select(id, true);
  for (const action of orderingActions) {
    assert.equal(view.state.ordering[action], false);
    view.actions.order(action);
  }
  assert.deepEqual(editor.scene, orderingScene);
  assert.equal(view.state.canUndo, false);
  assert.equal(view.state.canRedo, true);
});

test("ordering shortcuts handle both platform modifiers and shifted bracket keys", (t) => {
  const { editor, view, key } = fixture(t, orderingScene);
  view.actions.select("c");
  for (const modifier of ["ctrlKey", "metaKey"]) {
    for (const [value, code, shiftKey, expected] of [
      ["]", "BracketRight", false, ["a", "b", "d", "c", "e"]],
      ["[", "BracketLeft", false, ["a", "c", "b", "d", "e"]],
      ["}", "BracketRight", true, ["a", "b", "d", "e", "c"]],
      ["{", "BracketLeft", true, ["c", "a", "b", "d", "e"]],
    ]) {
      assert.equal(
        key("keydown", value, { code, shiftKey, [modifier]: true })
          .defaultPrevented,
        true,
      );
      assert.deepEqual(sceneOrder(editor), expected);
      assertSelection(view, ["c"]);
      key("keydown", "z", { [modifier]: true });
      assert.deepEqual(editor.scene, orderingScene);
      assert.equal(view.state.canUndo, false);
    }
  }
});

test("ordering shortcuts respect text, native controls, composition, and prior event handling", (t) => {
  const { editor, view, key } = fixture(t, orderingScene);
  view.actions.select("c");
  for (const selector of [
    "input",
    "textarea",
    "select",
    '[role="combobox"]',
    '[role="listbox"]',
    "#theme-panel",
  ]) {
    const target = new HTMLElementStub();
    target.closest = (query) =>
      query
        .split(",")
        .map((part) => part.trim())
        .includes(selector)
        ? target
        : null;
    assert.equal(
      key("keydown", "]", { ctrlKey: true, target }).defaultPrevented,
      false,
      selector,
    );
    assert.deepEqual(editor.scene, orderingScene);
  }
  const editable = new HTMLElementStub();
  editable.isContentEditable = true;
  for (const properties of [
    { target: editable },
    { isComposing: true },
    { defaultPrevented: true },
    { altKey: true },
    { ctrlKey: false },
  ]) {
    key("keydown", "]", { ctrlKey: true, ...properties });
    assert.deepEqual(editor.scene, orderingScene);
  }
  assert.equal(view.state.canUndo, false);
});

test("ordering cannot interrupt gestures or act in an inactive editor or drawing tool", (t) => {
  const { editor, view, pointer, key } = fixture(t, multiScene);
  view.actions.select("a");
  pointer("pointerdown", 150, 150);
  pointer("pointermove", 170, 160);
  const moving = structuredClone(editor.scene);
  view.actions.order("bring-to-front");
  key("keydown", "]", { ctrlKey: true });
  assert.deepEqual(editor.scene, moving);
  assert.equal(view.state.gesture, "move");
  key("keydown", "Escape");
  key("keydown", " ");
  pointer("pointerdown", 500, 300);
  pointer("pointermove", 520, 320);
  view.actions.order("bring-to-front");
  assert.deepEqual(editor.scene, multiScene);
  assert.equal(view.state.gesture, "pan");
  key("keydown", "Escape");
  key("keyup", " ");
  pointer("pointerdown", 50, 50);
  pointer("pointermove", 450, 250);
  view.actions.order("bring-to-front");
  assert.deepEqual(editor.scene, multiScene);
  assert.equal(view.state.gesture, "marquee");
  key("keydown", "Escape");
  view.actions.setTool("rectangle");
  view.actions.order("bring-to-front");
  key("keydown", "]", { metaKey: true });
  assert.deepEqual(editor.scene, multiScene);
  view.actions.setTool("select");
  editor.setActive(false);
  view.actions.order("bring-to-front");
  key("keydown", "]", { ctrlKey: true });
  assert.deepEqual(editor.scene, multiScene);
  assert.equal(view.state.canUndo, false);
});

test("a layer drop commits its original-array boundary and dragged selection in one undo step", (t) => {
  const { editor, view, key } = fixture(t, orderingScene);
  view.actions.select("a");
  const originals = new Map(
    editor.scene.children.map((node) => [node.id, node]),
  );
  view.actions.reorder(["d", "b"], 3);
  assert.deepEqual(sceneOrder(editor), ["a", "c", "b", "d", "e"]);
  assert.deepEqual(view.selectedIds, ["d", "b"]);
  for (const node of editor.scene.children)
    assert.equal(node, originals.get(node.id));
  key("keydown", "z", { metaKey: true });
  assert.deepEqual(editor.scene, orderingScene);
  assert.deepEqual(
    view.selectedIds,
    ["a"],
    "undo restores the selection before the drop",
  );
  assert.equal(view.state.canUndo, false);
  key("keydown", "z", { metaKey: true, shiftKey: true });
  assert.deepEqual(sceneOrder(editor), ["a", "c", "b", "d", "e"]);
  assertSelection(view, ["b", "d"]);
});

test("invalid and unchanged drops leave history and redo intact, and active drags own Undo", (t) => {
  const { editor, view, key } = fixture(t, orderingScene);
  view.actions.select("c");
  view.actions.order("bring-to-front");
  key("keydown", "z", { ctrlKey: true });
  for (const index of [-1, 6, 1.5, NaN, Infinity])
    view.actions.reorder(["a"], index);
  view.actions.reorder([], 2);
  view.actions.reorder(["missing"], 2);
  assert.deepEqual(view.selectedIds, ["c"]);
  view.actions.reorder(["a"], 1);
  assert.deepEqual(
    view.selectedIds,
    ["a"],
    "a valid no-op drop still selects its dragged layer",
  );
  assert.equal(view.state.canUndo, false);
  assert.equal(view.state.canRedo, true);
  key("keydown", "z", { ctrlKey: true, shiftKey: true });
  const before = structuredClone(editor.scene);
  view.isLayerDragging = true;
  view.actions.reorder(["a"], 5);
  view.actions.order("send-to-back");
  view.actions.deleteSelection();
  view.actions.duplicate();
  assert.deepEqual(editor.scene, before);
  key("keydown", "z", { ctrlKey: true });
  assert.equal(view.isLayerDragging, false);
  assert.deepEqual(
    editor.scene,
    before,
    "Undo first cancels the drag without changing document history",
  );
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, orderingScene);
});

const snappingScene = {
  background: initialScene.background,
  children: [
    {
      ...multiScene.children[0],
      id: "moving",
      x: 100,
      y: 100,
      width: 100,
      height: 80,
    },
    {
      ...multiScene.children[1],
      id: "target",
      x: 300,
      y: 260,
      width: 120,
      height: 100,
      transform: undefined,
    },
  ],
};

function activeGuides(view) {
  return view.state.snapGuides ?? [];
}

test("movement snaps to nearby edges and the final release sample commits one undo step", (t) => {
  const { editor, view, pointer, windowPointer, key } = fixture(
    t,
    snappingScene,
  );
  pointer("pointerdown", 150, 140);
  pointer("pointermove", 246, 218); // Raw right/bottom are (296,258), near target (300,260).
  assertTranslation(
    snappingScene.children[0],
    editor.scene.children[0],
    100,
    80,
  );
  assert.deepEqual(
    activeGuides(view).map(({ axis, position }) => ({ axis, position })),
    [
      { axis: "x", position: 300 },
      { axis: "y", position: 260 },
    ],
  );
  pointer("pointermove", 247, 219);
  assertTranslation(
    snappingScene.children[0],
    editor.scene.children[0],
    100,
    80,
  );
  windowPointer("pointerup", 349, 319); // New raw sample snaps left to 300 and bottom to 360.
  assertTranslation(
    snappingScene.children[0],
    editor.scene.children[0],
    200,
    180,
  );
  assert.deepEqual(editor.scene.children[1], snappingScene.children[1]);
  assert.deepEqual(activeGuides(view), []);
  assert.equal(view.state.gesture, null);
  const committed = structuredClone(editor.scene);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, snappingScene);
  assertSelection(view, ["moving"]);
  assert.equal(view.state.canUndo, false);
  key("keydown", "z", { ctrlKey: true, shiftKey: true });
  assert.deepEqual(editor.scene, committed);
  assert.deepEqual(activeGuides(view), []);
});

test("Alt bypass updates an active snap immediately and commits the unsnapped pointer position", (t) => {
  const { editor, view, pointer, key } = fixture(t, snappingScene);
  pointer("pointerdown", 150, 140);
  pointer("pointermove", 246, 218);
  assertTranslation(
    snappingScene.children[0],
    editor.scene.children[0],
    100,
    80,
  );
  key("keydown", "Alt", { altKey: true });
  assertTranslation(
    snappingScene.children[0],
    editor.scene.children[0],
    96,
    78,
  );
  assert.deepEqual(activeGuides(view), []);
  key("keyup", "Alt");
  assertTranslation(
    snappingScene.children[0],
    editor.scene.children[0],
    100,
    80,
  );
  assert.equal(activeGuides(view).length, 2);
  pointer("pointermove", 247, 219, { altKey: true });
  assertTranslation(
    snappingScene.children[0],
    editor.scene.children[0],
    97,
    79,
  );
  assert.deepEqual(activeGuides(view), []);
  pointer("pointerup", 247, 219, { altKey: true });
  key("keyup", "Alt");
  assertTranslation(
    snappingScene.children[0],
    editor.scene.children[0],
    97,
    79,
  );
  assert.deepEqual(activeGuides(view), []);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, snappingScene);
  assert.equal(view.state.canUndo, false);
});

test("a multi-selection snaps its shared bounds without changing spacing or snapping to its members", (t) => {
  const scene = {
    background: initialScene.background,
    children: [
      { ...snappingScene.children[0], id: "a", width: 50, height: 40 },
      {
        ...snappingScene.children[0],
        id: "b",
        x: 200,
        y: 180,
        width: 40,
        height: 40,
      },
      { ...snappingScene.children[1], x: 400, y: 300, width: 80, height: 100 },
    ],
  };
  const { editor, view, pointer, key } = fixture(t, scene);
  view.actions.select("a");
  view.actions.select("b", true);
  pointer("pointerdown", 125, 120);
  pointer("pointermove", 279, 196);
  for (const index of [0, 1])
    assertTranslation(
      scene.children[index],
      editor.scene.children[index],
      160,
      80,
    );
  assert.deepEqual(editor.scene.children[2], scene.children[2]);
  assert.deepEqual(
    activeGuides(view).map(({ axis, position }) => ({ axis, position })),
    [
      { axis: "x", position: 400 },
      { axis: "y", position: 300 },
    ],
  );
  key("keydown", "Escape");
  assert.deepEqual(editor.scene, scene);
  assert.deepEqual(activeGuides(view), []);
  pointer("pointerdown", 125, 120);
  pointer("pointermove", 130, 125);
  for (const index of [0, 1])
    assertTranslation(
      scene.children[index],
      editor.scene.children[index],
      5,
      5,
    );
  assert.deepEqual(
    activeGuides(view),
    [],
    "selected members cannot attract their own shared bounds",
  );
  key("keydown", "Escape");
  assert.equal(view.state.canUndo, false);
});

test("movement snapping uses the same screen threshold at higher zoom", (t) => {
  const { editor, view, pointer, key, zoom2 } = fixture(t, snappingScene);
  zoom2(0, 0);
  pointer("pointerdown", 300, 280);
  pointer("pointermove", 495, 436); // 5 screen pixels from the vertical guide, 4 from the horizontal.
  assertTranslation(
    snappingScene.children[0],
    editor.scene.children[0],
    100,
    80,
  );
  assert.equal(activeGuides(view).length, 2);
  pointer("pointermove", 493, 436); // 7 screen pixels from the vertical guide, outside the threshold.
  assertTranslation(
    snappingScene.children[0],
    editor.scene.children[0],
    96.5,
    80,
  );
  assert.deepEqual(
    activeGuides(view).map((guide) => guide.axis),
    ["y"],
  );
  key("keydown", "Escape");
  assert.deepEqual(editor.scene, snappingScene);
  assert.deepEqual(editor.camera, { x: 0, y: 0, zoom: 2 });
  assert.deepEqual(activeGuides(view), []);
});

test("clicking or tiny pointer jitter near another shape does not jump into a snap", (t) => {
  const scene = {
    ...snappingScene,
    children: [
      snappingScene.children[0],
      { ...snappingScene.children[1], x: 204, y: 100 },
    ],
  };
  const { editor, view, pointer, key } = fixture(t, scene);
  pointer("pointerdown", 150, 140);
  pointer("pointerup", 150, 140);
  assert.deepEqual(editor.scene, scene);
  assert.equal(view.state.canUndo, false);
  assert.deepEqual(activeGuides(view), []);
  pointer("pointerdown", 150, 140);
  pointer("pointermove", 151, 140);
  assertTranslation(scene.children[0], editor.scene.children[0], 1, 0);
  assert.deepEqual(activeGuides(view), []);
  key("keydown", "Escape");
  assert.deepEqual(editor.scene, scene);
  assert.equal(view.state.canUndo, false);
});

test("offscreen shapes do not attract a move near the viewport edge", (t) => {
  const scene = {
    ...snappingScene,
    children: [
      { ...snappingScene.children[0], x: 800 },
      { ...snappingScene.children[1], x: 1010, y: 100 },
    ],
  };
  const { editor, view, pointer } = fixture(t, scene);
  pointer("pointerdown", 850, 140);
  pointer("pointermove", 954, 140); // Right edge is 1004, within 6px of the hidden target.
  assertTranslation(scene.children[0], editor.scene.children[0], 104, 0);
  assert.deepEqual(activeGuides(view), []);
  pointer("pointerup", 954, 140);
  assertTranslation(scene.children[0], editor.scene.children[0], 104, 0);
});

for (const interruption of [
  "lostpointercapture",
  "pointercancel",
  "blur",
  "Escape",
]) {
  test(`snapping guides clear after ${interruption} while preserving the correct move history`, (t) => {
    const { editor, view, surface, window, pointer, key } = fixture(
      t,
      snappingScene,
    );
    pointer("pointerdown", 150, 140);
    pointer("pointermove", 246, 218);
    assert.equal(activeGuides(view).length, 2);
    const preview = structuredClone(editor.scene);
    if (interruption === "Escape") key("keydown", "Escape");
    else if (interruption === "blur") emit(window, "blur");
    else {
      if (interruption === "lostpointercapture") surface.captures.delete(1);
      pointer(interruption, 0, 0);
    }
    assert.equal(view.state.gesture, null);
    assert.deepEqual(activeGuides(view), []);
    assert.deepEqual(
      editor.scene,
      interruption === "Escape" ? snappingScene : preview,
    );
    pointer("pointermove", 900, 700, { buttons: 0 });
    assert.deepEqual(activeGuides(view), []);
    if (interruption !== "Escape") key("keydown", "z", { ctrlKey: true });
    assert.deepEqual(editor.scene, snappingScene);
    assert.equal(view.state.canUndo, false);
  });
}

test("edge resize snapping preserves its opposite edge and grab offset, committing the release sample once", (t) => {
  const { editor, view, pointer, windowPointer, key } = fixture(
    t,
    snappingScene,
  );
  view.actions.select("moving");
  const originalCorners = getRectCorners(editor.scene.children[0]);
  pointer("pointerdown", 204, 140); // Four pixels outside the east edge.
  assert.equal(view.state.gesture, "resize");
  pointer("pointermove", 300, 140); // Corrected edge is 296, snapping to target left 300.
  assert.equal(editor.scene.children[0].width, 200);
  assert.equal(editor.scene.children[0].height, 80);
  assert.deepEqual(
    getRectCorners(editor.scene.children[0]).nw,
    originalCorners.nw,
  );
  assert.deepEqual(
    getRectCorners(editor.scene.children[0]).sw,
    originalCorners.sw,
  );
  assert.deepEqual(
    activeGuides(view).map(({ axis, position }) => ({ axis, position })),
    [{ axis: "x", position: 300 }],
  );
  windowPointer("pointerup", 363, 180); // Corrected edge 359 snaps to target center 360.
  assert.equal(editor.scene.children[0].width, 260);
  assert.equal(editor.scene.children[0].height, 80);
  assert.equal(
    editor.scene.children[0].cornerRadius,
    snappingScene.children[0].cornerRadius,
  );
  assert.deepEqual(editor.scene.children[1], snappingScene.children[1]);
  assert.deepEqual(activeGuides(view), []);
  const committed = structuredClone(editor.scene);
  pointer("lostpointercapture", 0, 0);
  assert.deepEqual(editor.scene, committed);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, snappingScene);
  assert.equal(view.state.canUndo, false);
  key("keydown", "z", { ctrlKey: true, shiftKey: true });
  assert.deepEqual(editor.scene, committed);
});

test("corner resizing snaps both axes and Escape restores the original geometry", (t) => {
  const { editor, view, pointer, key } = fixture(t, snappingScene);
  view.actions.select("moving");
  pointer("pointerdown", 200, 180);
  pointer("pointermove", 297, 258);
  const resized = editor.scene.children[0];
  assert.equal(resized.width, 200);
  assert.equal(resized.height, 160);
  assert.deepEqual(getRectCorners(resized).nw, { x: 100, y: 100 });
  assert.deepEqual(
    activeGuides(view).map(({ axis, position }) => ({ axis, position })),
    [
      { axis: "x", position: 300 },
      { axis: "y", position: 260 },
    ],
  );
  key("keydown", "Escape");
  assert.deepEqual(editor.scene, snappingScene);
  assert.deepEqual(activeGuides(view), []);
  assert.equal(view.state.canUndo, false);
});

test("resize minimum clamps geometry without claiming a nearby unreachable alignment", (t) => {
  const scene = {
    ...snappingScene,
    children: [
      snappingScene.children[0],
      { ...snappingScene.children[1], x: 196, y: 230, width: 40, height: 30 },
    ],
  };
  const { editor, view, pointer } = fixture(t, scene);
  view.actions.select("moving");
  pointer("pointerdown", 100, 100);
  pointer("pointermove", 197, 177);
  const node = editor.scene.children[0];
  assert.equal(node.width, 8);
  assert.equal(node.height, 8);
  assert.deepEqual(getRectCorners(node).se, { x: 200, y: 180 });
  assert.deepEqual(
    activeGuides(view),
    [],
    "the guide at x=196 would require a subminimum width",
  );
});

test("Alt and Shift recompute resize snapping immediately without moving the pointer", (t) => {
  const { editor, view, pointer, key } = fixture(t, snappingScene);
  view.actions.select("moving");
  pointer("pointerdown", 200, 180);
  pointer("pointermove", 297, 247);
  assert.equal(editor.scene.children[0].width, 200);
  assert.equal(editor.scene.children[0].height, 147);
  assert.deepEqual(
    activeGuides(view).map((guide) => guide.axis),
    ["x"],
  );
  key("keydown", "Alt", { altKey: true });
  assert.equal(editor.scene.children[0].width, 197);
  assert.equal(editor.scene.children[0].height, 147);
  assert.deepEqual(activeGuides(view), []);
  key("keyup", "Alt");
  assert.equal(editor.scene.children[0].width, 200);
  key("keydown", "Shift", { shiftKey: true });
  const locked = editor.scene.children[0];
  assert.ok(Math.abs(locked.width / locked.height - 1.25) < 1e-9);
  assert.deepEqual(getRectCorners(locked).nw, { x: 100, y: 100 });
  assert.deepEqual(
    activeGuides(view),
    [],
    "aspect-constrained handle is more than 6px from either alignment",
  );
  key("keyup", "Shift");
  assert.equal(editor.scene.children[0].width, 200);
  assert.equal(editor.scene.children[0].height, 147);
  assert.deepEqual(
    activeGuides(view).map((guide) => guide.axis),
    ["x"],
  );
  pointer("pointerup", 297, 247, { altKey: true });
  assert.equal(editor.scene.children[0].width, 197);
  assert.equal(editor.scene.children[0].height, 147);
  assert.deepEqual(activeGuides(view), []);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, snappingScene);
  assert.equal(view.state.canUndo, false);
});

test("a rotated edge snaps along its permitted local axis while the opposite edge stays fixed", (t) => {
  const scene = {
    ...snappingScene,
    children: [
      {
        ...snappingScene.children[0],
        x: 0,
        y: 0,
        transform: { a: 0, b: 1, c: -1, d: 0, tx: 300, ty: 100 },
      },
      { ...snappingScene.children[1], x: 400, y: 300, width: 80, height: 60 },
    ],
  };
  const { editor, view, pointer } = fixture(t, scene);
  view.actions.select("moving");
  const before = getRectCorners(editor.scene.children[0]);
  pointer("pointerdown", 260, 200);
  pointer("pointermove", 275, 296);
  const resized = editor.scene.children[0];
  assert.equal(resized.width, 200);
  assert.equal(resized.height, 80);
  assert.deepEqual(resized.transform, scene.children[0].transform);
  const after = getRectCorners(resized);
  assert.deepEqual(after.nw, before.nw);
  assert.deepEqual(after.sw, before.sw);
  assert.deepEqual(
    activeGuides(view).map(({ axis, position }) => ({ axis, position })),
    [{ axis: "y", position: 300 }],
  );
});

test("clicking a resize handle or dragging tangentially does not attract a nearby snap", (t) => {
  const scene = {
    ...snappingScene,
    children: [
      snappingScene.children[0],
      { ...snappingScene.children[1], x: 204, y: 260 },
    ],
  };
  const { editor, view, pointer } = fixture(t, scene);
  view.actions.select("moving");
  pointer("pointerdown", 204, 140);
  pointer("pointerup", 204, 140);
  assert.deepEqual(editor.scene, scene);
  assert.equal(view.state.canUndo, false);
  pointer("pointerdown", 204, 140);
  pointer("pointermove", 204, 220);
  assert.deepEqual(editor.scene, scene);
  assert.deepEqual(activeGuides(view), []);
  pointer("pointerup", 204, 220);
  assert.deepEqual(editor.scene, scene);
  assert.equal(view.state.canUndo, false);
});

for (const interruption of ["lostpointercapture", "pointercancel", "Escape"]) {
  test(`resize snapping clears its guides on ${interruption} with the correct history`, (t) => {
    const { editor, view, surface, pointer, key } = fixture(t, snappingScene);
    view.actions.select("moving");
    pointer("pointerdown", 200, 140);
    pointer("pointermove", 296, 140);
    assert.equal(editor.scene.children[0].width, 200);
    assert.equal(activeGuides(view).length, 1);
    const preview = structuredClone(editor.scene);
    if (interruption === "Escape") key("keydown", "Escape");
    else {
      if (interruption === "lostpointercapture") surface.captures.delete(1);
      pointer(interruption, 0, 0);
    }
    assert.equal(view.state.gesture, null);
    assert.deepEqual(activeGuides(view), []);
    assert.deepEqual(
      editor.scene,
      interruption === "Escape" ? snappingScene : preview,
    );
    pointer("pointermove", 900, 700, { buttons: 0 });
    assert.deepEqual(activeGuides(view), []);
    if (interruption !== "Escape") key("keydown", "z", { ctrlKey: true });
    assert.deepEqual(editor.scene, snappingScene);
    assert.equal(view.state.canUndo, false);
  });
}

test("an inactive editor ignores keyboard, pointer, wheel, and semantic actions without losing its state", (t) => {
  const { editor, view, pointer, key, wheel, drag, zoom2 } = fixture(t);
  view.actions.select("shape");
  drag([200, 160], [230, 185]);
  zoom2();
  const before = structuredClone(editor.scene);
  const camera = { ...editor.camera };
  editor.setActive(false);
  assert.equal(view.state.active, false);
  for (const [value, modifiers] of [
    ["Delete", {}],
    ["r", {}],
    ["ArrowLeft", {}],
    ["Escape", {}],
    [" ", {}],
    ["z", { ctrlKey: true }],
    ["d", { ctrlKey: true }],
  ])
    assert.equal(key("keydown", value, modifiers).defaultPrevented, false);
  assert.equal(wheel(200, 160, { deltaY: 120 }).defaultPrevented, false);
  pointer("pointerdown", 400, 300);
  pointer("pointermove", 500, 400);
  pointer("pointerup", 500, 400);
  view.actions.deleteSelection();
  view.actions.select("missing");
  view.actions.reset();
  assert.equal(view.actions.beginPropertyEdit("width"), false);
  assert.equal(view.actions.beginAppearanceEdit(), null);
  assert.deepEqual(editor.scene, before);
  assert.deepEqual(editor.camera, camera);
  assert.deepEqual(view.selectedIds, ["shape"]);
  assert.equal(view.state.tool, "select");
  editor.setActive(true);
  assert.equal(view.state.active, true);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, initialScene);
  assert.deepEqual(editor.camera, camera);
  assert.equal(view.state.canUndo, false);
});

test("deactivating during a transform commits one preview and clears capture and guides", (t) => {
  const { editor, view, surface, pointer, windowPointer, key } = fixture(
    t,
    snappingScene,
  );
  view.actions.select("moving");
  pointer("pointerdown", 200, 140);
  pointer("pointermove", 296, 140);
  assert.equal(editor.scene.children[0].width, 200);
  assert.equal(activeGuides(view).length, 1);
  const preview = structuredClone(editor.scene);
  editor.setActive(false);
  editor.setActive(false);
  assert.equal(surface.hasPointerCapture(1), false);
  assert.equal(view.state.gesture, null);
  assert.deepEqual(activeGuides(view), []);
  windowPointer("pointerup", 600, 600);
  assert.deepEqual(editor.scene, preview);
  editor.setActive(true);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, snappingScene);
  assert.equal(view.state.canUndo, false);
  key("keydown", "z", { ctrlKey: true, shiftKey: true });
  assert.deepEqual(editor.scene, preview);
});

test("deactivating retains the current pan and clears held navigation modifiers", (t) => {
  const { editor, view, surface, pointer, key } = fixture(t);
  view.actions.select("shape");
  key("keydown", " ");
  pointer("pointerdown", 200, 160);
  pointer("pointermove", 240, 190);
  const camera = { ...editor.camera };
  editor.setActive(false);
  assert.deepEqual(editor.camera, camera);
  assert.equal(surface.hasPointerCapture(1), false);
  assert.equal(view.state.canUndo, false);
  editor.setActive(true);
  pointer("pointerdown", 240, 190);
  assert.equal(
    view.state.gesture,
    "move",
    "Space held on the previous screen cannot start a pan",
  );
  pointer("pointerup", 240, 190);
  assert.deepEqual(editor.scene, initialScene);
});

test("deactivating commits a property edit once and rejects late previews", (t) => {
  const { editor, view, key } = fixture(t);
  view.actions.select("shape");
  assert.equal(view.actions.beginPropertyEdit("width"), true);
  view.actions.previewPropertyEdit(270);
  editor.setActive(false);
  assert.equal(view.state.propertyEditId, undefined);
  assert.equal(editor.scene.children[0].width, 270);
  view.actions.previewPropertyEdit(400);
  editor.setActive(true);
  assert.equal(editor.scene.children[0].width, 270);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, initialScene);
  assert.equal(view.state.canUndo, false);
});

const nestedScene = {
  background: initialScene.background,
  children: [
    {
      type: "frame",
      id: "frame",
      x: 0,
      y: 0,
      width: 300,
      height: 200,
      transform: { a: 0, b: 1, c: -1, d: 0, tx: 500, ty: 100 },
      children: [
        { type: "rect", id: "child-a", x: 20, y: 30, width: 80, height: 60 },
        { type: "rect", id: "child-b", x: 150, y: 40, width: 60, height: 40 },
      ],
    },
  ],
};
const resolved = (editor, id) =>
  resolveScene(editor.scene).find((entry) => entry.node.id === id).world;
function assertCornersNear(actual, expected) {
  for (const corner of ["nw", "ne", "se", "sw"]) {
    for (const axis of ["x", "y"])
      assert.ok(
        Math.abs(actual[corner][axis] - expected[corner][axis]) < 1e-8,
        `${corner}.${axis}: ${actual[corner][axis]} != ${expected[corner][axis]}`,
      );
  }
}

test("Frame selection preserves selected canvas geometry and is one undoable structural edit", (t) => {
  const { editor, view, key } = fixture(t, orderingScene);
  view.actions.selectLayers(["d", "b"]);
  const before = structuredClone(editor.scene);
  const corners = new Map(
    ["b", "d"].map((id) => [id, getRectCorners(resolved(editor, id))]),
  );
  assert.equal(view.state.canFrameSelection, true);
  key("keydown", "g", { metaKey: true, altKey: true });
  const frame = editor.scene.children.find((node) => node.type === "frame");
  assert.ok(frame);
  assert.deepEqual(
    frame.children.map((node) => node.id),
    ["b", "d"],
  );
  assert.deepEqual(
    editor.scene.children.map((node) => node.id),
    ["a", "c", frame.id, "e"],
  );
  assert.deepEqual(view.selectedIds, [frame.id]);
  for (const [id, expected] of corners)
    assertCornersNear(getRectCorners(resolved(editor, id)), expected);
  key("keydown", "z", { metaKey: true });
  assert.deepEqual(editor.scene, before);
  assert.deepEqual(new Set(view.selectedIds), new Set(["b", "d"]));
  assert.equal(view.state.canUndo, false);
  key("keydown", "z", { metaKey: true, shiftKey: true });
  assert.equal(editor.scene.children[2].type, "frame");
});

test("frame movement and rotation carry descendants once even when both are selected", (t) => {
  const { editor, view, key } = fixture(t, nestedScene);
  const original = getRectCorners(resolved(editor, "child-a"));
  view.actions.selectLayers(["frame", "child-a"]);
  key("keydown", "ArrowRight", { shiftKey: true });
  const translated = getRectCorners(resolved(editor, "child-a"));
  assert.equal(translated.nw.x, original.nw.x + 10);
  assert.equal(translated.nw.y, original.nw.y);
  assert.deepEqual(
    findNode(editor.scene, "child-a"),
    nestedScene.children[0].children[0],
  );
  view.actions.select("frame");
  view.actions.beginPropertyEdit("rotation");
  view.actions.previewPropertyEdit(180);
  view.actions.endPropertyEdit(true);
  assert.deepEqual(
    findNode(editor.scene, "child-a"),
    nestedScene.children[0].children[0],
  );
  assert.notDeepEqual(getRectCorners(resolved(editor, "child-a")), translated);
  key("keydown", "z", { ctrlKey: true });
  assertCornersNear(getRectCorners(resolved(editor, "child-a")), translated);
});

test("child edits convert world-space movement into a rotated parent and undo correctly", (t) => {
  const { editor, view, key } = fixture(t, nestedScene);
  view.actions.select("child-a");
  key("keydown", "ArrowRight", { shiftKey: true });
  const child = findNode(editor.scene, "child-a");
  assert.equal(child.transform.tx, 0);
  assert.equal(child.transform.ty, -10);
  assert.equal(getRectCorners(resolved(editor, "child-a")).nw.x, 480);
  assert.deepEqual(
    editor.scene.children[0].transform,
    nestedScene.children[0].transform,
  );
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, nestedScene);
  view.actions.beginPropertyEdit("x");
  view.actions.previewPropertyEdit(600);
  view.actions.endPropertyEdit(true);
  assert.equal(getRectCorners(resolved(editor, "child-a")).nw.x, 600);
  assert.equal(getRectCorners(resolved(editor, "child-a")).nw.y, 120);
});

test("frame edge resizing moves free-positioned children with its origin", (t) => {
  const { editor, view, pointer } = fixture(t, nestedScene);
  view.actions.select("frame");
  const before = getRectCorners(resolved(editor, "child-a"));
  // The north edge is vertical on this rotated frame; move it 20 document units left.
  pointer("pointerdown", 500, 250);
  pointer("pointermove", 480, 250, { altKey: true });
  pointer("pointerup", 480, 250, { altKey: true });
  assert.equal(editor.scene.children[0].y, 0);
  assert.equal(editor.scene.children[0].transform.tx, 480);
  assert.equal(editor.scene.children[0].height, 180);
  const moved = Object.fromEntries(
    Object.entries(before).map(([corner, point]) => [
      corner,
      { x: point.x - 20, y: point.y },
    ]),
  );
  assertCornersNear(getRectCorners(resolved(editor, "child-a")), moved);
  assert.deepEqual(
    findNode(editor.scene, "child-a"),
    nestedScene.children[0].children[0],
  );
});

test("duplicating a frame creates independent descendant IDs and deletion removes its whole subtree", (t) => {
  const { editor, view, key } = fixture(t, nestedScene);
  view.actions.selectLayers(["frame", "child-a"]);
  view.actions.duplicate();
  assert.equal(editor.scene.children.length, 2);
  const copy = editor.scene.children[1];
  const entries = resolveScene(editor.scene);
  assert.equal(
    new Set(entries.map(({ node }) => node.id)).size,
    entries.length,
  );
  assert.equal(copy.children.length, 2);
  assert.notEqual(copy.children[0].id, "child-a");
  assert.equal(getRectCorners(resolved(editor, copy.children[0].id)).nw.x, 490);
  assert.equal(getRectCorners(resolved(editor, copy.children[0].id)).nw.y, 140);
  assert.deepEqual(view.selectedIds, [copy.id]);
  view.actions.deleteSelection();
  assert.deepEqual(editor.scene, nestedScene);
  key("keydown", "z", { ctrlKey: true });
  assert.equal(editor.scene.children.length, 2);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, nestedScene);
});

test("duplicate and ordering keep selected children in their existing parent", (t) => {
  const { editor, view } = fixture(t, nestedScene);
  view.actions.select("child-a");
  view.actions.order("bring-to-front");
  assert.deepEqual(
    editor.scene.children[0].children.map((node) => node.id),
    ["child-b", "child-a"],
  );
  view.actions.reorder(["child-a"], 0);
  assert.deepEqual(
    editor.scene.children[0].children.map((node) => node.id),
    ["child-a", "child-b"],
  );
  view.actions.duplicate();
  assert.equal(editor.scene.children.length, 1);
  const copy = editor.scene.children[0].children[2];
  assert.equal(getRectCorners(resolved(editor, copy.id)).nw.x, 490);
  assert.equal(getRectCorners(resolved(editor, copy.id)).nw.y, 140);
});

test("double-click enters a frame, canvas editing targets children, and Escape selects its parent", (t) => {
  const { editor, view, surface, pointer, key } = fixture(t, nestedScene);
  pointer("pointerdown", 440, 160);
  pointer("pointerup", 440, 160);
  assert.equal(view.selectedId, "frame");
  emit(surface, "dblclick", { button: 0, clientX: 440, clientY: 160 });
  assert.equal(view.selectedId, "child-a");
  pointer("pointerdown", 440, 160);
  pointer("pointermove", 450, 160, { altKey: true });
  pointer("pointerup", 450, 160, { altKey: true });
  assert.equal(getRectCorners(resolved(editor, "child-a")).nw.x, 480);
  assert.deepEqual(
    editor.scene.children[0].transform,
    nestedScene.children[0].transform,
  );
  key("keydown", "Escape");
  assert.equal(view.selectedId, "frame");
  key("keydown", "Escape");
  assert.deepEqual(view.selectedIds, []);
});

test("rounded clips pass corner clicks through and constrain picking inside nested frame scopes", (t) => {
  const transform = { a: 0, b: 1, c: -1, d: 0.25, tx: 450, ty: 120 };
  const scene = {
    background: initialScene.background,
    children: [
      { type: "rect", id: "behind", x: 0, y: 0, width: 600, height: 600 },
      {
        type: "frame",
        id: "clip",
        x: 20,
        y: 30,
        width: 200,
        height: 200,
        transform,
        cornerRadius: 80,
        clipContent: true,
        children: [
          {
            type: "frame",
            id: "group",
            x: 0,
            y: 0,
            width: 260,
            height: 280,
            children: [
              {
                type: "rect",
                id: "child",
                x: -20,
                y: -20,
                width: 400,
                height: 400,
              },
            ],
          },
        ],
      },
    ],
  };
  const { view, surface, pointer } = fixture(t, scene);
  const click = (local) => {
    const p = transformPoint(transform, local);
    pointer("pointerdown", p.x, p.y);
    pointer("pointerup", p.x, p.y);
  };
  const corner = { x: 22, y: 32 },
    center = { x: 120, y: 130 };
  click(corner);
  assert.equal(view.selectedId, "behind");
  click(center);
  assert.equal(view.selectedId, "clip");
  const p = transformPoint(transform, center);
  emit(surface, "dblclick", { button: 0, clientX: p.x, clientY: p.y });
  assert.equal(view.selectedId, "group");
  emit(surface, "dblclick", { button: 0, clientX: p.x, clientY: p.y });
  assert.equal(view.selectedId, "child");
  click(corner);
  assert.deepEqual(
    view.selectedIds,
    [],
    "the outer clip still applies inside the nested editing scope",
  );
  click(center);
  assert.equal(view.selectedId, "child");
});

test("new shapes inside an entered frame keep their drawn document coordinates", (t) => {
  const { editor, view, key, drag } = fixture(t, nestedScene);
  view.actions.select("child-a"); // Selecting a nested layer enters its parent's editing scope.
  key("keydown", "r");
  drag([350, 330], [410, 370]);
  assert.equal(editor.scene.children.length, 1);
  const created = editor.scene.children[0].children[2];
  assert.deepEqual(getRectCorners(resolved(editor, created.id)), {
    nw: { x: 350, y: 330 },
    ne: { x: 410, y: 330 },
    se: { x: 410, y: 370 },
    sw: { x: 350, y: 370 },
  });
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, nestedScene);
});

test("mixed-parent framing and reordering are no-ops and do not consume history", (t) => {
  const scene = structuredClone(nestedScene);
  scene.children.push({
    type: "rect",
    id: "outside",
    x: 10,
    y: 10,
    width: 30,
    height: 30,
  });
  const { editor, view } = fixture(t, scene);
  view.actions.selectLayers(["child-a", "outside"]);
  assert.equal(view.state.canFrameSelection, false);
  view.actions.frameSelection();
  view.actions.reorder(["child-a", "outside"], 0);
  view.actions.order("bring-to-front");
  assert.deepEqual(editor.scene, scene);
  assert.equal(view.state.canUndo, false);
});

test("framing nested siblings preserves world transforms through a rotated ancestor", (t) => {
  const { editor, view } = fixture(t, nestedScene);
  view.actions.selectLayers(["child-a", "child-b"]);
  const before = getRectCorners(resolved(editor, "child-a"));
  view.actions.frameSelection();
  assert.equal(editor.scene.children.length, 1);
  const inner = editor.scene.children[0].children[0];
  assert.equal(inner.type, "frame");
  assert.equal(inner.children.length, 2);
  assertCornersNear(getRectCorners(resolved(editor, "child-a")), before);
});

const scopeScene = {
  background: initialScene.background,
  children: [
    {
      type: "frame",
      id: "scope-frame",
      x: 0,
      y: 0,
      width: 300,
      height: 300,
      children: [
        {
          type: "rect",
          id: "scope-child",
          x: 100,
          y: 100,
          width: 100,
          height: 100,
        },
      ],
    },
    {
      type: "rect",
      id: "scope-outside",
      x: 600,
      y: 500,
      width: 100,
      height: 100,
    },
  ],
};

test("mixed-parent layer selections use the same canvas scope in either selection order", (t) => {
  const { view, pointer } = fixture(t, scopeScene);
  for (const selection of [
    ["scope-child", "scope-outside"],
    ["scope-outside", "scope-child"],
  ]) {
    view.actions.select(selection[0]);
    view.actions.select(selection[1], true);
    pointer("pointerdown", 650, 550);
    pointer("pointerup", 650, 550);
    assert.deepEqual(
      new Set(view.selectedIds),
      new Set(selection),
      "clicking the selected root layer retains the selection",
    );
  }
});

test("mixed nested selections use their nearest common ancestor as the canvas scope", (t) => {
  const scene = {
    background: initialScene.background,
    children: [
      {
        type: "frame",
        id: "outer-scope",
        x: 0,
        y: 0,
        width: 500,
        height: 500,
        children: [
          {
            type: "frame",
            id: "inner-scope",
            x: 50,
            y: 50,
            width: 200,
            height: 200,
            children: [
              {
                type: "rect",
                id: "inner-child",
                x: 100,
                y: 100,
                width: 100,
                height: 100,
              },
            ],
          },
          {
            type: "rect",
            id: "outer-child",
            x: 350,
            y: 350,
            width: 80,
            height: 80,
          },
        ],
      },
    ],
  };
  const { view, pointer } = fixture(t, scene);
  for (const selection of [
    ["inner-child", "outer-child"],
    ["outer-child", "inner-child"],
  ]) {
    view.actions.select(selection[0]);
    view.actions.select(selection[1], true);
    pointer("pointerdown", 150, 150);
    pointer("pointerup", 150, 150);
    assert.deepEqual(view.selectedIds, ["inner-scope"]);
  }
});

test("undo restores an entered frame with an empty selection and redo restores the later root scope", (t) => {
  const { editor, view, surface, pointer, key, drag } = fixture(t, scopeScene);
  emit(surface, "dblclick", { button: 0, clientX: 250, clientY: 250 });
  assert.deepEqual(view.selectedIds, []);
  key("keydown", "r");
  drag([220, 220], [260, 260]);
  assert.equal(editor.scene.children[0].children.length, 2);
  view.actions.select("scope-outside");
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, scopeScene);
  assert.deepEqual(view.selectedIds, []);
  pointer("pointerdown", 150, 150);
  pointer("pointerup", 150, 150);
  assert.deepEqual(view.selectedIds, ["scope-child"]);
  key("keydown", "z", { ctrlKey: true, shiftKey: true });
  assert.deepEqual(view.selectedIds, ["scope-outside"]);
  pointer("pointerdown", 150, 150);
  pointer("pointerup", 150, 150);
  assert.deepEqual(view.selectedIds, ["scope-frame"]);
});

test("cancelling a drawing restores empty selection inside the entered frame", (t) => {
  const { editor, view, surface, pointer, key } = fixture(t, scopeScene);
  emit(surface, "dblclick", { button: 0, clientX: 250, clientY: 250 });
  key("keydown", "r");
  pointer("pointerdown", 220, 220);
  pointer("pointermove", 260, 260);
  key("keydown", "Escape");
  assert.deepEqual(editor.scene, scopeScene);
  assert.deepEqual(view.selectedIds, []);
  assert.equal(view.state.canUndo, false);
  pointer("pointerdown", 150, 150);
  pointer("pointerup", 150, 150);
  assert.deepEqual(view.selectedIds, ["scope-child"]);
});

test("duplication and drawing under a singular frame leave document, selection, and history untouched", (t) => {
  const scene = structuredClone(scopeScene);
  scene.children[0].transform = { a: 0, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
  const { editor, view, drag, key, surface } = fixture(t, scene);
  view.actions.select("scope-child");
  view.actions.duplicate();
  assert.deepEqual(editor.scene, scene);
  assert.deepEqual(view.selectedIds, ["scope-child"]);
  assert.equal(view.state.canUndo, false);
  key("keydown", "r");
  drag([220, 220], [260, 260]);
  assert.deepEqual(editor.scene, scene);
  assert.deepEqual(view.selectedIds, ["scope-child"]);
  assert.equal(view.state.canUndo, false);
  assert.equal(surface.hasPointerCapture(1), false);
});

const reparentScene = {
  background: initialScene.background,
  children: [
    ...structuredClone(nestedScene.children),
    { type: "rect", id: "loose", x: 600, y: 500, width: 70, height: 50 },
    {
      type: "frame",
      id: "destination",
      x: 0,
      y: 0,
      width: 200,
      height: 150,
      transform: { a: 1.2, b: 0.3, c: 0.4, d: 0.9, tx: 50, ty: 400 },
      children: [
        {
          type: "rect",
          id: "destination-child",
          x: 20,
          y: 20,
          width: 30,
          height: 40,
        },
      ],
    },
  ],
};

test("a parent-changing drop preserves world geometry, selects its roots, and undoes in one step", (t) => {
  const { editor, view, key } = fixture(t, reparentScene);
  view.actions.select("loose");
  const before = structuredClone(editor.scene);
  const corners = getRectCorners(resolved(editor, "child-a"));
  assert.equal(view.actions.moveLayers(["child-a"], "destination", 1), true);
  assert.deepEqual(
    findNode(editor.scene, "frame").children.map((node) => node.id),
    ["child-b"],
  );
  assert.deepEqual(
    findNode(editor.scene, "destination").children.map((node) => node.id),
    ["destination-child", "child-a"],
  );
  assert.deepEqual(view.selectedIds, ["child-a"]);
  assertCornersNear(getRectCorners(resolved(editor, "child-a")), corners);
  key("keydown", "z", { metaKey: true });
  assert.deepEqual(editor.scene, before);
  assert.deepEqual(view.selectedIds, ["loose"]);
  assert.equal(view.state.canUndo, false);
  key("keydown", "z", { metaKey: true, shiftKey: true });
  assert.deepEqual(view.selectedIds, ["child-a"]);
  assertCornersNear(getRectCorners(resolved(editor, "child-a")), corners);
  key("keydown", "ArrowRight");
  const moved = getRectCorners(resolved(editor, "child-a"));
  for (const corner of Object.keys(corners))
    assert.ok(Math.abs(moved[corner].x - corners[corner].x - 1) < 1e-8);
});

test("moving a frame and a selected descendant across parents carries the subtree exactly once", (t) => {
  const { editor, view, key } = fixture(t, reparentScene);
  const before = structuredClone(editor.scene);
  const corners = getRectCorners(resolved(editor, "child-a"));
  view.actions.selectLayers(["child-a", "frame", "loose"]);
  assert.equal(
    view.actions.moveLayers(["child-a", "frame", "loose"], "destination", 0),
    true,
  );
  assert.deepEqual(
    editor.scene.children.map((node) => node.id),
    ["destination"],
  );
  assert.deepEqual(
    findNode(editor.scene, "destination").children.map((node) => node.id),
    ["frame", "loose", "destination-child"],
  );
  assert.deepEqual(view.selectedIds, ["frame", "loose"]);
  assert.deepEqual(
    findNode(editor.scene, "frame").children,
    nestedScene.children[0].children,
  );
  assertCornersNear(getRectCorners(resolved(editor, "child-a")), corners);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, before);
  assert.equal(view.state.canUndo, false);
});

test("dropping out of a frame restores root editing scope and undo restores the nested scope", (t) => {
  const { editor, view, key, pointer } = fixture(t, reparentScene);
  view.actions.select("child-a");
  const corners = getRectCorners(resolved(editor, "child-a"));
  assert.equal(view.actions.moveLayers(["child-a"], null, 3), true);
  assert.equal(editor.scene.children.at(-1).id, "child-a");
  assertCornersNear(getRectCorners(resolved(editor, "child-a")), corners);
  pointer("pointerdown", 630, 520);
  pointer("pointerup", 630, 520);
  assert.equal(
    view.selectedId,
    "loose",
    "root siblings are now canvas targets",
  );
  key("keydown", "z", { ctrlKey: true });
  assert.equal(view.selectedId, "child-a");
  pointer("pointerdown", 440, 280);
  pointer("pointerup", 440, 280);
  assert.equal(
    view.selectedId,
    "child-b",
    "undo restores the source parent editing scope",
  );
});

test("invalid parent drops preserve selection and redo while valid unchanged drops add no history", (t) => {
  const { editor, view, key } = fixture(t, reparentScene);
  view.actions.select("loose");
  view.actions.moveLayers(["loose"], "destination", 1);
  key("keydown", "z", { ctrlKey: true });
  const before = structuredClone(editor.scene);
  const invalid = [
    [["frame"], "frame", 0],
    [["frame"], "child-a", 0],
    [["loose"], "missing", 0],
    [["missing"], null, 0],
    [["child-a"], "destination", 2],
    [["child-a"], "destination", -1],
    [["child-a"], "destination", NaN],
  ];
  for (const args of invalid) {
    assert.equal(view.actions.moveLayers(...args), false);
    assert.deepEqual(editor.scene, before);
    assert.deepEqual(view.selectedIds, ["loose"]);
    assert.equal(view.state.canUndo, false);
    assert.equal(view.state.canRedo, true);
  }
  assert.equal(view.actions.moveLayers(["loose"], null, 2), true);
  assert.deepEqual(editor.scene, before);
  assert.equal(view.state.canUndo, false);
  assert.equal(view.state.canRedo, true);
});

test("parent drops cannot interrupt canvas or layer gestures or mutate an inactive editor", (t) => {
  const { editor, view, key, pointer } = fixture(t, reparentScene);
  const before = structuredClone(editor.scene);
  pointer("pointerdown", 630, 520);
  assert.equal(view.state.gesture, "move");
  assert.equal(view.actions.moveLayers(["child-a"], "destination", 0), false);
  key("keydown", "Escape");
  view.isLayerDragging = true;
  assert.equal(view.actions.moveLayers(["child-a"], "destination", 0), false);
  view.isLayerDragging = false;
  view.actions.setTool("rectangle");
  assert.equal(view.actions.moveLayers(["child-a"], "destination", 0), false);
  view.actions.setTool("select");
  editor.setActive(false);
  assert.equal(view.actions.moveLayers(["child-a"], "destination", 0), false);
  assert.deepEqual(editor.scene, before);
  assert.equal(view.state.canUndo, false);
});

test("unframe preserves transformed children and stacking position in one undoable action", (t) => {
  const { editor, view, key } = fixture(t, reparentScene);
  view.actions.select("frame");
  const before = structuredClone(editor.scene);
  const corners = new Map(
    ["child-a", "child-b"].map((id) => [
      id,
      getRectCorners(resolved(editor, id)),
    ]),
  );
  assert.equal(view.state.canUnframeSelection, true);
  assert.equal(
    key("keydown", "G", { metaKey: true, shiftKey: true }).defaultPrevented,
    true,
  );
  assert.deepEqual(
    editor.scene.children.map((node) => node.id),
    ["child-a", "child-b", "loose", "destination"],
  );
  assert.deepEqual(view.selectedIds, ["child-a", "child-b"]);
  for (const [id, expected] of corners)
    assertCornersNear(getRectCorners(resolved(editor, id)), expected);
  assert.equal(view.state.canUnframeSelection, false);
  key("keydown", "z", { metaKey: true });
  assert.deepEqual(editor.scene, before);
  assert.deepEqual(view.selectedIds, ["frame"]);
  assert.equal(view.state.canUndo, false);
  key("keydown", "z", { metaKey: true, shiftKey: true });
  assert.deepEqual(view.selectedIds, ["child-a", "child-b"]);
  assert.equal(findNode(editor.scene, "frame"), undefined);
});

test("unframing multiple frames preserves mixed nonframe selection and changes history once", (t) => {
  const { editor, view, key } = fixture(t, reparentScene);
  view.actions.selectLayers(["destination", "loose", "frame", "child-a"]);
  const ids = ["child-a", "child-b", "loose", "destination-child"];
  const before = new Map(
    ids.map((id) => [id, getRectCorners(resolved(editor, id))]),
  );
  view.actions.unframeSelection();
  assert.deepEqual(
    editor.scene.children.map((node) => node.id),
    ids,
  );
  assert.deepEqual(view.selectedIds, ids);
  for (const [id, corners] of before)
    assertCornersNear(getRectCorners(resolved(editor, id)), corners);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, reparentScene);
  assert.equal(view.state.canUndo, false);
});

test("unframe dissolves only the selected outer frame and repeated shortcuts do not dissolve its promoted frame", (t) => {
  const inner = structuredClone(nestedScene.children[0]);
  const scene = {
    background: initialScene.background,
    children: [
      {
        type: "frame",
        id: "outer",
        x: 0,
        y: 0,
        width: 700,
        height: 600,
        children: [inner],
      },
    ],
  };
  const { editor, view, key } = fixture(t, scene);
  view.actions.selectLayers(["outer", "frame", "child-a"]);
  key("keydown", "g", { ctrlKey: true, shiftKey: true });
  assert.deepEqual(
    editor.scene.children.map((node) => node.id),
    ["frame"],
  );
  assert.deepEqual(view.selectedIds, ["frame"]);
  key("keydown", "g", { ctrlKey: true, shiftKey: true, repeat: true });
  assert.equal(editor.scene.children[0].type, "frame");
  assert.equal(view.state.canUnframeSelection, true);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, scene);
  assert.equal(view.state.canUndo, false);
});

test("empty frame removal is undoable and invalid unframe selections leave redo intact", (t) => {
  const empty = {
    type: "frame",
    id: "empty",
    x: 100,
    y: 100,
    width: 100,
    height: 100,
    children: [],
  };
  const scene = {
    background: initialScene.background,
    children: [empty, ...initialScene.children],
  };
  const { editor, view, key } = fixture(t, scene);
  view.actions.select("empty");
  view.actions.unframeSelection();
  assert.deepEqual(editor.scene.children, initialScene.children);
  assert.deepEqual(view.selectedIds, []);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, scene);
  assert.deepEqual(view.selectedIds, ["empty"]);
  view.actions.select("shape");
  assert.equal(view.state.canUnframeSelection, false);
  view.actions.unframeSelection();
  assert.deepEqual(editor.scene, scene);
  assert.equal(view.state.canUndo, false);
  assert.equal(view.state.canRedo, true);
});

test("unframe shortcuts leave native inputs and in-progress interactions alone", (t) => {
  const { editor, view, key, pointer } = fixture(t, nestedScene);
  view.actions.select("frame");
  for (const selector of [
    "input",
    "textarea",
    "select",
    '[role="combobox"]',
    '[role="listbox"]',
    "#theme-panel",
  ]) {
    const target = new HTMLElementStub();
    target.closest = (query) =>
      query
        .split(",")
        .map((part) => part.trim())
        .includes(selector)
        ? target
        : null;
    assert.equal(
      key("keydown", "G", { metaKey: true, shiftKey: true, target })
        .defaultPrevented,
      false,
      selector,
    );
    assert.deepEqual(editor.scene, nestedScene);
  }
  for (const properties of [
    { isComposing: true },
    { defaultPrevented: true },
    { altKey: true },
    { metaKey: false },
  ]) {
    key("keydown", "G", { metaKey: true, shiftKey: true, ...properties });
    assert.deepEqual(editor.scene, nestedScene);
  }
  pointer("pointerdown", 440, 160);
  assert.equal(view.state.gesture, "move");
  view.actions.unframeSelection();
  assert.deepEqual(editor.scene, nestedScene);
  key("keydown", "Escape");
  view.isLayerDragging = true;
  key("keydown", "G", { metaKey: true, shiftKey: true });
  assert.deepEqual(editor.scene, nestedScene);
  view.isLayerDragging = false;
  view.actions.setTool("rectangle");
  view.actions.unframeSelection();
  assert.deepEqual(editor.scene, nestedScene);
  view.actions.setTool("select");
  editor.setActive(false);
  view.actions.unframeSelection();
  assert.deepEqual(editor.scene, nestedScene);
  assert.equal(view.state.canUndo, false);
});

test("unframing inside an ancestor keeps editing there and undo restores the original selection", (t) => {
  const scene = {
    background: initialScene.background,
    children: [
      {
        type: "frame",
        id: "outer",
        x: 0,
        y: 0,
        width: 800,
        height: 700,
        children: [
          ...structuredClone(nestedScene.children),
          {
            type: "rect",
            id: "sibling",
            x: 650,
            y: 450,
            width: 80,
            height: 80,
          },
        ],
      },
    ],
  };
  const { editor, view, key, pointer } = fixture(t, scene);
  view.actions.select("frame");
  view.actions.unframeSelection();
  assert.deepEqual(
    findNode(editor.scene, "outer").children.map((node) => node.id),
    ["child-a", "child-b", "sibling"],
  );
  pointer("pointerdown", 680, 480);
  pointer("pointerup", 680, 480);
  assert.equal(
    view.selectedId,
    "sibling",
    "the enclosing frame remains the canvas editing scope",
  );
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, scene);
  assert.deepEqual(view.selectedIds, ["frame"]);
  key("keydown", "Escape");
  assert.deepEqual(view.selectedIds, ["outer"]);
});

test("renaming a nested layer changes only its display name in one undoable edit", (t) => {
  const { editor, view, key, pointer } = fixture(t, nestedScene);
  view.actions.select("child-a");
  const childBefore = structuredClone(findNode(editor.scene, "child-a"));
  const parentTransform = structuredClone(
    findNode(editor.scene, "frame").transform,
  );
  const sibling = findNode(editor.scene, "child-b");
  assert.equal(view.actions.renameLayer("child-a", "  Hero card  "), true);
  assert.deepEqual(findNode(editor.scene, "child-a"), {
    ...childBefore,
    name: "Hero card",
  });
  assert.deepEqual(findNode(editor.scene, "frame").transform, parentTransform);
  assert.equal(findNode(editor.scene, "child-b"), sibling);
  assert.deepEqual(view.selectedIds, ["child-a"]);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, nestedScene);
  assert.equal(view.state.canUndo, false);
  key("keydown", "z", { ctrlKey: true, shiftKey: true });
  assert.equal(findNode(editor.scene, "child-a").name, "Hero card");
  pointer("pointerdown", 440, 280);
  pointer("pointerup", 440, 280);
  assert.equal(
    view.selectedId,
    "child-b",
    "renaming preserves the nested canvas editing scope",
  );
});

test("clearing a name removes the optional field and no-op renames preserve redo", (t) => {
  const { editor, view, key } = fixture(t, initialScene);
  view.actions.select("shape");
  assert.equal(view.actions.renameLayer("shape", "Card"), true);
  assert.equal(view.actions.renameLayer("shape", "  \n "), true);
  assert.equal(Object.hasOwn(editor.scene.children[0], "name"), false);
  key("keydown", "z", { metaKey: true });
  assert.equal(editor.scene.children[0].name, "Card");
  assert.equal(view.actions.renameLayer("shape", " Card "), true);
  assert.equal(view.actions.renameLayer("missing", "Missing"), false);
  assert.equal(view.state.canRedo, true);
  key("keydown", "z", { metaKey: true });
  assert.deepEqual(editor.scene, initialScene);
  assert.equal(view.state.canUndo, false);
  assert.equal(view.actions.renameLayer("shape", "  "), true);
  assert.equal(view.state.canUndo, false);
  assert.equal(view.state.canRedo, true);
});

test("duplicating named frames retains names throughout the subtree with independent IDs", (t) => {
  const { editor, view } = fixture(t, nestedScene);
  view.actions.select("frame");
  view.actions.renameLayer("frame", "Card");
  view.actions.renameLayer("child-a", "Title");
  view.actions.duplicate();
  const copy = editor.scene.children[1];
  assert.equal(copy.name, "Card");
  assert.notEqual(copy.id, "frame");
  assert.equal(copy.children[0].name, "Title");
  assert.notEqual(copy.children[0].id, "child-a");
  view.actions.renameLayer(copy.children[0].id, "Copy title");
  assert.equal(findNode(editor.scene, "child-a").name, "Title");
  assert.deepEqual(
    view.selectedIds,
    [copy.id],
    "renaming by ID leaves selection unchanged",
  );
});

test("renaming cannot interrupt gestures, layer dragging, drawing tools, or inactive editors", (t) => {
  const { editor, view, pointer, key } = fixture(t, initialScene);
  pointer("pointerdown", 200, 160);
  assert.equal(view.actions.renameLayer("shape", "Moved"), false);
  key("keydown", "Escape");
  view.isLayerDragging = true;
  assert.equal(view.actions.renameLayer("shape", "Dragging"), false);
  view.isLayerDragging = false;
  view.actions.setTool("rectangle");
  assert.equal(view.actions.renameLayer("shape", "Drawing"), false);
  view.actions.setTool("select");
  editor.setActive(false);
  assert.equal(view.actions.renameLayer("shape", "Inactive"), false);
  assert.deepEqual(editor.scene, initialScene);
  assert.equal(view.state.canUndo, false);
});

test("a rename commits an open property session first without folding it into name history", (t) => {
  const { editor, view, key } = fixture(t, initialScene);
  view.actions.select("shape");
  view.actions.beginPropertyEdit("width");
  view.actions.previewPropertyEdit(240);
  view.actions.renameLayer("shape", "Wide card");
  assert.equal(editor.scene.children[0].width, 240);
  assert.equal(editor.scene.children[0].name, "Wide card");
  key("keydown", "z", { ctrlKey: true });
  assert.equal(editor.scene.children[0].width, 240);
  assert.equal(editor.scene.children[0].name, undefined);
  key("keydown", "z", { ctrlKey: true });
  assert.deepEqual(editor.scene, initialScene);
  assert.equal(view.state.canUndo, false);
});

test("names survive icon changes, and singular ancestors do not affect metadata edits", (t) => {
  const fill = { type: "solid", color: { r: 1, g: 1, b: 1, a: 1 } };
  const scene = {
    background: initialScene.background,
    children: [
      {
        type: "icon",
        id: "symbol",
        x: 200,
        y: 200,
        width: 24,
        height: 24,
        iconId: "check",
        fill,
      },
      {
        type: "frame",
        id: "collapsed-transform",
        x: 0,
        y: 0,
        width: 100,
        height: 100,
        transform: { a: 0, b: 0, c: 0, d: 1, tx: 10, ty: 20 },
        children: [
          {
            type: "rect",
            id: "nested-metadata",
            x: 10,
            y: 10,
            width: 20,
            height: 20,
          },
        ],
      },
    ],
  };
  const { editor, view } = fixture(t, scene);
  view.actions.select("symbol");
  view.actions.renameLayer("symbol", "Status");
  view.actions.setIcon("rectangle");
  assert.equal(findNode(editor.scene, "symbol").name, "Status");
  const before = structuredClone(findNode(editor.scene, "nested-metadata"));
  assert.equal(
    view.actions.renameLayer("nested-metadata", "Hidden content"),
    true,
  );
  assert.deepEqual(findNode(editor.scene, "nested-metadata"), {
    ...before,
    name: "Hidden content",
  });
  assert.deepEqual(
    findNode(editor.scene, "collapsed-transform").transform,
    scene.children[1].transform,
  );
});
