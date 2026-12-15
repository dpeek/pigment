import test from "node:test";
import assert from "node:assert/strict";
import { createBoardViewer } from "../src/board/viewer.ts";
import {
  DEFAULT_CAMERA,
  screenToWorld,
  worldToScreen,
} from "../src/core/camera.ts";
import { createMotion } from "../src/core/motion.ts";

const board = (...children) => ({
  background: { type: "solid", color: { r: 0, g: 0, b: 0, a: 1 } },
  children,
});
const rect = (id, x, y, width, height) => ({
  type: "rect",
  id,
  x,
  y,
  width,
  height,
});
function fire(target, type, fields) {
  target.dispatchEvent(
    Object.assign(new Event(type, { cancelable: true }), fields),
  );
}
function setup(t, scene, options) {
  const controller = new AbortController();
  const originals = ["window", "WheelEvent"].map((key) => [
    key,
    Object.getOwnPropertyDescriptor(globalThis, key),
  ]);
  globalThis.window = new EventTarget();
  globalThis.WheelEvent = { DOM_DELTA_LINE: 1, DOM_DELTA_PAGE: 2 };
  const captures = new Set();
  const canvas = Object.assign(new EventTarget(), {
    clientWidth: 1000,
    clientHeight: 600,
    style: {},
    getBoundingClientRect() {
      return {
        left: 0,
        top: 0,
        width: this.clientWidth,
        height: this.clientHeight,
      };
    },
    focus() {},
    setPointerCapture(id) {
      captures.add(id);
    },
    hasPointerCapture(id) {
      return captures.has(id);
    },
    releasePointerCapture(id) {
      if (captures.delete(id))
        fire(canvas, "lostpointercapture", { pointerId: id });
    },
  });
  let invalidations = 0;
  const viewer = createBoardViewer(
    canvas,
    scene,
    () => invalidations++,
    controller.signal,
    options,
  );
  function touch(type, id, x, y) {
    fire(canvas, type, {
      pointerId: id,
      pointerType: "touch",
      isPrimary: id === 1,
      clientX: x,
      clientY: y,
      button: 0,
      buttons: type === "pointerup" ? 0 : 1,
    });
  }
  t.after(() => {
    controller.abort();
    for (const [key, original] of originals) {
      if (original) Object.defineProperty(globalThis, key, original);
      else delete globalThis[key];
    }
  });
  return {
    viewer,
    canvas,
    touch,
    controller,
    invalidations: () => invalidations,
  };
}
function near(actual, expected) {
  assert.ok(
    Math.abs(actual - expected) < 1e-8,
    `expected ${expected}, got ${actual}`,
  );
}
function assertCentered(camera, x, y) {
  const center = screenToWorld(camera, { x: 500, y: 300 });
  near(center.x, x);
  near(center.y, y);
}

test("the reader fits transformed nested geometry and ignores overflow hidden by a clipped frame", (t) => {
  const child = {
    ...rect("inner", 0, 0, 10, 10),
    type: "frame",
    transform: { a: 1, b: 0, c: 0, d: 1, tx: 50, ty: 20 },
    children: [rect("offset", -90, 20, 10, 10)],
  };
  const frame = {
    ...rect("outer", 0, 0, 20, 10),
    type: "frame",
    transform: { a: 0, b: 1, c: -1, d: 0, tx: 200, ty: 40 },
    children: [child],
  };
  const { viewer } = setup(t, board(frame));
  assertCentered(viewer.camera, 175, 50);
  near(worldToScreen(viewer.camera, { x: 150, y: 0 }).y, 24);
  const originalCamera = viewer.camera;
  viewer.applyBoardScene(
    board({ ...frame, children: [{ ...child, clipContent: true }] }),
  );
  assert.deepEqual(viewer.camera, originalCamera);
  viewer.fit();
  assertCentered(viewer.camera, 185, 70);
});

test("a wide artboard fits below ten percent, and touch pan and pinch keep the focal point", (t) => {
  const { viewer, canvas, touch } = setup(
    t,
    board(rect("wide", 0, 0, 20000, 300)),
  );
  assert.ok(viewer.camera.zoom < 0.1);
  near(worldToScreen(viewer.camera, { x: 0, y: 0 }).x, 24);
  near(worldToScreen(viewer.camera, { x: 20000, y: 300 }).x, 976);
  const start = viewer.camera;
  assert.equal(viewer.minZoom, start.zoom);
  viewer.zoomOut();
  assert.deepEqual(viewer.camera, start);
  touch("pointerdown", 1, 200, 200);
  touch("pointermove", 1, 220, 210);
  assert.deepEqual(viewer.camera, {
    ...start,
    x: start.x + 20,
    y: start.y + 10,
  });
  const focal = screenToWorld(viewer.camera, { x: 270, y: 210 });
  touch("pointerdown", 2, 320, 210);
  touch("pointermove", 2, 370, 210);
  near(viewer.camera.zoom, start.zoom * 1.5);
  near(worldToScreen(viewer.camera, focal).x, 295);
  near(worldToScreen(viewer.camera, focal).y, 210);
  touch("pointerup", 2, 370, 210);
  touch("pointerup", 1, 220, 210);
  assert.equal(canvas.hasPointerCapture(1), false);
  assert.equal(canvas.hasPointerCapture(2), false);
});

test("a live snapshot preserves the reader’s camera and the fit button frames the latest content", (t) => {
  const { viewer, canvas, controller, invalidations } = setup(t, board());
  assert.deepEqual(viewer.camera, DEFAULT_CAMERA);
  viewer.zoomIn();
  fire(canvas, "keydown", { key: "ArrowRight" });
  fire(canvas, "wheel", { deltaX: 12, deltaY: 15, deltaMode: 0 });
  const before = { ...viewer.camera };
  assert.deepEqual(before, { zoom: 1.25, x: -177, y: -90 });
  viewer.applyBoardScene(board(rect("next", 2350, -250, 300, 100)));
  assert.deepEqual(viewer.camera, before);
  fire(canvas, "keydown", { key: "Home" });
  assertCentered(viewer.camera, 2500, -200);
  const anchor = { x: 150, y: 200 };
  const focal = screenToWorld(viewer.camera, anchor);
  fire(canvas, "wheel", {
    deltaX: 0,
    deltaY: -160,
    deltaMode: 0,
    ctrlKey: true,
    clientX: anchor.x,
    clientY: anchor.y,
  });
  near(worldToScreen(viewer.camera, focal).x, anchor.x);
  near(worldToScreen(viewer.camera, focal).y, anchor.y);
  controller.abort();
  const settled = invalidations();
  fire(canvas, "keydown", { key: "-" });
  fire(canvas, "keydown", { key: "Home" });
  assert.equal(invalidations(), settled);
});

test("preview zoom uses editor increments and resets around the viewport center without changing the initial camera", (t) => {
  const initialCamera = Object.freeze({ x: 80, y: 40, zoom: 1.25 });
  const { viewer } = setup(t, board(), { initialCamera });
  const center = screenToWorld(initialCamera, { x: 500, y: 300 });
  viewer.zoomIn();
  assert.equal(viewer.camera.zoom, 1.5);
  assertCentered(viewer.camera, center.x, center.y);
  viewer.zoomOut();
  assert.deepEqual(viewer.camera, initialCamera);
  viewer.resetZoom();
  assert.equal(viewer.camera.zoom, 1);
  assertCentered(viewer.camera, center.x, center.y);
});

test("reader zoom animates from the displayed camera, accumulates steps and yields to direct pan", (t) => {
  let now = 0;
  const motion = createMotion(
    () => {},
    () => now,
  );
  const { viewer, canvas } = setup(t, board(), { motion });
  const sample = (ms) => {
    now = ms;
    motion.sample(ms);
    viewer.updateMotion();
  };
  viewer.zoomIn();
  viewer.zoomIn();
  assert.deepEqual(viewer.camera, DEFAULT_CAMERA);
  sample(90);
  assert.ok(viewer.camera.zoom > 1.25 && viewer.camera.zoom < 1.5);
  assertCentered(viewer.camera, 500, 300);
  sample(180);
  assert.equal(viewer.camera.zoom, 1.5);
  viewer.zoomOut();
  sample(225);
  const displayed = viewer.camera;
  fire(canvas, "keydown", { key: "ArrowRight" });
  sample(360);
  assert.deepEqual(viewer.camera, { ...displayed, x: displayed.x - 40 });
  motion.setReducedMotion(true);
  viewer.zoomOut();
  assert.equal(viewer.camera.zoom, 1.25);
});

test("reader Fit animates all the way back to a board fitted below ten percent", (t) => {
  let now = 0;
  const motion = createMotion(
    () => {},
    () => now,
  );
  const { viewer, canvas } = setup(t, board(rect("wide", 0, 0, 20000, 300)), {
    motion,
  });
  const sample = (ms) => {
    now = ms;
    motion.sample(ms);
    viewer.updateMotion();
  };
  const fitted = viewer.camera;
  viewer.zoomIn();
  sample(90);
  assert.ok(viewer.camera.zoom > fitted.zoom && viewer.camera.zoom < 0.1);
  sample(180);
  assert.equal(viewer.camera.zoom, 0.1);
  fire(canvas, "keydown", { key: "ArrowRight" });
  const panned = viewer.camera;
  viewer.fit();
  assert.deepEqual(viewer.camera, panned);
  sample(270);
  assert.ok(viewer.camera.zoom < 0.1 && viewer.camera.zoom > fitted.zoom);
  assert.notEqual(viewer.camera.x, panned.x);
  sample(360);
  assert.deepEqual(viewer.camera, fitted);
});

test("fitting a published artboard reserves space for the remix bar", (t) => {
  const { viewer } = setup(t, board(rect("study", 0, 0, 364, 246)), {
    fitInset: 64,
  });
  assertCentered(viewer.camera, 182, 123);
  near(worldToScreen(viewer.camera, { x: 0, y: 246 }).y, 600 - 64 - 24);
  viewer.zoomIn();
  viewer.fit();
  near(worldToScreen(viewer.camera, { x: 0, y: 0 }).y, 64 + 24);
});
