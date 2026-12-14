import test from "node:test";
import assert from "node:assert/strict";
import { setMaxListeners } from "node:events";
import {
  ElementStub,
  descendants,
  installWorkspaceDom,
} from "./workspace-dom.mjs";
import { createMotion } from "../src/core/motion.ts";

const { createIconEditor } = await import("../src/screens/icon-editor.ts");
const { themeColor } = await import("../src/theme.ts");
const { iconCatalog, updateIconGraphic, originalIconGraphic } =
  await import("../src/icons/index.ts");
const { layoutIconEditor, iconPointToScreen } =
  await import("../src/screens/icon-editor-layout.ts");
const { uiLayers } = await import("../src/ui.ts");

const fixtureGraphic = () => ({
  viewBox: { x: 0, y: 0, width: 24, height: 24 },
  shapes: [
    {
      path: [
        { type: "move", to: { x: 3.25, y: 6.8 } },
        {
          type: "cubic",
          control1: { x: 7, y: 5 },
          control2: { x: 13, y: 9 },
          to: { x: 16, y: 12 },
        },
      ],
      stroke: { width: 2, cap: "round", join: "round" },
    },
  ],
});

function setup(t, motion, viewportWidth = 1000) {
  const restoreDom = installWorkspaceDom();
  const before = iconCatalog.select.graphic;
  const drawing = fixtureGraphic();
  updateIconGraphic("select", drawing);
  const surface = new ElementStub();
  surface.clientWidth = viewportWidth;
  let backRequests = 0;
  const editor = createIconEditor(surface, () => backRequests++, motion);
  // The screen owns many semantic controls under one abort signal, as it does in the browser.
  setMaxListeners(1000);
  editor.open("select");
  editor.setActive(true);
  void editor.overlay;
  const current = layoutIconEditor(
    surface.clientWidth,
    surface.clientHeight,
    drawing.viewBox,
  );
  const anchor = iconPointToScreen(
    drawing.shapes[0].path[0].to,
    drawing.viewBox,
    current.artboard,
  );
  function pointer(type, point = anchor, extra = {}) {
    const event = Object.assign(new Event(type, { cancelable: true }), {
      clientX: point.x,
      clientY: point.y,
      pointerId: 1,
      button: 0,
      buttons: type === "pointerup" ? 0 : 1,
      isPrimary: true,
      altKey: false,
      ...extra,
    });
    surface.dispatchEvent(event);
    return event;
  }
  const screenPoint = (point) =>
    iconPointToScreen(point, drawing.viewBox, current.artboard);
  function click(point = anchor, extra = {}) {
    pointer("pointerdown", point, extra);
    pointer("pointerup", point, extra);
  }
  function doubleClick(point = anchor, extra = {}) {
    click(point, { detail: 1, ...extra });
    click(point, { detail: 2, ...extra });
    pointer("dblclick", point, { detail: 2, ...extra });
  }
  function selected() {
    void editor.overlay;
    return descendants(surface)
      .filter(
        (child) =>
          child.dataset.pathPoint &&
          child.attributes.get("aria-pressed") === "true",
      )
      .map((child) => child.dataset.pathPoint)
      .sort();
  }
  function key(value, extra = {}, target) {
    const event = Object.assign(new Event("keydown", { cancelable: true }), {
      key: value,
      code: value === " " ? "Space" : value,
      repeat: false,
      shiftKey: false,
      altKey: false,
      metaKey: false,
      ctrlKey: false,
      isComposing: false,
      ...extra,
    });
    if (target) Object.defineProperty(event, "target", { value: target });
    window.dispatchEvent(event);
    return event;
  }
  function keyup(value) {
    window.dispatchEvent(
      Object.assign(new Event("keyup"), {
        key: value,
        code: value === " " ? "Space" : value,
      }),
    );
  }
  function wheel(point, extra = {}) {
    const event = Object.assign(new Event("wheel", { cancelable: true }), {
      clientX: point.x,
      clientY: point.y,
      deltaX: 0,
      deltaY: 0,
      deltaMode: 0,
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      ...extra,
    });
    surface.dispatchEvent(event);
    return event;
  }
  function action(name) {
    void editor.overlay;
    const button = descendants(surface).find(
      (child) => child.id === `icon-editor-${name}`,
    );
    assert.ok(
      button && !button.hidden && !button.disabled,
      `${name} is available`,
    );
    button.dispatchEvent(new Event("click"));
  }
  const rect = (id) =>
    uiLayers(editor.overlay)
      .flatMap((layer) => layer.rectangles)
      .find((item) => item.id === id);
  const liveScreenPoint = (point) =>
    iconPointToScreen(
      point,
      iconCatalog.select.graphic.viewBox,
      rect("icon-artboard"),
    );
  function zoom(action) {
    void editor.overlay;
    const button = appearanceControl(surface, `icon-editor-zoom-${action}`);
    assert.ok(
      button && !button.hidden && !button.disabled,
      `zoom ${action} is available`,
    );
    button.dispatchEvent(new Event("click"));
  }
  function toolbarPoint(action) {
    const bounds = rect(`icon-editor-toolbar-${action}`);
    assert.ok(bounds, `${action} is painted`);
    return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  }
  t.after(() => {
    editor.destroy();
    updateIconGraphic("select", before);
    restoreDom();
  });
  return {
    surface,
    editor,
    drawing,
    anchor,
    layout: current,
    scale: current.scale,
    get backRequests() {
      return backRequests;
    },
    pointer,
    action,
    screenPoint,
    liveScreenPoint,
    click,
    doubleClick,
    selected,
    key,
    keyup,
    wheel,
    zoom,
    rect,
    toolbarPoint,
  };
}

function cubicPoint(from, command, t) {
  const s = 1 - t;
  const component = (axis) =>
    s ** 3 * from[axis] +
    3 * s ** 2 * t * command.control1[axis] +
    3 * s * t ** 2 * command.control2[axis] +
    t ** 3 * command.to[axis];
  return { x: component("x"), y: component("y") };
}

function nearPoint(actual, expected, tolerance = 1e-6) {
  assert.ok(
    Math.hypot(actual.x - expected.x, actual.y - expected.y) < tolerance,
    `${JSON.stringify(actual)} is near ${JSON.stringify(expected)}`,
  );
}

test("the icon canvas fills the viewport and supports transformed point editing and navigation around floating chrome", (t) => {
  const {
    editor,
    surface,
    drawing,
    liveScreenPoint,
    pointer,
    selected,
    key,
    keyup,
    wheel,
    action,
    rect,
  } = setup(t);
  const viewport = {
    x: 0,
    y: 0,
    width: surface.clientWidth,
    height: surface.clientHeight,
  };
  const anchor = drawing.shapes[0].path[0].to;
  const areas = [
    {
      name: "former header",
      point: { x: viewport.width / 2, y: 8 },
      delta: { x: 0, y: 8 },
    },
    {
      name: "beside the floating panels",
      point: { x: viewport.width - 8, y: viewport.height / 2 },
      delta: { x: -8, y: 0 },
    },
    {
      name: "below the floating tools",
      point: { x: viewport.width / 2, y: viewport.height - 8 },
      delta: { x: 0, y: -8 },
    },
  ];
  for (const { name, point, delta } of areas) {
    const before = liveScreenPoint(anchor);
    assert.equal(
      wheel(point, { deltaX: before.x - point.x, deltaY: before.y - point.y })
        .defaultPrevented,
      true,
    );
    nearPoint(liveScreenPoint(anchor), point);
    const previousZoom = editor.camera.zoom;
    wheel(point, { ctrlKey: true, deltaY: -Math.log(1.25) / 0.002 });
    assert.equal(
      editor.camera.zoom,
      previousZoom * 1.25,
      `${name} accepts pointer-anchored zoom`,
    );
    nearPoint(liveScreenPoint(anchor), point);

    const layers = uiLayers(editor.overlay);
    const drawingLayer = layers.find((layer) =>
      layer.rectangles.some((item) => item.id === "icon-artboard"),
    );
    const handleLayer = layers.find((layer) =>
      layer.rectangles.some((item) => item.id === "icon-point-0:0:to"),
    );
    assert.deepEqual(drawingLayer.clip, viewport);
    assert.deepEqual(handleLayer.clip, viewport);
    const handle = rect("icon-point-0:0:to");
    nearPoint(
      { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 },
      point,
    );
    const scale = rect("icon-artboard").width / drawing.viewBox.width;
    pointer("pointerdown", point);
    assert.equal(
      surface.captures.size,
      1,
      `${name} can capture its visible anchor`,
    );
    pointer(
      "pointerup",
      { x: point.x + delta.x, y: point.y + delta.y },
      { altKey: true },
    );
    nearPoint(iconCatalog.select.graphic.shapes[0].path[0].to, {
      x: anchor.x + delta.x / scale,
      y: anchor.y + delta.y / scale,
    });
    assert.deepEqual(selected(), ["0:0:to"]);
    action("undo");
    assert.equal(iconCatalog.select.graphic, drawing);

    const camera = { ...editor.camera };
    key(" ");
    pointer("pointerdown", point);
    assert.equal(surface.captures.size, 1);
    pointer("pointerup", { x: point.x + delta.x, y: point.y + delta.y });
    keyup(" ");
    nearPoint(editor.camera, { x: camera.x + delta.x, y: camera.y + delta.y });
    assert.equal(editor.camera.zoom, camera.zoom);
    assert.deepEqual(selected(), ["0:0:to"]);
    assert.equal(
      iconCatalog.select.graphic,
      drawing,
      `${name} panning preserves path geometry`,
    );
  }
});

test("the icon editor removes its standalone Back control and preserves contextual Escape navigation", (t) => {
  const fixture = setup(t);
  const { editor, surface, click, selected, key, rect } = fixture;
  assert.equal(
    descendants(surface).find((child) => child.id === "icon-editor-back"),
    undefined,
  );
  assert.equal(rect("icon-action-back"), undefined);
  assert.equal(
    uiLayers(editor.overlay).some((layer) =>
      layer.labels.some((label) => label.text === "Back"),
    ),
    false,
  );
  click();
  key("Escape");
  assert.deepEqual(selected(), []);
  assert.equal(
    fixture.backRequests,
    0,
    "Escape first clears the point selection",
  );
  key("Escape");
  assert.equal(fixture.backRequests, 1);
  editor.setActive(false);
  key("Escape");
  assert.equal(
    fixture.backRequests,
    1,
    "an inactive icon editor does not handle navigation",
  );
});

test("icon camera pan and pointer-anchored zoom move the artboard while preview and chrome stay fixed", (t) => {
  const {
    editor,
    surface,
    drawing,
    click,
    selected,
    wheel,
    zoom,
    liveScreenPoint,
    rect,
    layout,
  } = setup(t);
  click();
  const selection = selected();
  const before = { ...rect("icon-artboard") };
  const fixed = [
    "icon-preview-panel",
    "icon-path-appearance",
    "icon-editor-toolbar",
    "icon-editor-toolbar-secondary",
  ].map((id) => [id, { ...rect(id) }]);
  const previewIcons = () =>
    uiLayers(editor.overlay).find((layer) =>
      layer.labels.some((label) => label.text === "select"),
    ).icons;
  const preview = structuredClone(previewIcons());
  const center = {
    x: layout.fitBounds.x + layout.fitBounds.width / 2,
    y: layout.fitBounds.y + layout.fitBounds.height / 2,
  };
  assert.equal(
    wheel(center, { deltaX: 18, deltaY: 26 }).defaultPrevented,
    true,
  );
  nearPoint(rect("icon-artboard"), { x: before.x - 18, y: before.y - 26 });
  wheel(center, { deltaY: 14, shiftKey: true });
  nearPoint(rect("icon-artboard"), { x: before.x - 32, y: before.y - 26 });
  const anchor = liveScreenPoint(drawing.shapes[0].path[0].to);
  wheel(anchor, { deltaY: -Math.log(2) / 0.002, ctrlKey: true });
  assert.equal(editor.camera.zoom, 2);
  nearPoint(liveScreenPoint(drawing.shapes[0].path[0].to), anchor);
  assert.equal(rect("icon-artboard").width, before.width * 2);
  for (const [id, bounds] of fixed) assert.deepEqual(rect(id), bounds);
  assert.deepEqual(previewIcons(), preview);
  assert.deepEqual(selected(), selection);
  assert.equal(iconCatalog.select.graphic, drawing);
  assert.equal(appearanceControl(surface, "icon-editor-undo").hidden, true);

  const board = rect("icon-artboard");
  const centerInIcon = {
    x: ((center.x - board.x) / board.width) * 24,
    y: ((center.y - board.y) / board.height) * 24,
  };
  zoom("reset");
  assert.equal(editor.camera.zoom, 1);
  nearPoint(liveScreenPoint(centerInIcon), center);
  assert.notEqual(
    editor.camera.x,
    0,
    "reset zoom preserves the panned view center",
  );
  const saved = { ...editor.camera };
  editor.open("select");
  assert.deepEqual(editor.camera, saved);
  editor.setActive(false);
  editor.setActive(true);
  assert.deepEqual(editor.camera, saved);
  editor.open("undo");
  assert.deepEqual(editor.camera, { x: 0, y: 0, zoom: 1 });
  editor.open("select");
  assert.deepEqual(editor.camera, { x: 0, y: 0, zoom: 1 });
});

test("a mobile pinch follows both fingers and rolls back an interrupted anchor drag and its selection", (t) => {
  const {
    editor,
    surface,
    drawing,
    anchor,
    pointer,
    selected,
    liveScreenPoint,
    click,
    layout,
  } = setup(t, undefined, 390);
  const first = { pointerType: "touch", pointerId: 1 };
  const second = { pointerType: "touch", pointerId: 2, isPrimary: false };
  click(liveScreenPoint(drawing.shapes[0].path[1].to));
  const previous = selected();
  const left = { x: anchor.x + 15, y: anchor.y };
  const right = { x: left.x + 55, y: left.y };
  const focus = { x: (left.x + right.x) / 2, y: left.y };
  const local = {
    x: (focus.x - layout.artboard.x) / layout.scale,
    y: (focus.y - layout.artboard.y) / layout.scale,
  };
  pointer("pointerdown", anchor, first);
  pointer("pointermove", left, first);
  assert.notEqual(iconCatalog.select.graphic, drawing);
  pointer("pointerdown", right, second);
  assert.equal(iconCatalog.select.graphic, drawing);
  assert.deepEqual(selected(), previous);
  const end = { x: right.x + 55, y: right.y };
  pointer("pointermove", end, second);
  assert.equal(editor.camera.zoom, 2);
  nearPoint(liveScreenPoint(local), { x: (left.x + end.x) / 2, y: left.y });
  const camera = { ...editor.camera };
  pointer("pointerup", end, second);
  pointer("pointermove", { x: left.x, y: left.y + 38 }, first);
  pointer("pointerup", left, first);
  assert.deepEqual(editor.camera, camera);
  assert.deepEqual(selected(), previous);
  assert.equal(surface.captures.size, 0);
  assert.equal(appearanceControl(surface, "icon-editor-undo").hidden, true);
});

test("pinching while drawing preserves earlier pen anchors and single-touch editing resumes after release", (t) => {
  const {
    editor,
    surface,
    drawing,
    screenPoint,
    liveScreenPoint,
    pointer,
    click,
    action,
    key,
  } = setup(t, undefined, 390);
  const first = { pointerType: "touch", pointerId: 1 };
  const second = { pointerType: "touch", pointerId: 2, isPrimary: false };
  action("pen");
  click(screenPoint({ x: 6, y: 10 }), first);
  const left = screenPoint({ x: 11, y: 10 });
  const right = screenPoint({ x: 18, y: 10 });
  pointer("pointerdown", left, first);
  pointer("pointerdown", right, second);
  pointer("pointermove", screenPoint({ x: 20, y: 10 }), second);
  assert.ok(editor.camera.zoom > 1);
  pointer("pointercancel", left, first);
  pointer("pointerup", right, second);
  assert.equal(surface.captures.size, 0);
  click(liveScreenPoint({ x: 13, y: 15 }), first);
  key("Enter");
  assert.deepEqual(
    iconCatalog.select.graphic.shapes[drawing.shapes.length].path.map(
      (command) => command.to,
    ),
    [
      { x: 6, y: 10 },
      { x: 13, y: 15 },
    ],
  );
});

test("a touch on the icon toolbar keeps its action when another finger touches the canvas", (t) => {
  const { editor, surface, pointer, toolbarPoint, anchor } = setup(
    t,
    undefined,
    390,
  );
  const first = { pointerType: "touch", pointerId: 1 };
  const second = { pointerType: "touch", pointerId: 2, isPrimary: false };
  const snap = toolbarPoint("snap");
  const camera = { ...editor.camera };
  pointer("pointerdown", snap, first);
  pointer("pointerdown", anchor, second);
  pointer("pointermove", { x: anchor.x + 30, y: anchor.y }, second);
  pointer("pointerup", anchor, second);
  pointer("pointerup", snap, first);
  assert.deepEqual(editor.camera, camera);
  void editor.overlay;
  assert.equal(
    appearanceControl(surface, "icon-editor-snap").attributes.get(
      "aria-pressed",
    ),
    "false",
  );
});

test("point drags and curve insertion use the transformed icon coordinates without recording the camera in history", (t) => {
  const {
    editor,
    drawing,
    wheel,
    liveScreenPoint,
    pointer,
    doubleClick,
    selected,
    action,
    rect,
  } = setup(t);
  const originalAnchor = liveScreenPoint(drawing.shapes[0].path[0].to);
  wheel(originalAnchor, { ctrlKey: true, deltaY: -Math.log(2) / 0.002 });
  wheel(originalAnchor, { deltaX: -20, deltaY: 15 });
  const camera = { ...editor.camera };
  const anchor = liveScreenPoint(drawing.shapes[0].path[0].to);
  const scale = rect("icon-artboard").width / drawing.viewBox.width;
  pointer("pointerdown", anchor);
  pointer(
    "pointerup",
    { x: anchor.x + scale * 1.5, y: anchor.y - scale * 0.25 },
    { altKey: true },
  );
  nearPoint(iconCatalog.select.graphic.shapes[0].path[0].to, {
    x: 4.75,
    y: 6.55,
  });
  action("undo");
  assert.equal(iconCatalog.select.graphic, drawing);
  assert.deepEqual(editor.camera, camera);
  const midpoint = cubicPoint(
    drawing.shapes[0].path[0].to,
    drawing.shapes[0].path[1],
    0.5,
  );
  doubleClick(liveScreenPoint(midpoint));
  nearPoint(iconCatalog.select.graphic.shapes[0].path[1].to, midpoint);
  assert.equal(iconCatalog.select.graphic.shapes[0].path.length, 3);
  assert.deepEqual(selected(), ["0:1:to"]);
  action("undo");
  assert.equal(iconCatalog.select.graphic, drawing);
  assert.deepEqual(editor.camera, camera);
  action("redo");
  assert.equal(iconCatalog.select.graphic.shapes[0].path.length, 3);
  assert.deepEqual(editor.camera, camera);
});

test("a pen draft keeps icon-space anchors and handles while the camera changes between presses", (t) => {
  const {
    editor,
    drawing,
    action,
    wheel,
    liveScreenPoint,
    click,
    pointer,
    key,
    rect,
    layout,
  } = setup(t);
  const center = {
    x: layout.body.x + layout.body.width / 2,
    y: layout.body.y + layout.body.height / 2,
  };
  wheel(center, { metaKey: true, deltaY: -Math.log(1.25) / 0.002 });
  action("pen");
  click(liveScreenPoint({ x: 4, y: 16 }));
  wheel(center, { deltaX: -24, deltaY: 16 });
  assert.equal(
    iconCatalog.select.graphic,
    drawing,
    "navigation does not commit an unfinished path",
  );
  const camera = { ...editor.camera };
  pointer("pointerdown", liveScreenPoint({ x: 12, y: 10 }));
  pointer("pointerup", liveScreenPoint({ x: 14, y: 6 }));
  click(liveScreenPoint({ x: 20, y: 16 }));
  key("Enter");
  const path = iconCatalog.select.graphic.shapes[drawing.shapes.length].path;
  nearPoint(path[0].to, { x: 4, y: 16 });
  nearPoint(path[1].to, { x: 12, y: 10 });
  nearPoint(path[1].control2, { x: 10, y: 14 });
  nearPoint(path[2].control1, { x: 14, y: 6 });
  nearPoint(path[2].to, { x: 20, y: 16 });
  assert.deepEqual(editor.camera, camera);
  assert.equal(
    rect("icon-artboard").width,
    layout.artboard.width * camera.zoom,
  );
  action("undo");
  assert.equal(iconCatalog.select.graphic, drawing);
  assert.deepEqual(editor.camera, camera);
});

test("Space panning owns capture, applies the final release and handles cancellation, blur and screen exit", (t) => {
  const {
    editor,
    surface,
    drawing,
    click,
    selected,
    liveScreenPoint,
    pointer,
    key,
    keyup,
    action,
    wheel,
    rect,
    layout,
  } = setup(t);
  click();
  const selection = selected();
  const anchor = liveScreenPoint(drawing.shapes[0].path[0].to);
  assert.equal(key(" ").defaultPrevented, true);
  pointer("pointerdown", anchor);
  assert.equal(surface.captures.size, 1);
  pointer("pointermove", { x: anchor.x + 30, y: anchor.y - 15 });
  assert.deepEqual(editor.camera, { x: 30, y: -15, zoom: 1 });
  pointer(
    "pointermove",
    { x: anchor.x + 90, y: anchor.y + 90 },
    { pointerId: 2 },
  );
  assert.deepEqual(editor.camera, { x: 30, y: -15, zoom: 1 });
  pointer("pointerup", { x: anchor.x + 40, y: anchor.y - 20 });
  keyup(" ");
  assert.deepEqual(editor.camera, { x: 40, y: -20, zoom: 1 });
  assert.equal(surface.captures.size, 0);
  assert.deepEqual(selected(), selection);
  assert.equal(iconCatalog.select.graphic, drawing);
  const saved = { ...editor.camera };
  const center = {
    x: layout.body.x + layout.body.width / 2,
    y: layout.body.y + layout.body.height / 2,
  };
  for (const interrupt of [
    () => key("Escape"),
    () => window.dispatchEvent(new Event("blur")),
  ]) {
    key(" ");
    pointer("pointerdown", center);
    pointer("pointermove", { x: center.x + 50, y: center.y + 25 });
    interrupt();
    assert.deepEqual(editor.camera, saved);
    assert.equal(surface.captures.size, 0);
    assert.deepEqual(selected(), selection);
    keyup(" ");
  }
  const point = liveScreenPoint(drawing.shapes[0].path[0].to);
  pointer("pointerdown", point);
  pointer(
    "pointerup",
    { x: point.x + rect("icon-artboard").width / 24, y: point.y },
    { altKey: true },
  );
  nearPoint(iconCatalog.select.graphic.shapes[0].path[0].to, {
    x: 4.25,
    y: 6.8,
  });
  assert.deepEqual(
    editor.camera,
    saved,
    "blur clears Space before the next ordinary point edit",
  );
  action("undo");
  key(" ");
  pointer("pointerdown", center);
  pointer("pointermove", { x: center.x + 10, y: center.y - 15 });
  const displayed = { ...editor.camera };
  editor.setActive(false);
  assert.equal(surface.captures.size, 0);
  assert.deepEqual(
    editor.camera,
    displayed,
    "leaving the screen commits the last displayed pan",
  );
  wheel(center, { ctrlKey: true, deltaY: -500 });
  const zoomIn = appearanceControl(surface, "icon-editor-zoom-in");
  assert.equal(zoomIn.disabled, true);
  zoomIn.dispatchEvent(new Event("click"));
  assert.deepEqual(editor.camera, displayed);
  editor.setActive(true);
  assert.deepEqual(editor.camera, displayed);
  assert.equal(iconCatalog.select.graphic, drawing);
});

test("HUD wheel input and active point, pen, appearance and toolbar captures cannot move the icon camera", (t) => {
  const {
    editor,
    surface,
    drawing,
    click,
    liveScreenPoint,
    pointer,
    key,
    action,
    wheel,
    rect,
    toolbarPoint,
    layout,
  } = setup(t);
  click();
  const center = {
    x: layout.body.x + layout.body.width / 2,
    y: layout.body.y + layout.body.height / 2,
  };
  const initial = { ...editor.camera };
  const panels = [
    "icon-preview-panel",
    "icon-path-appearance",
    "icon-editor-toolbar",
    "icon-editor-toolbar-secondary",
    "icon-zoom-toolbar",
  ].map((id) => [id, rect(id)]);
  panels.push(["navigation", layout.navigation]);
  for (const [id, panel] of panels) {
    for (const modifier of [{}, { ctrlKey: true }, { metaKey: true }]) {
      assert.equal(
        wheel(
          { x: panel.x + panel.width / 2, y: panel.y + panel.height / 2 },
          { deltaX: 12, deltaY: -100, ...modifier },
        ).defaultPrevented,
        true,
      );
      assert.deepEqual(editor.camera, initial, id);
    }
  }
  wheel({ x: -10, y: center.y }, { deltaY: -100, ctrlKey: true });
  assert.deepEqual(
    editor.camera,
    initial,
    "wheel input outside the edit viewport has no camera effect",
  );
  const expectBlocked = () => {
    const camera = { ...editor.camera };
    wheel(center, { deltaX: 30, deltaY: 50 });
    wheel(center, { ctrlKey: true, deltaY: -100 });
    appearanceControl(surface, "icon-editor-zoom-in").dispatchEvent(
      new Event("click"),
    );
    assert.deepEqual(editor.camera, camera);
  };
  const anchor = liveScreenPoint(drawing.shapes[0].path[0].to);
  pointer("pointerdown", anchor);
  expectBlocked();
  pointer("pointercancel", anchor);
  action("pen");
  const penPoint = liveScreenPoint({ x: 12, y: 16 });
  pointer("pointerdown", penPoint);
  expectBlocked();
  pointer("pointercancel", penPoint);
  key("Escape");
  action("select");
  click(liveScreenPoint(drawing.shapes[0].path[0].to));
  void editor.overlay;
  const input = appearanceControl(surface, "icon-path-stroke-width");
  assert.equal(input.disabled, false);
  input.focus();
  input.value = "3.5";
  input.dispatchEvent(new Event("input"));
  assert.equal(input.dataset.editing, "true");
  expectBlocked();
  inputKey(input, "Escape");
  const snap = toolbarPoint("snap");
  pointer("pointerdown", snap);
  assert.equal(surface.captures.size, 1);
  expectBlocked();
  pointer("pointerup", snap);
  assert.equal(surface.captures.size, 0);
  assert.equal(iconCatalog.select.graphic, drawing);
});

test("icon zoom limits hide unavailable controls and reset returns to a fitted view without changing path history", (t) => {
  const { editor, surface, drawing, wheel, zoom, rect, layout } = setup(t);
  const center = {
    x: layout.body.x + layout.body.width / 2,
    y: layout.body.y + layout.body.height / 2,
  };
  const resetButton = appearanceControl(surface, "icon-editor-zoom-reset");
  function percent() {
    const layer = uiLayers(editor.overlay).find((layer) =>
      layer.rectangles.some((item) => item.id === "icon-zoom-toolbar"),
    );
    const value = layer.labels[0].text;
    assert.equal(
      resetButton.getAttribute("aria-label"),
      `Reset zoom to 100% (current: ${value})`,
    );
    return value;
  }
  appearanceControl(surface, "icon-editor-zoom-in").focus();
  for (let index = 0; index < 2; index++)
    wheel(center, { ctrlKey: true, deltaY: -1000 });
  assert.equal(editor.camera.zoom, 8);
  assert.equal(percent(), "800%");
  assert.equal(document.activeElement, resetButton);
  assert.equal(appearanceControl(surface, "icon-editor-zoom-in").hidden, true);
  assert.equal(rect("icon-zoom-toolbar-zoom-in"), undefined);
  for (let index = 0; index < 3; index++)
    wheel(center, { metaKey: true, deltaY: 1000 });
  assert.equal(editor.camera.zoom, 0.1);
  assert.equal(percent(), "10%");
  assert.equal(appearanceControl(surface, "icon-editor-zoom-out").hidden, true);
  assert.equal(rect("icon-zoom-toolbar-zoom-out"), undefined);
  zoom("reset");
  assert.equal(editor.camera.zoom, 1);
  assert.equal(percent(), "100%");
  assert.equal(rect("icon-artboard").width, layout.artboard.width);
  assert.equal(iconCatalog.select.graphic, drawing);
  assert.equal(appearanceControl(surface, "icon-editor-undo").hidden, true);
});

test("animated icon zoom keeps artboard, point handles and percent synchronized when retargeted and stops when settled", (t) => {
  let now = 0,
    requests = 0;
  const motion = createMotion(
    () => requests++,
    () => now,
  );
  const {
    editor,
    surface,
    drawing,
    click,
    zoom,
    wheel,
    liveScreenPoint,
    rect,
    layout,
  } = setup(t, motion);
  click();
  const preview = { ...rect("icon-preview-panel") };
  const sample = (time) => {
    motion.sample((now = time));
    editor.updateMotion();
  };
  function synchronized() {
    const percent = `${Math.round(editor.camera.zoom * 100)}%`;
    const zoomLayer = uiLayers(editor.overlay).find((layer) =>
      layer.rectangles.some((item) => item.id === "icon-zoom-toolbar"),
    );
    assert.equal(zoomLayer.labels[0].text, percent);
    assert.equal(
      appearanceControl(surface, "icon-editor-zoom-reset").attributes.get(
        "aria-label",
      ),
      `Reset zoom to 100% (current: ${percent})`,
    );
    assert.equal(
      rect("icon-artboard").width,
      layout.artboard.width * editor.camera.zoom,
    );
    const handle = rect("icon-point-0:0:to");
    nearPoint(
      { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 },
      liveScreenPoint(drawing.shapes[0].path[0].to),
    );
    assert.equal(
      handle.width,
      7,
      "point hit affordances retain their screen size",
    );
    assert.deepEqual(rect("icon-preview-panel"), preview);
  }
  zoom("in");
  assert.equal(
    editor.camera.zoom,
    1,
    "animated zoom starts from the displayed camera",
  );
  sample(60);
  assert.ok(editor.camera.zoom > 1 && editor.camera.zoom < 1.25);
  synchronized();
  const displayed = { ...editor.camera };
  zoom("in");
  assert.deepEqual(
    editor.camera,
    displayed,
    "rapid zoom clicks retarget without a visual jump",
  );
  sample(120);
  assert.ok(editor.camera.zoom > displayed.zoom && editor.camera.zoom < 1.5);
  synchronized();
  sample(240);
  assert.equal(
    editor.camera.zoom,
    1.5,
    "the second click advances the pending zoom level",
  );
  synchronized();
  const settledRequests = requests;
  sample(500);
  sample(1000);
  assert.equal(
    requests,
    settledRequests,
    "settled camera and controls do not request more frames",
  );

  motion.setReducedMotion(true);
  zoom("out");
  assert.equal(editor.camera.zoom, 1.25);
  synchronized();
  zoom("reset");
  assert.equal(editor.camera.zoom, 1);
  synchronized();
  motion.setReducedMotion(false);
  zoom("in");
  sample(1060);
  const interruptedZoom = editor.camera.zoom;
  const center = {
    x: layout.body.x + layout.body.width / 2,
    y: layout.body.y + layout.body.height / 2,
  };
  wheel(center, { deltaX: 12, deltaY: 20 });
  const panned = { ...editor.camera };
  assert.equal(panned.zoom, interruptedZoom);
  sample(1400);
  assert.deepEqual(
    editor.camera,
    panned,
    "direct wheel navigation cancels the pending zoom target",
  );
  synchronized();
  assert.equal(iconCatalog.select.graphic, drawing);
  assert.equal(appearanceControl(surface, "icon-editor-undo").hidden, true);
});

test("a point click does not snap fractional geometry or create undo history", (t) => {
  const { editor, surface, drawing, anchor, pointer } = setup(t);
  pointer("pointerdown");
  pointer("pointerup", { x: anchor.x + 1, y: anchor.y + 1 });
  assert.equal(iconCatalog.select.graphic, drawing);
  void editor.overlay;
  assert.equal(
    descendants(surface).find((child) => child.id === "icon-editor-undo")
      .disabled,
    true,
  );
  assert.equal(surface.captures.size, 0);
});

test("pointerup applies the final point without a preceding move and records one undo step", (t) => {
  const { drawing, anchor, scale, pointer, action } = setup(t);
  pointer("pointerdown");
  pointer("pointerup", {
    x: anchor.x + 2.2 * scale,
    y: anchor.y + 0.4 * scale,
  });
  const edited = iconCatalog.select.graphic;
  assert.deepEqual(edited.shapes[0].path[0].to, { x: 5, y: 7 });
  assert.deepEqual(edited.shapes[0].path[1].control1, { x: 8.75, y: 5.2 });
  action("undo");
  assert.equal(iconCatalog.select.graphic, drawing);
  action("redo");
  assert.equal(iconCatalog.select.graphic, edited);
});

test("cancel restores geometry; leaving mid-drag commits once and keeps the icon history", (t) => {
  const { editor, drawing, anchor, scale, pointer, action } = setup(t);
  const destination = { x: anchor.x + 3 * scale, y: anchor.y };
  pointer("pointerdown");
  pointer("pointermove", destination);
  pointer("pointercancel", destination);
  assert.equal(iconCatalog.select.graphic, drawing);
  pointer("pointerdown");
  pointer("pointermove", destination);
  const edited = iconCatalog.select.graphic;
  editor.setActive(false);
  editor.open("undo");
  editor.open("select");
  editor.setActive(true);
  assert.equal(iconCatalog.select.graphic, edited);
  action("undo");
  assert.equal(iconCatalog.select.graphic, drawing);
  action("redo");
  assert.equal(iconCatalog.select.graphic, edited);
});

test("Alt bypasses unit snapping and reset remains undoable", (t) => {
  const { anchor, scale, pointer, action } = setup(t);
  pointer("pointerdown");
  pointer(
    "pointerup",
    { x: anchor.x + 1.5 * scale, y: anchor.y },
    { altKey: true },
  );
  const edited = iconCatalog.select.graphic;
  nearPoint(edited.shapes[0].path[0].to, { x: 4.75, y: 6.8 });
  action("reset");
  assert.equal(iconCatalog.select.graphic, originalIconGraphic("select"));
  action("undo");
  assert.equal(iconCatalog.select.graphic, edited);
});

test("floating toolbar padding and actions preserve point selection and never start point edits", (t) => {
  const { surface, editor, drawing, anchor, layout, pointer } = setup(t);
  const panel = editor.overlay.layers
    .flatMap((layer) => layer.rectangles)
    .find((rect) => rect.id === "icon-editor-toolbar");
  assert.equal(panel.fill.type, "liquid-glass");
  assert.equal(panel.shadow, "glass");
  pointer("pointerdown", anchor);
  pointer("pointerup", anchor);
  void editor.overlay;
  const selected = () =>
    descendants(surface)
      .filter(
        (child) =>
          child.dataset.pathPoint &&
          child.attributes.get("aria-pressed") === "true",
      )
      .map((child) => child.dataset.pathPoint);
  const originalSelection = selected();
  assert.equal(originalSelection.length, 1);
  const padding = {
    x: layout.toolbar.panel.x + 2,
    y: layout.toolbar.panel.y + 2,
  };
  pointer("pointerdown", padding);
  pointer("pointerup", padding);
  const snap = layout.toolbar.buttons.find(
    (button) => button.action === "snap",
  );
  const target = { x: snap.x + snap.width / 2, y: snap.y + snap.height / 2 };
  pointer("pointerdown", target);
  pointer("pointerup", target);
  void editor.overlay;
  assert.deepEqual(selected(), originalSelection);
  assert.equal(iconCatalog.select.graphic, drawing);
  assert.equal(
    descendants(surface)
      .find((child) => child.id === "icon-editor-snap")
      .attributes.get("aria-pressed"),
    "false",
  );
  assert.equal(surface.captures.size, 0);
  pointer("pointerdown", padding);
  editor.setActive(false);
  assert.equal(
    surface.captures.size,
    0,
    "leaving the screen releases a press on toolbar padding",
  );
  editor.setActive(true);
  pointer("pointerdown", target, { pointerId: 2 });
  pointer("pointerup", target, { pointerId: 2 });
  void editor.overlay;
  assert.equal(
    descendants(surface)
      .find((child) => child.id === "icon-editor-snap")
      .attributes.get("aria-pressed"),
    "true",
  );
  assert.deepEqual(selected(), originalSelection);
});

test("toolbar hover retargets into a press from the displayed color and releases motion on screen exit", (t) => {
  let now = 0,
    requests = 0;
  const motion = createMotion(
    () => requests++,
    () => now,
  );
  const { editor, layout, pointer } = setup(t, motion);
  const bounds = layout.toolbar.buttons.find(
    (button) => button.action === "pen",
  );
  const target = {
    x: bounds.x + bounds.width / 2,
    y: bounds.y + bounds.height / 2,
  };
  const fill = () =>
    editor.overlay.layers
      .flatMap((layer) => layer.rectangles)
      .find((rect) => rect.id === "icon-editor-toolbar-pen").fill.color;
  const light = themeColor("text");
  const surfaceColor = { ...light, a: 0 };
  assert.deepEqual(fill(), surfaceColor);
  pointer("pointermove", target);
  assert.deepEqual(fill(), surfaceColor);
  motion.sample((now = 20));
  const hovered = { ...fill() };
  assert.ok(hovered.a > 0 && hovered.a < light.a * 0.1);
  pointer("pointerdown", target);
  assert.deepEqual(fill(), hovered);
  motion.sample((now = 35));
  assert.ok(fill().a > hovered.a && fill().a < light.a * 0.18);

  editor.setActive(false);
  requests = 0;
  motion.sample((now = 55));
  assert.equal(requests, 0);
  editor.setActive(true);
  assert.deepEqual(fill(), surfaceColor);
});

test("focused toolbar buttons show a held keyboard press and leave activation to the native click", (t) => {
  const { editor, surface, key } = setup(t);
  const light = themeColor("text");
  const idle = { ...light, a: 0 },
    pressed = { ...light, a: light.a * 0.18 };
  const pen = descendants(surface).find(
    (button) => button.id === "icon-editor-pen",
  );
  const fill = () =>
    editor.overlay.layers
      .flatMap((layer) => layer.rectangles)
      .find((rect) => rect.id === "icon-editor-toolbar-pen").fill.color;
  const send = (type, key) => {
    const event = Object.assign(new Event(type, { cancelable: true }), { key });
    pen.dispatchEvent(event);
    assert.equal(event.defaultPrevented, false);
  };
  for (const activation of [" ", "Enter"]) {
    pen.focus();
    send("keydown", activation);
    assert.deepEqual(fill(), pressed);
    assert.equal(pen.attributes.get("aria-pressed"), "false");
    send("keyup", activation);
    assert.deepEqual(fill(), idle);
    send("keydown", activation);
    key("Escape");
    assert.deepEqual(fill(), idle);
    send("keydown", activation);
    pen.blur();
    assert.deepEqual(fill(), idle);
  }
  pen.dispatchEvent(new Event("click"));
  assert.deepEqual(fill(), themeColor("accent"));
  assert.equal(pen.attributes.get("aria-pressed"), "true");
});

test("split toolbars expose only available actions and restore focus when history disappears", (t) => {
  const { editor, surface, drawing, click, key, action } = setup(t);
  const button = (action) =>
    descendants(surface).find((child) => child.id === `icon-editor-${action}`);
  function available(action, expected) {
    const layers = uiLayers(editor.overlay);
    assert.equal(
      button(action).hidden,
      !expected,
      `${action} native visibility`,
    );
    assert.equal(
      button(action).disabled,
      !expected,
      `${action} native availability`,
    );
    assert.equal(
      layers.some((layer) =>
        layer.rectangles.some(
          (rect) => rect.id === `icon-editor-toolbar-${action}`,
        ),
      ),
      expected,
      `${action} painted availability`,
    );
    assert.equal(
      layers.some((layer) =>
        layer.tooltipTargets?.some((target) => target.id === button(action).id),
      ),
      expected,
      `${action} tooltip availability`,
    );
  }
  const groups = descendants(surface).filter(
    (child) => child.attributes.get("role") === "toolbar",
  );
  assert.equal(groups.length, 3);
  assert.deepEqual(
    groups[0].children.map((child) => child.id),
    ["icon-editor-select", "icon-editor-pen", "icon-editor-snap"],
  );
  assert.deepEqual(
    groups
      .find((group) => group.id === "icon-editor-zoom-toolbar")
      .children.map((child) => child.id),
    ["icon-editor-zoom-out", "icon-editor-zoom-reset", "icon-editor-zoom-in"],
  );
  for (const id of ["select", "pen", "snap", "reset"]) available(id, true);
  for (const id of [
    "undo",
    "redo",
    "delete",
    "handles-free",
    "handles-aligned",
    "handles-mirrored",
  ])
    available(id, false);

  click();
  available("delete", true);
  key("ArrowRight");
  available("undo", true);
  button("undo").focus();
  action("undo");
  available("undo", false);
  available("redo", true);
  assert.equal(iconCatalog.select.graphic, drawing);
  assert.ok(groups.some((group) => group.contains(document.activeElement)));
  assert.ok(
    !document.activeElement.hidden && !document.activeElement.disabled,
    "focus stays on an available toolbar action",
  );
  action("redo");
  available("undo", true);
  available("redo", false);
  key("Escape");
  available("delete", false);
  available("reset", true);
});

test("a captured toolbar press releases over Properties without editing either the path or the field", (t) => {
  const { editor, surface, drawing, click, pointer, rect, toolbarPoint } =
    setup(t);
  click();
  const field = rect("icon-path-stroke-width");
  const overProperties = { x: field.x + 8, y: field.y + field.height / 2 };
  pointer("pointerdown", toolbarPoint("pen"), { buttons: 1 });
  assert.equal(surface.captures.size, 1);
  pointer("pointermove", overProperties, { buttons: 1 });
  pointer("pointerup", overProperties, { buttons: 0 });
  assert.equal(surface.captures.size, 0);
  assert.equal(iconCatalog.select.graphic, drawing);
  void editor.overlay;
  const pen = descendants(surface).find(
    (child) => child.id === "icon-editor-pen",
  );
  assert.equal(pen.attributes.get("aria-pressed"), "false");
  click(toolbarPoint("pen"));
  void editor.overlay;
  assert.equal(
    pen.attributes.get("aria-pressed"),
    "true",
    "the next toolbar click works after capture ends",
  );
});

test("Shift-click toggles anchors, a selected anchor retains the group, and handles select independently", (t) => {
  const { surface, drawing, click, selected, screenPoint } = setup(t);
  const end = screenPoint(drawing.shapes[0].path[1].to);
  click();
  click(end, { shiftKey: true });
  assert.deepEqual(selected(), ["0:0:to", "0:1:to"]);
  click();
  assert.deepEqual(
    selected(),
    ["0:0:to", "0:1:to"],
    "clicking a selected anchor preserves the group",
  );
  click(end, { shiftKey: true });
  assert.deepEqual(selected(), ["0:0:to"]);
  click(end);
  assert.deepEqual(
    selected(),
    ["0:1:to"],
    "an unselected anchor replaces the selection",
  );
  click(screenPoint(drawing.shapes[0].path[1].control2), { shiftKey: true });
  assert.deepEqual(
    selected(),
    ["0:1:control2"],
    "a handle stays independently editable",
  );
  assert.equal(iconCatalog.select.graphic, drawing);
  assert.equal(
    descendants(surface).find((child) => child.id === "icon-editor-undo")
      .disabled,
    true,
  );
});

test("marquee selects anchors only, supports reverse drags and adds anchors with Shift", (t) => {
  const { drawing, click, selected, screenPoint, pointer } = setup(t);
  click();
  pointer("pointerdown", screenPoint({ x: 17, y: 13 }), { shiftKey: true });
  pointer("pointerup", screenPoint({ x: 15, y: 11 }), { shiftKey: true });
  assert.deepEqual(
    selected(),
    ["0:0:to", "0:1:to"],
    "Shift-marquee adds to the previous selection",
  );
  pointer("pointerdown", screenPoint({ x: 2, y: 4 }));
  pointer("pointerup", screenPoint({ x: 17, y: 13 }));
  assert.deepEqual(
    selected(),
    ["0:0:to", "0:1:to"],
    "enclosed curve handles are excluded",
  );
  pointer("pointerdown", screenPoint({ x: 4, y: 8 }));
  pointer("pointerup", screenPoint({ x: 2, y: 6 }));
  assert.deepEqual(
    selected(),
    ["0:0:to"],
    "plain marquee replaces the previous selection",
  );
  click(screenPoint({ x: 20, y: 20 }), { shiftKey: true });
  assert.deepEqual(
    selected(),
    ["0:0:to"],
    "Shift-clicking empty space retains the selection",
  );
  click(screenPoint({ x: 20, y: 20 }));
  assert.deepEqual(selected(), []);
  assert.equal(iconCatalog.select.graphic, drawing);
});

test("cancelled marquees restore the previous selection and never add undo history", (t) => {
  const { surface, drawing, click, selected, screenPoint, pointer, key } =
    setup(t);
  click();
  for (const cancel of ["pointercancel", "Escape"]) {
    pointer("pointerdown", screenPoint({ x: 15, y: 11 }));
    pointer("pointermove", screenPoint({ x: 17, y: 13 }));
    assert.deepEqual(selected(), ["0:1:to"]);
    if (cancel === "Escape") key("Escape");
    else pointer(cancel, screenPoint({ x: 17, y: 13 }));
    assert.deepEqual(selected(), ["0:0:to"]);
    assert.equal(surface.captures.size, 0);
  }
  assert.equal(iconCatalog.select.graphic, drawing);
  assert.equal(
    descendants(surface).find((child) => child.id === "icon-editor-undo")
      .disabled,
    true,
  );
});

test("group dragging uses one snapped delta, preserves relative spacing and commits the final pointerup once", (t) => {
  const {
    surface,
    drawing,
    anchor,
    scale,
    click,
    selected,
    screenPoint,
    pointer,
    action,
  } = setup(t);
  click();
  click(screenPoint(drawing.shapes[0].path[1].to), { shiftKey: true });
  pointer("pointerdown", anchor);
  pointer("pointermove", { x: anchor.x + scale, y: anchor.y });
  pointer("pointerup", {
    x: anchor.x + 2.2 * scale,
    y: anchor.y + 0.4 * scale,
  });
  const edited = iconCatalog.select.graphic;
  assert.deepEqual(edited.shapes[0].path[0].to, { x: 5, y: 7 });
  assert.deepEqual(edited.shapes[0].path[1].to, { x: 17.75, y: 12.2 });
  assert.deepEqual(edited.shapes[0].path[1].control1, { x: 8.75, y: 5.2 });
  assert.deepEqual(edited.shapes[0].path[1].control2, { x: 14.75, y: 9.2 });
  assert.deepEqual(selected(), ["0:0:to", "0:1:to"]);
  assert.equal(surface.captures.size, 0);
  action("undo");
  assert.equal(iconCatalog.select.graphic, drawing);
  void selected();
  assert.equal(
    descendants(surface).find((child) => child.id === "icon-editor-undo")
      .disabled,
    true,
  );
  action("redo");
  assert.equal(iconCatalog.select.graphic, edited);
});

test("group dragging bypasses snapping with Alt and cancelling restores every point", (t) => {
  const { drawing, anchor, scale, click, selected, screenPoint, pointer, key } =
    setup(t);
  click();
  click(screenPoint(drawing.shapes[0].path[1].to), { shiftKey: true });
  pointer("pointerdown", anchor);
  pointer(
    "pointermove",
    { x: anchor.x + 1.5 * scale, y: anchor.y },
    { altKey: true },
  );
  nearPoint(iconCatalog.select.graphic.shapes[0].path[0].to, {
    x: 4.75,
    y: 6.8,
  });
  nearPoint(iconCatalog.select.graphic.shapes[0].path[1].to, {
    x: 17.5,
    y: 12,
  });
  key("Escape");
  assert.equal(iconCatalog.select.graphic, drawing);
  assert.deepEqual(selected(), ["0:0:to", "0:1:to"]);
});

test("a coincident handle does not steal a group drag from its selected anchor", (t) => {
  const {
    drawing,
    anchor,
    scale,
    click,
    selected,
    screenPoint,
    pointer,
    action,
  } = setup(t);
  const collapsed = structuredClone(drawing);
  collapsed.shapes[0].path[1].control1 = { ...collapsed.shapes[0].path[0].to };
  updateIconGraphic("select", collapsed);
  const end = screenPoint(collapsed.shapes[0].path[1].to);
  click();
  click(end, { shiftKey: true });
  assert.deepEqual(selected(), ["0:0:to", "0:1:to"]);
  pointer("pointerdown", anchor);
  pointer(
    "pointerup",
    { x: anchor.x + 1.5 * scale, y: anchor.y },
    { altKey: true },
  );
  const path = iconCatalog.select.graphic.shapes[0].path;
  nearPoint(path[0].to, { x: 4.75, y: 6.8 });
  assert.deepEqual(path[1].control1, path[0].to);
  nearPoint(path[1].to, { x: 17.5, y: 12 });
  assert.deepEqual(selected(), ["0:0:to", "0:1:to"]);

  action("undo");
  click(end, { shiftKey: true });
  assert.deepEqual(selected(), ["0:0:to"]);
  click();
  assert.deepEqual(
    selected(),
    ["0:1:control1"],
    "the coincident handle remains editable with a single anchor selected",
  );
});

test("arrow keys nudge all selected anchors and attached controls with normal, coarse and fine steps", (t) => {
  const { drawing, click, screenPoint, key, action } = setup(t);
  click();
  click(screenPoint(drawing.shapes[0].path[1].to), { shiftKey: true });
  const base = drawing.shapes[0].path;
  const cases = [
    ["ArrowRight", {}, { x: 1, y: 0 }],
    ["ArrowUp", { shiftKey: true }, { x: 0, y: -10 }],
    ["ArrowLeft", { altKey: true }, { x: -0.1, y: 0 }],
  ];
  for (const [name, modifiers, delta] of cases) {
    key(name, modifiers);
    const path = iconCatalog.select.graphic.shapes[0].path;
    for (const [index, part] of [
      [0, "to"],
      [1, "to"],
      [1, "control1"],
      [1, "control2"],
    ]) {
      assert.deepEqual(path[index][part], {
        x: base[index][part].x + delta.x,
        y: base[index][part].y + delta.y,
      });
    }
    action("undo");
    assert.equal(iconCatalog.select.graphic, drawing);
  }
  action("snap");
  key("ArrowDown");
  assert.deepEqual(iconCatalog.select.graphic.shapes[0].path[0].to, {
    x: 3.25,
    y: 6.8 + 0.1,
  });
  assert.deepEqual(iconCatalog.select.graphic.shapes[0].path[1].to, {
    x: 16,
    y: 12.1,
  });
});

test("double-click splits a curve without grid snapping and undo restores geometry and selection", (t) => {
  const {
    surface,
    drawing,
    screenPoint,
    click,
    doubleClick,
    selected,
    action,
  } = setup(t);
  const original = drawing.shapes[0].path;
  const midpoint = cubicPoint(original[0].to, original[1], 0.5);
  click(screenPoint(original[1].to));
  doubleClick(screenPoint(midpoint));
  const edited = iconCatalog.select.graphic;
  const path = edited.shapes[0].path;
  assert.equal(path.length, 3);
  assert.equal(path[1].type, "cubic");
  assert.equal(path[2].type, "cubic");
  nearPoint(path[1].to, midpoint);
  assert.notEqual(
    path[1].to.x,
    Math.round(path[1].to.x),
    "insertion preserves the fractional curve position while snapping is enabled",
  );
  assert.deepEqual(selected(), ["0:1:to"]);
  for (const u of [0, 0.1, 0.3, 0.5, 0.7, 0.9, 1]) {
    const split =
      u <= 0.5
        ? cubicPoint(path[0].to, path[1], u * 2)
        : cubicPoint(path[1].to, path[2], (u - 0.5) * 2);
    nearPoint(split, cubicPoint(original[0].to, original[1], u));
  }
  assert.equal(surface.captures.size, 0);
  action("undo");
  assert.equal(iconCatalog.select.graphic, drawing);
  assert.deepEqual(
    selected(),
    [],
    "the removed inserted anchor must not become the old endpoint at the same command index",
  );
  assert.equal(
    descendants(surface).find((child) => child.id === "icon-editor-undo")
      .disabled,
    true,
    "insertion is one undo step",
  );
  action("redo");
  assert.equal(iconCatalog.select.graphic, edited);
  assert.deepEqual(selected(), ["0:1:to"]);
  doubleClick(screenPoint(path[1].to));
  assert.equal(
    iconCatalog.select.graphic,
    edited,
    "double-clicking the new anchor does not insert another point",
  );
});

test("insertion projects to a line within a fixed screen radius and ignores farther clicks", (t) => {
  const { drawing, doubleClick, screenPoint, selected, action } = setup(t);
  const lineGraphic = {
    ...drawing,
    shapes: [
      {
        ...drawing.shapes[0],
        path: [
          { type: "move", to: { x: 2, y: 10 } },
          { type: "line", to: { x: 22, y: 10 } },
        ],
      },
    ],
  };
  updateIconGraphic("select", lineGraphic);
  const midpoint = screenPoint({ x: 12, y: 10 });
  doubleClick({ x: midpoint.x, y: midpoint.y + 8 });
  assert.equal(iconCatalog.select.graphic, lineGraphic);
  doubleClick({ x: midpoint.x, y: midpoint.y + 6 });
  const edited = iconCatalog.select.graphic;
  assert.equal(edited.shapes[0].path.length, 3);
  nearPoint(edited.shapes[0].path[1].to, { x: 12, y: 10 });
  assert.deepEqual(selected(), ["0:1:to"]);
  action("undo");
  assert.equal(iconCatalog.select.graphic, lineGraphic);
});

test("double-clicks on anchors, handles, empty space, chrome or inactive screens do not insert", (t) => {
  const {
    editor,
    surface,
    drawing,
    layout,
    screenPoint,
    click,
    doubleClick,
    pointer,
  } = setup(t);
  doubleClick();
  assert.equal(iconCatalog.select.graphic, drawing);
  click();
  doubleClick(screenPoint(drawing.shapes[0].path[1].control1));
  assert.equal(iconCatalog.select.graphic, drawing);
  doubleClick(screenPoint({ x: 21, y: 21 }));
  assert.equal(iconCatalog.select.graphic, drawing);
  pointer("dblclick", {
    x: layout.previewTile.bounds.x + 12,
    y: layout.previewTile.bounds.y + 12,
  });
  pointer("dblclick", {
    x: layout.toolbar.panel.x + 2,
    y: layout.toolbar.panel.y + 2,
  });
  assert.equal(iconCatalog.select.graphic, drawing);
  void editor.overlay;
  assert.equal(
    descendants(surface).find((child) => child.id === "icon-editor-undo")
      .disabled,
    true,
  );
  editor.setActive(false);
  doubleClick(
    screenPoint(
      cubicPoint(drawing.shapes[0].path[0].to, drawing.shapes[0].path[1], 0.5),
    ),
  );
  assert.equal(iconCatalog.select.graphic, drawing);
  assert.equal(surface.captures.size, 0);
});

test("a visible handle on the curve takes priority over inserting a new anchor", (t) => {
  const { drawing, screenPoint, click, doubleClick, selected } = setup(t);
  const straightCubic = {
    ...drawing,
    shapes: [
      {
        ...drawing.shapes[0],
        path: [
          { type: "move", to: { x: 2, y: 10 } },
          {
            type: "cubic",
            control1: { x: 8, y: 10 },
            control2: { x: 16, y: 10 },
            to: { x: 22, y: 10 },
          },
        ],
      },
    ],
  };
  updateIconGraphic("select", straightCubic);
  click(screenPoint({ x: 2, y: 10 }));
  doubleClick(screenPoint({ x: 8, y: 10 }));
  assert.equal(iconCatalog.select.graphic, straightCubic);
  assert.deepEqual(selected(), ["0:1:control1"]);
});

test("Delete reconnects selected anchors in one undo step and restores their selection on undo", (t) => {
  const {
    editor,
    surface,
    drawing,
    screenPoint,
    click,
    selected,
    key,
    action,
  } = setup(t);
  const path = [
    { type: "move", to: { x: 2, y: 8 } },
    { type: "line", to: { x: 7, y: 8 } },
    { type: "line", to: { x: 12, y: 12 } },
    { type: "line", to: { x: 20, y: 12 } },
    { type: "move", to: { x: 2, y: 20 } },
    { type: "line", to: { x: 8, y: 20 } },
  ];
  const original = { ...drawing, shapes: [{ ...drawing.shapes[0], path }] };
  updateIconGraphic("select", original);
  click(screenPoint(path[1].to));
  click(screenPoint(path[2].to), { shiftKey: true });
  assert.deepEqual(selected(), ["0:1:to", "0:2:to"]);
  assert.equal(key("Delete").defaultPrevented, true);
  const edited = iconCatalog.select.graphic;
  assert.deepEqual(edited.shapes[0].path, [path[0], path[3], path[4], path[5]]);
  assert.deepEqual(selected(), []);
  action("undo");
  assert.equal(iconCatalog.select.graphic, original);
  assert.deepEqual(selected(), ["0:1:to", "0:2:to"]);
  void editor.overlay;
  assert.equal(
    descendants(surface).find((child) => child.id === "icon-editor-undo")
      .disabled,
    true,
  );
  action("redo");
  assert.equal(iconCatalog.select.graphic, edited);
  assert.deepEqual(selected(), []);
});

test("the delete toolbar button appears for selected anchors and its canvas hit area deletes the selection", (t) => {
  const {
    editor,
    surface,
    drawing,
    screenPoint,
    click,
    selected,
    action,
    toolbarPoint,
    rect,
  } = setup(t);
  const button = () =>
    descendants(surface).find((child) => child.id === "icon-editor-delete");
  assert.equal(button().hidden, true);
  assert.equal(button().disabled, true);
  assert.equal(rect("icon-editor-toolbar-delete"), undefined);
  click(screenPoint(drawing.shapes[0].path[1].to));
  void editor.overlay;
  assert.equal(button().hidden, false);
  assert.equal(button().disabled, false);
  assert.equal(button().attributes.get("aria-label"), "Delete anchors");
  click(toolbarPoint("delete"));
  assert.deepEqual(iconCatalog.select.graphic.shapes[0].path, [
    drawing.shapes[0].path[0],
  ]);
  assert.deepEqual(selected(), []);
  assert.equal(button().disabled, true);
  assert.equal(button().hidden, true);
  assert.equal(surface.captures.size, 0);
  action("undo");
  assert.equal(iconCatalog.select.graphic, drawing);
  assert.deepEqual(selected(), ["0:1:to"]);
});

test("deleting all anchors leaves an editable empty icon and reset remains undoable", (t) => {
  const { drawing, screenPoint, click, selected, key, action } = setup(t);
  click();
  click(screenPoint(drawing.shapes[0].path[1].to), { shiftKey: true });
  key("Backspace");
  const empty = iconCatalog.select.graphic;
  assert.deepEqual(empty.shapes[0].path, []);
  assert.deepEqual(selected(), []);
  action("reset");
  assert.equal(iconCatalog.select.graphic, originalIconGraphic("select"));
  action("undo");
  assert.equal(iconCatalog.select.graphic, empty);
  assert.deepEqual(selected(), []);
  action("undo");
  assert.equal(iconCatalog.select.graphic, drawing);
  assert.deepEqual(selected(), ["0:0:to", "0:1:to"]);
  action("redo");
  assert.equal(iconCatalog.select.graphic, empty);
});

test("deletion ignores handles, empty selection, active gestures, editable targets and inactive screens", (t) => {
  const {
    surface,
    editor,
    drawing,
    anchor,
    screenPoint,
    click,
    selected,
    pointer,
    key,
  } = setup(t);
  key("Delete");
  assert.equal(iconCatalog.select.graphic, drawing);
  click();
  click(screenPoint(drawing.shapes[0].path[1].control1));
  assert.deepEqual(selected(), ["0:1:control1"]);
  key("Delete");
  key("Backspace");
  assert.equal(iconCatalog.select.graphic, drawing);
  void editor.overlay;
  assert.equal(
    descendants(surface).find((child) => child.id === "icon-editor-delete")
      .disabled,
    true,
  );

  click(anchor);
  pointer("pointerdown", anchor);
  key("Delete");
  assert.equal(iconCatalog.select.graphic, drawing);
  assert.equal(
    surface.captures.size,
    1,
    "keyboard deletion must not end an active gesture",
  );
  pointer("pointerup", anchor);
  const editable = new ElementStub("div");
  editable.setAttribute("contenteditable", "true");
  const dock = new ElementStub("nav");
  dock.id = "screen-navigation";
  const toolbarButton = descendants(surface).find(
    (child) => child.id === "icon-editor-reset",
  );
  for (const target of [
    new ElementStub("input"),
    new ElementStub("textarea"),
    editable,
    dock,
    toolbarButton,
  ]) {
    assert.equal(key("Backspace", {}, target).defaultPrevented, false);
    assert.equal(iconCatalog.select.graphic, drawing);
  }
  editor.setActive(false);
  key("Delete");
  assert.equal(iconCatalog.select.graphic, drawing);
  editor.setActive(true);
  void editor.overlay;
  assert.equal(
    descendants(surface).find((child) => child.id === "icon-editor-undo")
      .disabled,
    true,
  );
});

test("Backspace on a focused semantic point deletes the anchor and promotes the surviving endpoint", (t) => {
  const { surface, drawing, click, selected, key, action } = setup(t);
  click();
  void selected();
  const pointButton = descendants(surface).find(
    (child) => child.dataset.pathPoint === "0:0:to",
  );
  pointButton.focus();
  assert.equal(key("Backspace", {}, pointButton).defaultPrevented, true);
  assert.deepEqual(iconCatalog.select.graphic.shapes[0].path, [
    { type: "move", to: drawing.shapes[0].path[1].to },
  ]);
  assert.deepEqual(selected(), []);
  action("undo");
  assert.equal(iconCatalog.select.graphic, drawing);
  assert.deepEqual(selected(), ["0:0:to"]);
});

function pairedHandlesGraphic(drawing) {
  return {
    ...drawing,
    shapes: [
      {
        ...drawing.shapes[0],
        path: [
          { type: "move", to: { x: 3, y: 12 } },
          {
            type: "cubic",
            control1: { x: 5, y: 12 },
            control2: { x: 8, y: 12 },
            to: { x: 12, y: 12 },
          },
          {
            type: "cubic",
            control1: { x: 16, y: 12 },
            control2: { x: 18, y: 12 },
            to: { x: 21, y: 12 },
          },
        ],
      },
    ],
  };
}

test("handle modes are contextual and mode-only changes survive selection changes and undo", (t) => {
  const { editor, surface, drawing, screenPoint, click, action, key } =
    setup(t);
  const button = (mode) =>
    descendants(surface).find(
      (child) => child.id === `icon-editor-handles-${mode}`,
    );
  assert.equal(button("free").hidden, true);
  const original = pairedHandlesGraphic(drawing);
  updateIconGraphic("select", original);
  click(screenPoint({ x: 12, y: 12 }));
  void editor.overlay;
  assert.equal(button("free").hidden, false);
  assert.equal(button("free").attributes.get("aria-pressed"), "true");
  action("handles-mirrored");
  const mirrored = iconCatalog.select.graphic;
  assert.equal(mirrored.shapes[0].path[1].handleMode, "mirrored");
  assert.deepEqual(
    mirrored.shapes[0].path[1].control2,
    original.shapes[0].path[1].control2,
  );
  assert.deepEqual(
    mirrored.shapes[0].path[2].control1,
    original.shapes[0].path[2].control1,
  );
  action("undo");
  assert.equal(
    iconCatalog.select.graphic,
    original,
    "metadata-only mode changes create undo history",
  );
  action("redo");
  assert.equal(iconCatalog.select.graphic, mirrored);
  key("Escape");
  void editor.overlay;
  assert.equal(button("mirrored").hidden, true);
  click(screenPoint({ x: 12, y: 12 }));
  void editor.overlay;
  assert.equal(button("mirrored").attributes.get("aria-pressed"), "true");
  action("handles-mirrored");
  action("undo");
  assert.equal(
    iconCatalog.select.graphic,
    original,
    "reapplying the same mode does not create an undo step",
  );
});

test("mirrored handle dragging and nudging keep the opposite handle paired and cancel cleanly", (t) => {
  const { drawing, screenPoint, click, pointer, key, action } = setup(t);
  updateIconGraphic("select", pairedHandlesGraphic(drawing));
  click(screenPoint({ x: 12, y: 12 }));
  action("handles-mirrored");
  const before = iconCatalog.select.graphic;
  pointer("pointerdown", screenPoint({ x: 8, y: 12 }));
  pointer("pointermove", screenPoint({ x: 7, y: 9 }));
  key("Escape");
  assert.equal(iconCatalog.select.graphic, before);
  pointer("pointerdown", screenPoint({ x: 8, y: 12 }));
  pointer("pointerup", screenPoint({ x: 7, y: 9 }));
  const edited = iconCatalog.select.graphic;
  assert.deepEqual(edited.shapes[0].path[1].control2, { x: 7, y: 9 });
  assert.deepEqual(edited.shapes[0].path[2].control1, { x: 17, y: 15 });
  key("ArrowRight");
  assert.deepEqual(iconCatalog.select.graphic.shapes[0].path[1].control2, {
    x: 8,
    y: 9,
  });
  assert.deepEqual(iconCatalog.select.graphic.shapes[0].path[2].control1, {
    x: 16,
    y: 15,
  });
  action("undo");
  assert.equal(iconCatalog.select.graphic, edited);
  action("undo");
  assert.equal(iconCatalog.select.graphic, before);
});

test("aligned mode preserves opposite handle length and free mode releases the pair", (t) => {
  const { editor, drawing, screenPoint, click, pointer, toolbarPoint } =
    setup(t);
  updateIconGraphic("select", pairedHandlesGraphic(drawing));
  click(screenPoint({ x: 12, y: 12 }));
  void editor.overlay;
  const toolbarClick = (action) => click(toolbarPoint(action));
  toolbarClick("handles-aligned");
  pointer("pointerdown", screenPoint({ x: 8, y: 12 }));
  pointer("pointerup", screenPoint({ x: 12, y: 6 }));
  let path = iconCatalog.select.graphic.shapes[0].path;
  assert.equal(path[1].handleMode, "aligned");
  nearPoint(path[2].control1, { x: 12, y: 16 });
  toolbarClick("handles-free");
  pointer("pointerdown", screenPoint({ x: 12, y: 6 }));
  pointer("pointerup", screenPoint({ x: 9, y: 9 }));
  path = iconCatalog.select.graphic.shapes[0].path;
  assert.equal(path[1].handleMode, "free");
  nearPoint(path[1].control2, { x: 9, y: 9 });
  nearPoint(path[2].control1, { x: 12, y: 16 });
});

test("the pen appends one open stroked path only when finished and records one undo step", (t) => {
  const {
    editor,
    surface,
    drawing,
    screenPoint,
    click,
    key,
    action,
    selected,
  } = setup(t);
  action("pen");
  click(screenPoint({ x: 3, y: 17 }));
  click(screenPoint({ x: 9, y: 19 }));
  click(screenPoint({ x: 17, y: 17 }));
  assert.equal(
    iconCatalog.select.graphic,
    drawing,
    "an unfinished path is only a preview",
  );
  key("Enter");
  const edited = iconCatalog.select.graphic;
  assert.equal(edited.shapes.length, drawing.shapes.length + 1);
  assert.equal(edited.shapes[0], drawing.shapes[0]);
  const shape = edited.shapes[1];
  assert.deepEqual(
    shape.path.map((command) => command.type),
    ["move", "line", "line"],
  );
  assert.deepEqual(
    shape.path.map((command) => command.to),
    [
      { x: 3, y: 17 },
      { x: 9, y: 19 },
      { x: 17, y: 17 },
    ],
  );
  assert.equal(shape.fill, undefined);
  assert.deepEqual(shape.stroke, { width: 2, cap: "round", join: "round" });
  assert.deepEqual(selected(), ["1:0:to", "1:1:to", "1:2:to"]);
  assert.equal(
    descendants(surface)
      .find((child) => child.id === "icon-editor-select")
      .attributes.get("aria-pressed"),
    "true",
  );
  assert.equal(surface.captures.size, 0);
  action("undo");
  assert.equal(iconCatalog.select.graphic, drawing);
  void editor.overlay;
  assert.equal(
    descendants(surface).find((child) => child.id === "icon-editor-undo")
      .disabled,
    true,
  );
  action("redo");
  assert.equal(iconCatalog.select.graphic, edited);
  assert.deepEqual(selected(), ["1:0:to", "1:1:to", "1:2:to"]);
});

test("pen dragging creates mirrored curve handles and pointerup supplies the final handle position", (t) => {
  const { drawing, screenPoint, click, pointer, key, action } = setup(t);
  action("pen");
  click(screenPoint({ x: 4, y: 16 }));
  pointer("pointerdown", screenPoint({ x: 12, y: 10 }));
  pointer("pointerup", screenPoint({ x: 14, y: 6 }));
  click(screenPoint({ x: 20, y: 16 }));
  key("Enter");
  const path = iconCatalog.select.graphic.shapes[drawing.shapes.length].path;
  assert.equal(path[1].type, "cubic");
  nearPoint(path[1].control1, { x: 4, y: 16 });
  nearPoint(path[1].control2, { x: 10, y: 14 });
  nearPoint(path[1].to, { x: 12, y: 10 });
  assert.equal(path[1].handleMode, "mirrored");
  assert.equal(path[2].type, "cubic");
  nearPoint(path[2].control1, { x: 14, y: 6 });
  nearPoint(path[2].control2, { x: 20, y: 16 });
});

test("clicking the pen start closes a contour without adding an extra corner", (t) => {
  const { drawing, screenPoint, click, action, selected } = setup(t);
  action("pen");
  const start = screenPoint({ x: 4, y: 16 });
  click(start);
  click(screenPoint({ x: 12, y: 19 }));
  click(screenPoint({ x: 20, y: 16 }));
  click({ x: start.x + 4, y: start.y + 2 });
  const edited = iconCatalog.select.graphic;
  assert.equal(edited.shapes.length, drawing.shapes.length + 1);
  assert.deepEqual(
    edited.shapes[1].path.map((command) => command.type),
    ["move", "line", "line", "close"],
  );
  assert.deepEqual(selected(), ["1:0:to", "1:1:to", "1:2:to"]);
  action("undo");
  assert.equal(iconCatalog.select.graphic, drawing);
});

test("pen Escape discards the whole draft, pointer cancellation discards only the active anchor", (t) => {
  const { editor, surface, drawing, screenPoint, click, pointer, key, action } =
    setup(t);
  action("pen");
  click(screenPoint({ x: 4, y: 16 }));
  click(screenPoint({ x: 12, y: 19 }));
  key("Escape");
  assert.equal(iconCatalog.select.graphic, drawing);
  void editor.overlay;
  assert.equal(
    descendants(surface).find((child) => child.id === "icon-editor-undo")
      .disabled,
    true,
  );

  action("pen");
  click(screenPoint({ x: 4, y: 16 }));
  pointer("pointerdown", screenPoint({ x: 12, y: 19 }));
  pointer("pointermove", screenPoint({ x: 16, y: 18 }));
  pointer("pointercancel", screenPoint({ x: 16, y: 18 }));
  assert.equal(surface.captures.size, 0);
  click(screenPoint({ x: 20, y: 16 }));
  key("Enter");
  assert.deepEqual(
    iconCatalog.select.graphic.shapes[1].path.map((command) => command.to),
    [
      { x: 4, y: 16 },
      { x: 20, y: 16 },
    ],
  );
});

test("pen snapping and Alt bypass use icon coordinates while single points do not commit", (t) => {
  const { editor, surface, drawing, screenPoint, click, key, action } =
    setup(t);
  action("pen");
  click(screenPoint({ x: 4.3, y: 16.2 }));
  key("Enter");
  assert.equal(iconCatalog.select.graphic, drawing);
  void editor.overlay;
  assert.equal(
    descendants(surface).find((child) => child.id === "icon-editor-undo")
      .disabled,
    true,
  );

  action("pen");
  click(screenPoint({ x: 4.3, y: 16.2 }));
  click(screenPoint({ x: 16.25, y: 18.75 }), { altKey: true });
  key("Enter");
  const path = iconCatalog.select.graphic.shapes[1].path;
  nearPoint(path[0].to, { x: 4, y: 16 });
  nearPoint(path[1].to, { x: 16.25, y: 18.75 });
});

test("Select finishes an open pen path while switching screens cancels an unfinished draft", (t) => {
  const { editor, drawing, screenPoint, click, key, action } = setup(t);
  action("pen");
  click(screenPoint({ x: 4, y: 16 }));
  click(screenPoint({ x: 20, y: 16 }));
  action("select");
  const edited = iconCatalog.select.graphic;
  assert.equal(edited.shapes.length, drawing.shapes.length + 1);
  action("undo");
  assert.equal(iconCatalog.select.graphic, drawing);

  key("p");
  click(screenPoint({ x: 4, y: 16 }));
  click(screenPoint({ x: 20, y: 16 }));
  editor.setActive(false);
  editor.setActive(true);
  key("Enter");
  assert.equal(iconCatalog.select.graphic, drawing);
  action("pen");
  click(screenPoint({ x: 4, y: 16 }));
  click(screenPoint({ x: 20, y: 16 }));
  editor.open("undo");
  editor.open("select");
  key("Enter");
  assert.equal(iconCatalog.select.graphic, drawing);
});

test("icon toolbars announce each orientation and anchor tooltips to the corresponding panel after resizing", (t) => {
  const { surface, editor, rect } = setup(t);
  const [modes, actions] = ["select", "reset"].map(
    (action) => appearanceControl(surface, `icon-editor-${action}`).parent,
  );
  for (const [width, actionOrientation] of [
    [559, "vertical"],
    [560, "horizontal"],
    [390, "vertical"],
  ]) {
    surface.clientWidth = width;
    const targets = uiLayers(editor.overlay).flatMap(
      (layer) => layer.tooltipTargets ?? [],
    );
    assert.equal(modes.attributes.get("aria-orientation"), "horizontal");
    assert.equal(actions.attributes.get("aria-orientation"), actionOrientation);
    const select = targets.find((target) => target.id === "icon-editor-select");
    assert.equal(select.side ?? "top", "top");
    assert.equal(select.anchor.y, rect("icon-editor-toolbar").y);
    const reset = targets.find((target) => target.id === "icon-editor-reset");
    const actionPanel = rect("icon-editor-toolbar-secondary");
    if (actionOrientation === "vertical") {
      assert.equal(reset.side, "left");
      assert.equal(reset.anchor.x, actionPanel.x);
      assert.equal(reset.anchor.width, actionPanel.width);
    } else {
      assert.equal(reset.side ?? "top", "top");
      assert.equal(reset.anchor.y, actionPanel.y);
    }
  }
});

function appearanceControl(surface, id) {
  return [...descendants(surface), ...descendants(document.body)].find(
    (child) => child.id === id,
  );
}

function changeCheckbox(input, checked) {
  input.checked = checked;
  input.indeterminate = false;
  input.dispatchEvent(new Event("change"));
}

function inputKey(input, key) {
  input.dispatchEvent(
    Object.assign(new Event("keydown", { cancelable: true }), {
      key,
      isComposing: false,
      keyCode: 0,
    }),
  );
}

test("compact icon triggers stay in place while their separate popovers take and release canvas input", (t) => {
  let now = 0;
  const motion = createMotion(
    () => {},
    () => now,
  );
  const { editor, surface, click, rect, wheel } = setup(t, motion, 390);
  click();
  const board = rect("icon-artboard");
  const preview = appearanceControl(surface, "icon-preview-trigger");
  const properties = appearanceControl(surface, "icon-path-properties-trigger");
  for (const [trigger, id] of [
    [preview, "icon-preview-panel"],
    [properties, "icon-path-appearance"],
  ]) {
    const panel = rect(id);
    assert.equal(panel.width, panel.height);
    assert.equal(panel.x + panel.width, 382);
    assert.equal(trigger.attributes.get("aria-expanded"), "false");
    const header = rect(`${trigger.id}-header`);
    assert.equal(parseFloat(trigger.style.left), header.x);
    assert.equal(parseFloat(trigger.style.width), header.width);
  }
  const rails = () =>
    [rect("icon-preview-panel"), rect("icon-path-appearance")].map(
      ({ x, y, width, height }) => ({ x, y, width, height }),
    );
  const closed = rails();
  preview.dispatchEvent(new Event("click"));
  motion.sample((now = 160));
  const open = rect("icon-preview-trigger-popover");
  assert.deepEqual(rails(), closed);
  assert.equal(open.width, 276);
  assert.equal(open.x + open.width + 8, closed[0].x);
  const tile = uiLayers(editor.overlay).find((layer) =>
    layer.labels.some((label) => label.text === "select"),
  );
  assert.equal(tile.clip.x, open.x + 2);
  assert.equal(tile.clip.width, open.width - 4);
  assert.equal(properties.attributes.get("aria-expanded"), "false");
  assert.equal(appearanceControl(surface, "icon-path-fill").disabled, true);
  const insidePreview = { x: open.x + 8, y: open.y + 8 };
  wheel(insidePreview, { deltaX: 12 });
  assert.equal(surface.dataset.cameraX, "0");
  properties.dispatchEvent(new Event("click"));
  motion.sample((now = 320));
  assert.equal(preview.attributes.get("aria-expanded"), "false");
  assert.equal(rect("icon-preview-trigger-popover"), undefined);
  const appearance = rect("icon-path-properties-trigger-popover");
  assert.equal(appearance.x + appearance.width + 8, closed[1].x);
  const fill = rect("icon-path-fill-box");
  const enabled = appearanceControl(surface, "icon-path-fill").checked;
  click({ x: fill.x + fill.width / 2, y: fill.y + fill.height / 2 });
  assert.equal(
    document.activeElement,
    appearanceControl(surface, "icon-path-fill"),
  );
  assert.notEqual(
    appearanceControl(surface, "icon-path-fill").checked,
    enabled,
  );
  assert.deepEqual(rails(), closed);
  assert.deepEqual(rect("icon-artboard"), board);
  properties.dispatchEvent(new Event("click"));
  motion.sample((now = 480));
  wheel(insidePreview, { deltaX: 12 });
  assert.equal(surface.dataset.cameraX, "-12");
});

test("phone icon controls leave room for the expanded inspectors as handle modes and history appear", (t) => {
  const { surface, drawing, screenPoint, click, rect, toolbarPoint } = setup(
    t,
    undefined,
    390,
  );
  updateIconGraphic("select", pairedHandlesGraphic(drawing));
  const initial = rect("icon-editor-toolbar-secondary");
  const board = rect("icon-artboard");
  click(screenPoint({ x: 12, y: 12 }));
  for (const id of ["icon-preview-trigger", "icon-path-properties-trigger"]) {
    appearanceControl(surface, id).dispatchEvent(new Event("click"));
  }
  function checkClearance() {
    const column = rect("icon-editor-toolbar-secondary");
    assert.ok(column.y < initial.y);
    assert.equal(column.y + column.height, initial.y + initial.height);
    for (const id of ["icon-preview-panel", "icon-path-appearance"]) {
      const panel = rect(id);
      assert.equal(panel.width, panel.height);
      assert.ok(panel.y + panel.height + 8 <= column.y);
    }
    assert.deepEqual(rect("icon-artboard"), board);
  }
  checkClearance();
  const aligned = rect("icon-editor-toolbar-handles-aligned"),
    mirrored = rect("icon-editor-toolbar-handles-mirrored");
  assert.equal(aligned.x, mirrored.x);
  assert.ok(aligned.y + aligned.height < mirrored.y);
  click(toolbarPoint("handles-aligned"));
  assert.equal(
    iconCatalog.select.graphic.shapes[0].path[1].handleMode,
    "aligned",
  );
  checkClearance();
  click(toolbarPoint("undo"));
  assert.ok(rect("icon-editor-toolbar-redo"));
  checkClearance();
});

test("a short phone Properties popover scrolls to the stroke width without moving the trigger or camera", (t) => {
  const { surface, click, pointer, rect, wheel } = setup(t, undefined, 390);
  click();
  surface.clientHeight = 220;
  const trigger = appearanceControl(surface, "icon-path-properties-trigger");
  void rect("icon-path-appearance");
  trigger.dispatchEvent(new Event("click"));
  const rail = rect("icon-path-appearance");
  const popup = rect("icon-path-properties-trigger-popover");
  const thumb = rect("icon-path-scrollbar");
  assert.ok(thumb && thumb.y > popup.y);
  const input = appearanceControl(surface, "icon-path-stroke-width");
  wheel({ x: popup.x + 20, y: thumb.y + 4 }, { deltaY: 500 });
  const field = rect("icon-path-stroke-width");
  assert.ok(
    field.y > popup.y && field.y + field.height <= popup.y + popup.height,
  );
  assert.equal(input.disabled, false);
  assert.equal(surface.dataset.cameraY, "0");
  assert.deepEqual(rect("icon-path-appearance"), rail);
  assert.ok(rect("icon-path-scrollbar").y > thumb.y);
  const scrolled = rect("icon-path-scrollbar");
  const grab = { x: scrolled.x + 2, y: scrolled.y + 4 };
  pointer("pointerdown", grab);
  pointer("pointerup", { x: grab.x, y: thumb.y + 4 });
  assert.deepEqual(rect("icon-path-scrollbar"), thumb);
  input.focus();
  assert.ok(rect("icon-path-scrollbar").y > thumb.y);
  assert.equal(document.activeElement, input);
});

test("Preview and Properties collapse independently with clipped content and a stable artboard", (t) => {
  let now = 0;
  const motion = createMotion(
    () => {},
    () => now,
  );
  const { editor, surface, click, rect } = setup(t, motion);
  click();
  const preview = appearanceControl(surface, "icon-preview-trigger");
  const properties = appearanceControl(surface, "icon-path-properties-trigger");
  const previewContent = appearanceControl(
    surface,
    "icon-preview-trigger-content",
  );
  const propertiesContent = appearanceControl(
    surface,
    "icon-path-properties-trigger-content",
  );
  const board = { ...rect("icon-artboard") };
  const originalPreview = { ...rect("icon-preview-panel") };
  const originalProperties = { ...rect("icon-path-appearance") };
  const toolbarFrame = layoutIconEditor(
    surface.clientWidth,
    surface.clientHeight,
    iconCatalog.select.graphic.viewBox,
  ).toolbarFrame;
  const assertToolbarFrame = () => {
    const modes = rect("icon-editor-toolbar"),
      actions = rect("icon-editor-toolbar-secondary");
    assert.equal(modes.x, toolbarFrame.x);
    assert.ok(
      Math.abs(
        actions.x + actions.width - toolbarFrame.x - toolbarFrame.width,
      ) < 1e-9,
    );
    assert.equal(
      actions.x + actions.width,
      originalPreview.x + originalPreview.width,
    );
    assert.ok(
      actions.y >=
        rect("icon-path-appearance").y +
          rect("icon-path-appearance").height +
          8,
    );
  };
  assertToolbarFrame();
  const previewLayer = () =>
    uiLayers(editor.overlay).find((layer) =>
      layer.labels.some((label) => label.text === "select"),
    );
  const originalContent = previewLayer();
  assert.equal(
    rect("icon-preview-tile"),
    undefined,
    "the preview uses the accordion surface",
  );
  assert.equal(originalPreview.cornerRadius, 10);
  assert.equal(originalPreview.shadow, "panel");

  preview.dispatchEvent(new Event("click"));
  assert.equal(preview.attributes.get("aria-expanded"), "false");
  assert.equal(properties.attributes.get("aria-expanded"), "true");
  assert.equal(previewContent.hidden, true);
  motion.sample((now = 70));
  const halfway = rect("icon-preview-panel");
  assert.ok(halfway.height > 36 && halfway.height < originalPreview.height);
  assert.ok(
    previewLayer().clip.height > 0 &&
      previewLayer().clip.height < originalContent.clip.height,
  );
  assert.deepEqual(
    previewLayer().icons,
    originalContent.icons,
    "the icon remains full size while its clip shrinks",
  );
  assert.ok(rect("icon-path-appearance").y < originalProperties.y);
  assert.deepEqual(rect("icon-artboard"), board);
  assertToolbarFrame();

  motion.sample((now = 160));
  const closedPreview = rect("icon-preview-panel");
  const previewHeader = rect("icon-preview-trigger-header");
  assert.equal(closedPreview.height, previewHeader.height + 4);
  assert.equal(previewLayer(), undefined);
  assert.equal(rect("icon-path-appearance").height, originalProperties.height);
  assert.equal(
    rect("icon-path-appearance").y,
    closedPreview.y + closedPreview.height + 8,
  );

  properties.dispatchEvent(new Event("click"));
  assert.equal(propertiesContent.hidden, true);
  assert.equal(propertiesContent.inert, true);
  motion.sample((now = 230));
  const propertyBody = uiLayers(editor.overlay).find((layer) =>
    layer.rectangles.some((item) => item.id === "icon-path-fill-box"),
  );
  assert.ok(
    propertyBody.clip.height > 0 &&
      propertyBody.clip.height < originalProperties.height - 36,
  );
  assert.equal(
    appearanceControl(surface, "icon-path-stroke-width").disabled,
    true,
  );
  assert.deepEqual(rect("icon-artboard"), board);
  assertToolbarFrame();
  motion.sample((now = 320));
  assert.equal(
    rect("icon-path-appearance").height,
    rect("icon-path-properties-trigger-header").height + 4,
  );
  assert.equal(rect("icon-path-fill-box"), undefined);
  preview.dispatchEvent(new Event("click"));
  motion.sample((now = 480));
  assert.equal(rect("icon-preview-panel").height, originalPreview.height);
  assert.equal(properties.attributes.get("aria-expanded"), "false");
  assert.deepEqual(rect("icon-artboard"), board);
  assertToolbarFrame();
});

test("the floating Preview and navigation block selection, insertion and pen gestures", (t) => {
  const {
    editor,
    surface,
    drawing,
    layout,
    anchor,
    click,
    pointer,
    selected,
    action,
    key,
  } = setup(t);
  for (const bounds of [layout.previewPanel.body, layout.navigation]) {
    click();
    const before = selected();
    const point = {
      x: bounds.x + bounds.width / 2,
      y: bounds.y + bounds.height / 2,
    };
    pointer("pointerdown", point);
    assert.equal(surface.captures.size, 0);
    pointer("pointermove", anchor, { buttons: 1 });
    pointer("pointerup", anchor);
    pointer("dblclick", point);
    assert.deepEqual(selected(), before);
    assert.equal(iconCatalog.select.graphic, drawing);
    action("pen");
    pointer("pointerdown", point);
    assert.equal(
      surface.captures.size,
      0,
      "floating chrome does not start a pen gesture",
    );
    pointer("pointerup", point);
    key("Enter");
    assert.equal(iconCatalog.select.graphic, drawing);
    action("select");
  }
  void editor.overlay;
});

test("collapsing panels commits appearance edits and releases an active field scrub", (t) => {
  const { editor, surface, drawing, click, pointer, action, rect } = setup(t);
  click();
  void editor.overlay;
  const input = appearanceControl(surface, "icon-path-stroke-width");
  input.focus();
  input.value = "4.25";
  input.dispatchEvent(new Event("input"));
  appearanceControl(surface, "icon-preview-trigger").dispatchEvent(
    new Event("click"),
  );
  const typed = iconCatalog.select.graphic;
  assert.equal(typed.shapes[0].stroke.width, 4.25);
  action("undo");
  assert.equal(iconCatalog.select.graphic, drawing);
  action("redo");
  assert.equal(iconCatalog.select.graphic, typed);

  const field = rect("icon-path-stroke-width");
  const start = { x: field.x + 8, y: field.y + field.height / 2 };
  pointer("pointerdown", start, { buttons: 1 });
  pointer("pointermove", { x: start.x + 10, y: start.y }, { buttons: 1 });
  assert.equal(surface.captures.size, 1);
  const scrubbed = iconCatalog.select.graphic;
  assert.equal(scrubbed.shapes[0].stroke.width, 14.25);
  const properties = appearanceControl(surface, "icon-path-properties-trigger");
  properties.focus();
  properties.dispatchEvent(new Event("click"));
  assert.equal(surface.captures.size, 0);
  assert.equal(document.activeElement, properties);
  pointer("pointerup", { x: start.x + 50, y: start.y }, { buttons: 0 });
  assert.equal(
    iconCatalog.select.graphic,
    scrubbed,
    "a later release cannot alter the committed field",
  );
  action("undo");
  assert.equal(iconCatalog.select.graphic, typed);
  properties.dispatchEvent(new Event("click"));
  void editor.overlay;
  assert.equal(input.disabled, false);
  assert.equal(input.hidden, false);
});

test("appearance toggles target the selected anchor path and retain its disabled fill and stroke", (t) => {
  const { editor, surface, drawing, click, key } = setup(t);
  const original = {
    ...drawing,
    shapes: [
      {
        ...drawing.shapes[0],
        fill: "evenodd",
        stroke: { width: 3.5, cap: "butt", join: "miter", miterLimit: 4 },
      },
      {
        path: [
          { type: "move", to: { x: 3, y: 18 } },
          { type: "line", to: { x: 17, y: 18 } },
        ],
        fill: "nonzero",
        stroke: { width: 7, cap: "square", join: "bevel" },
      },
    ],
  };
  updateIconGraphic("select", original);
  click();
  const toggle = (id) => {
    void editor.overlay;
    const input = appearanceControl(surface, id);
    assert.ok(input && !input.disabled && !input.hidden, `${id} is editable`);
    assert.equal(input.type, "checkbox");
    input.focus();
    assert.equal(
      key(" ", {}, input).defaultPrevented,
      false,
      "Space reaches the focused native input",
    );
    changeCheckbox(input, !input.checked);
  };
  toggle("icon-path-fill");
  assert.equal(iconCatalog.select.graphic.shapes[0].fill, undefined);
  assert.equal(iconCatalog.select.graphic.shapes[0].disabledFill, "evenodd");
  assert.equal(iconCatalog.select.graphic.shapes[1], original.shapes[1]);
  toggle("icon-path-fill");
  assert.equal(iconCatalog.select.graphic.shapes[0].fill, "evenodd");
  toggle("icon-path-stroke");
  assert.equal(iconCatalog.select.graphic.shapes[0].stroke, undefined);
  assert.deepEqual(
    iconCatalog.select.graphic.shapes[0].disabledStroke,
    original.shapes[0].stroke,
  );
  toggle("icon-path-stroke");
  assert.deepEqual(
    iconCatalog.select.graphic.shapes[0].stroke,
    original.shapes[0].stroke,
  );
  assert.equal(iconCatalog.select.graphic.shapes[1], original.shapes[1]);
  const stroke = appearanceControl(surface, "icon-path-stroke");
  assert.equal(key("z", { metaKey: true }, stroke).defaultPrevented, true);
  assert.equal(iconCatalog.select.graphic.shapes[0].stroke, undefined);
  assert.equal(stroke.checked, false);
  assert.equal(
    key("z", { metaKey: true, shiftKey: true }, stroke).defaultPrevented,
    true,
  );
  assert.equal(stroke.checked, true);
  assert.deepEqual(
    iconCatalog.select.graphic.shapes[0].stroke,
    original.shapes[0].stroke,
  );
});

test("the path stroke-width input previews decimals, cancels and commits as a single undo step", (t) => {
  const { editor, surface, drawing, click, action } = setup(t);
  click();
  void editor.overlay;
  const input = appearanceControl(surface, "icon-path-stroke-width");
  assert.ok(input && !input.disabled && !input.hidden);
  input.focus();
  input.value = "4.5";
  input.dispatchEvent(new Event("input"));
  assert.equal(iconCatalog.select.graphic.shapes[0].stroke.width, 4.5);
  inputKey(input, "Escape");
  assert.equal(
    iconCatalog.select.graphic,
    drawing,
    "Escape restores the appearance snapshot",
  );
  void editor.overlay;
  assert.equal(
    descendants(surface).find((child) => child.id === "icon-editor-undo")
      .disabled,
    true,
  );

  input.focus();
  input.value = "5.25";
  input.dispatchEvent(new Event("input"));
  input.value = "7.5";
  input.dispatchEvent(new Event("input"));
  inputKey(input, "Enter");
  const edited = iconCatalog.select.graphic;
  assert.equal(edited.shapes[0].stroke.width, 7.5);
  assert.equal(edited.shapes[0].path, drawing.shapes[0].path);
  action("undo");
  assert.equal(iconCatalog.select.graphic, drawing);
  void editor.overlay;
  assert.equal(
    descendants(surface).find((child) => child.id === "icon-editor-undo")
      .disabled,
    true,
  );
  action("redo");
  assert.equal(iconCatalog.select.graphic, edited);
});

test("appearance supports mixed selected paths and stays inactive during a pen draft", (t) => {
  const { editor, surface, drawing, screenPoint, click, action } = setup(t);
  const original = {
    ...drawing,
    shapes: [
      drawing.shapes[0],
      {
        path: [
          { type: "move", to: { x: 3, y: 18 } },
          { type: "line", to: { x: 17, y: 18 } },
        ],
        fill: "evenodd",
        stroke: { width: 6, cap: "square", join: "bevel" },
      },
    ],
  };
  updateIconGraphic("select", original);
  click();
  click(screenPoint({ x: 3, y: 18 }), { shiftKey: true });
  const appearance = editor.overlay.layers.find((layer) =>
    layer.rectangles.some((rect) => rect.id === "icon-path-fill-box"),
  );
  assert.deepEqual(
    appearance.icons.map((icon) => icon.source),
    [iconCatalog.minus, iconCatalog.check],
  );
  const fill = appearanceControl(surface, "icon-path-fill");
  assert.equal(fill.checked, false);
  assert.equal(fill.indeterminate, true);
  const width = appearanceControl(surface, "icon-path-stroke-width");
  assert.equal(width.placeholder, "Mixed");
  changeCheckbox(fill, true);
  assert.equal(iconCatalog.select.graphic.shapes[0].fill, "nonzero");
  assert.equal(iconCatalog.select.graphic.shapes[1].fill, "evenodd");
  void editor.overlay;
  assert.equal(fill.checked, true);
  assert.equal(fill.indeterminate, false);
  width.focus();
  width.value = "3.25";
  width.dispatchEvent(new Event("input"));
  inputKey(width, "Enter");
  const edited = iconCatalog.select.graphic;
  assert.deepEqual(
    edited.shapes.map((shape) => shape.stroke.width),
    [3.25, 3.25],
  );
  assert.equal(edited.shapes[1].stroke.cap, "square");
  assert.equal(edited.shapes[1].stroke.join, "bevel");

  action("pen");
  click(screenPoint({ x: 4, y: 16 }));
  void editor.overlay;
  assert.ok(fill.hidden || fill.disabled);
  changeCheckbox(fill, false);
  assert.equal(
    iconCatalog.select.graphic,
    edited,
    "disabled appearance controls cannot mutate a pen draft or its document",
  );
});

test("finishing an appearance edit immediately enables the first canvas toolbar click", (t) => {
  const { editor, surface, drawing, layout, click, key, action, selected } =
    setup(t);
  click();
  void editor.overlay;
  const input = appearanceControl(surface, "icon-path-stroke-width");
  input.focus();
  input.value = "4.25";
  input.dispatchEvent(new Event("input"));
  void editor.overlay;
  const penButton = descendants(surface).find(
    (child) => child.id === "icon-editor-pen",
  );
  assert.equal(
    penButton.disabled,
    true,
    "the toolbar is busy while the field is editing",
  );
  const pen = layout.toolbar.buttons.find((button) => button.action === "pen");
  click({ x: pen.x + pen.width / 2, y: pen.y + pen.height / 2 });
  void editor.overlay;
  assert.equal(iconCatalog.select.graphic.shapes[0].stroke.width, 4.25);
  assert.equal(
    penButton.attributes.get("aria-pressed"),
    "true",
    "the first click both commits the field and activates Pen",
  );
  assert.equal(surface.captures.size, 0);
  key("Escape");
  action("undo");
  assert.equal(iconCatalog.select.graphic, drawing);
  assert.deepEqual(selected(), ["0:0:to"]);
});

test("stroke-width scrubbing isolates editor shortcuts and commits the final release outside the panel", (t) => {
  const { editor, surface, drawing, click, pointer, key, action, selected } =
    setup(t);
  click();
  const rectangles = (overlay) => [
    ...overlay.rectangles,
    ...(overlay.layers ?? []).flatMap(rectangles),
  ];
  const field = rectangles(editor.overlay).find(
    (rectangle) => rectangle.id === "icon-path-stroke-width",
  );
  assert.ok(field);
  const start = { x: field.x + 8, y: field.y + field.height / 2 };
  pointer("pointerdown", start, { buttons: 1 });
  assert.equal(surface.captures.size, 1);
  for (const shortcut of ["ArrowRight", "Delete", "p"]) key(shortcut);
  assert.equal(
    iconCatalog.select.graphic,
    drawing,
    "scrubbing must not move or delete anchors",
  );
  assert.deepEqual(selected(), ["0:0:to"]);
  assert.equal(
    descendants(surface)
      .find((child) => child.id === "icon-editor-select")
      .attributes.get("aria-pressed"),
    "true",
  );
  assert.equal(
    surface.captures.size,
    1,
    "editor shortcuts must not end the field gesture",
  );
  pointer("pointermove", { x: start.x + 10, y: start.y }, { buttons: 1 });
  assert.equal(iconCatalog.select.graphic.shapes[0].stroke.width, 12);
  pointer("pointerup", { x: start.x + 35, y: start.y + 150 }, { buttons: 0 });
  const edited = iconCatalog.select.graphic;
  assert.equal(
    edited.shapes[0].stroke.width,
    37,
    "the final release position is applied beyond the panel",
  );
  assert.equal(edited.shapes[0].path, drawing.shapes[0].path);
  assert.equal(surface.captures.size, 0);
  action("undo");
  assert.equal(iconCatalog.select.graphic, drawing);
  void editor.overlay;
  assert.equal(
    descendants(surface).find((child) => child.id === "icon-editor-undo")
      .disabled,
    true,
  );
  action("redo");
  assert.equal(iconCatalog.select.graphic, edited);
});
