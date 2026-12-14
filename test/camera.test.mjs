import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_CAMERA,
  MIN_ZOOM,
  MAX_ZOOM,
  cameraTransform,
  worldToScreen,
  screenToWorld,
  panCamera,
  zoomCameraAt,
} from "../src/core/camera.ts";
import {
  compose,
  rotation,
  transformPoint,
  translation,
} from "../src/core/geometry.ts";

function near(actual, expected) {
  for (const key of Object.keys(expected)) {
    assert.ok(
      Math.abs(actual[key] - expected[key]) < 1e-9,
      `${key}: expected ${expected[key]}, got ${actual[key]}`,
    );
  }
}

test("camera coordinates map between document and screen with a reversible offset and zoom", () => {
  assert.deepEqual(
    worldToScreen({ x: 80, y: -40, zoom: 2 }, { x: 10, y: 25 }),
    { x: 100, y: 10 },
  );
  assert.deepEqual(
    screenToWorld({ x: 80, y: -40, zoom: 2 }, { x: 100, y: 10 }),
    { x: 10, y: 25 },
  );
  for (const zoom of [MIN_ZOOM, 0.75, 1, 2.5, MAX_ZOOM]) {
    const camera = { x: -123.5, y: 79.25, zoom };
    for (const point of [
      { x: 0, y: 0 },
      { x: -320, y: 84 },
      { x: 1024.75, y: -799.5 },
    ]) {
      near(screenToWorld(camera, worldToScreen(camera, point)), point);
      near(worldToScreen(camera, screenToWorld(camera, point)), point);
    }
  }
});

test("camera transform composes outside a shape transform without changing document geometry", () => {
  const camera = { x: 100, y: -40, zoom: 2 };
  const shape = compose(translation(200, 100), rotation(Math.PI / 2));
  const point = { x: 10, y: 20 };
  near(transformPoint(compose(cameraTransform(camera), shape), point), {
    x: 460,
    y: 180,
  });
  near(worldToScreen(camera, transformPoint(shape, point)), { x: 460, y: 180 });
  assert.deepEqual(cameraTransform(DEFAULT_CAMERA), {
    a: 1,
    b: 0,
    c: 0,
    d: 1,
    tx: 0,
    ty: 0,
  });
});

test("panning always moves content by the requested screen distance", () => {
  const point = { x: 450, y: -90 };
  for (const zoom of [MIN_ZOOM, 1, MAX_ZOOM]) {
    const camera = { x: 30, y: -60, zoom };
    const before = worldToScreen(camera, point);
    const panned = panCamera(camera, { x: -72.5, y: 35.75 });
    near(worldToScreen(panned, point), {
      x: before.x - 72.5,
      y: before.y + 35.75,
    });
    assert.equal(panned.zoom, zoom);
  }
});

test("pointer-centered zoom preserves its document anchor even at clamped zoom limits", () => {
  const camera = { x: -70, y: 90, zoom: 1.5 };
  const anchor = { x: 300, y: 200 };
  const worldAnchor = screenToWorld(camera, anchor);
  for (const [requested, expected] of [
    [0, MIN_ZOOM],
    [0.01, MIN_ZOOM],
    [0.5, 0.5],
    [3, 3],
    [100, MAX_ZOOM],
  ]) {
    const next = zoomCameraAt(camera, anchor, requested);
    assert.equal(next.zoom, expected);
    near(worldToScreen(next, worldAnchor), anchor);
    near(screenToWorld(next, anchor), worldAnchor);
  }
  const zoomed = zoomCameraAt(camera, anchor, 4);
  near(zoomCameraAt(zoomed, anchor, camera.zoom), camera);
  assert.equal(zoomCameraAt(camera, anchor, camera.zoom), camera);
});

test("camera operations preserve frozen inputs and reject nonfinite updates", () => {
  const camera = Object.freeze({ x: 12, y: 34, zoom: 2 });
  const point = Object.freeze({ x: 100, y: 200 });
  const before = structuredClone(camera);
  panCamera(camera, point);
  zoomCameraAt(camera, point, 4);
  cameraTransform(camera);
  screenToWorld(camera, point);
  worldToScreen(camera, point);
  assert.deepEqual(camera, before);
  assert.deepEqual(point, { x: 100, y: 200 });
  assert.ok(Object.isFrozen(DEFAULT_CAMERA));
  for (const value of [NaN, Infinity, -Infinity]) {
    assert.equal(panCamera(camera, { x: value, y: 0 }), camera);
    assert.equal(zoomCameraAt(camera, point, value), camera);
    assert.equal(zoomCameraAt(camera, { x: 0, y: value }, 4), camera);
    assert.deepEqual(
      cameraTransform({ x: value, y: 0, zoom: 1 }),
      cameraTransform(DEFAULT_CAMERA),
    );
    assert.deepEqual(worldToScreen(camera, { x: value, y: 0 }), { x: 0, y: 0 });
  }
  assert.deepEqual(screenToWorld({ x: 0, y: 0, zoom: 0 }, point), point);
});
