import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_CAMERA,
  MAX_ZOOM,
  MIN_ZOOM,
  worldToScreen,
} from "../src/core/camera.ts";
import { layoutToolbar } from "../src/editor/toolbar-layout.ts";
import {
  initialCopyCamera,
  initialSceneCamera,
} from "../src/editor/initial-camera.ts";
import { EXAMPLE_SCENE_BOUNDS } from "../src/example-scene.ts";
import { resetMetrics, updateMetric } from "../src/ui/metrics.ts";
import { resetTypography, updateTypography } from "../src/ui/typography.ts";

const bounds = Object.freeze({ ...EXAMPLE_SCENE_BOUNDS, x: 100, y: -50 });
const epsilon = 1e-9;

function assertCentered(camera, width, height) {
  const center = worldToScreen(camera, {
    x: bounds.x + bounds.width / 2,
    y: bounds.y + bounds.height / 2,
  });
  assert.ok(Math.abs(center.x - width / 2) < epsilon);
  assert.ok(Math.abs(center.y - height / 2) < epsilon);
}

test("the opening camera centers the scene and fits it within a 24px canvas inset", () => {
  const inset = 24;
  for (const [width, height] of [
    [1440, 900],
    [560, 720],
    [559, 720],
    [390, 844],
    [280, 740],
    [1280, 320],
    [bounds.width + 2 * inset, bounds.height + 2 * inset],
    [bounds.width * 2 + 2 * inset, bounds.height * 2 + 2 * inset],
  ]) {
    const camera = initialSceneCamera(bounds, width, height);
    assertCentered(camera, width, height);
    const upperLeft = worldToScreen(camera, bounds);
    const lowerRight = worldToScreen(camera, {
      x: bounds.x + bounds.width,
      y: bounds.y + bounds.height,
    });
    const margins = [
      upperLeft.x,
      upperLeft.y,
      width - lowerRight.x,
      height - lowerRight.y,
    ];
    assert.ok(margins.every((margin) => margin >= inset - epsilon));
    assert.ok(
      Math.abs(Math.min(...margins) - inset) < epsilon,
      `the scene reaches the inset at ${width} × ${height}`,
    );
  }
});

test("the opening camera is independent of toolbar and inspector metrics", (t) => {
  t.after(resetMetrics);
  t.after(resetTypography);
  const before = initialSceneCamera(bounds, 1280, 720);
  updateTypography({ baseSize: 28 });
  updateMetric("toolbarPadding", 24);
  assert.deepEqual(initialSceneCamera(bounds, 1280, 720), before);
});

test("opening fit obeys the camera zoom limits and handles unusable sizes", () => {
  for (const [width, height, zoom] of [
    [12, 20, MIN_ZOOM],
    [0, 0, MIN_ZOOM],
    [10000, 10000, MAX_ZOOM],
  ]) {
    const camera = initialSceneCamera(bounds, width, height);
    assert.equal(camera.zoom, zoom);
    assertCentered(camera, width, height);
  }
  const invalidViewport = initialSceneCamera(bounds, NaN, Infinity);
  assert.ok(Object.values(invalidViewport).every(Number.isFinite));
  assert.equal(invalidViewport.zoom, MIN_ZOOM);
  assert.deepEqual(
    initialSceneCamera({ ...bounds, width: 0 }, 1280, 720),
    DEFAULT_CAMERA,
  );
  assert.deepEqual(
    initialSceneCamera({ ...bounds, x: NaN }, 1280, 720),
    DEFAULT_CAMERA,
  );
});

test("fresh copies fit between the editor controls on mobile and desktop", () => {
  const art = { x: 360, y: 160, width: 364, height: 246 };
  for (const [width, height] of [
    [390, 844],
    [800, 600],
    [1280, 820],
  ]) {
    const camera = initialCopyCamera(art, width, height);
    const { layersViewport, panelViewport } = layoutToolbar(width, height, {
      canInsertComponents: true,
      canPreview: true,
    });
    const start = worldToScreen(camera, art);
    const end = worldToScreen(camera, {
      x: art.x + art.width,
      y: art.y + art.height,
    });
    assert.ok(start.x >= layersViewport.x + layersViewport.width);
    assert.ok(start.y >= panelViewport.y);
    assert.ok(end.x <= panelViewport.x);
    assert.ok(end.y <= layersViewport.y + layersViewport.height);
  }
});
