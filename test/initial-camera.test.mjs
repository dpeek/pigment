import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CAMERA, MIN_ZOOM, worldToScreen } from '../src/core/camera.ts';
import { initialSceneCamera } from '../src/editor/initial-camera.ts';
import { layoutScreenNavigation } from '../src/app-layout.ts';
import { layoutEditorTopChrome } from '../src/editor/top-chrome-layout.ts';
import { layoutToolbar } from '../src/editor/toolbar-layout.ts';
import { layoutLayers } from '../src/editor/layers-layout.ts';
import { resetMetrics, updateMetric } from '../src/ui/metrics.ts';
import { resetTypography, updateTypography } from '../src/ui/typography.ts';

const bounds = { x: 100, y: -50, width: 760, height: 660 };
const epsilon = 1e-9;

test('the opening camera centers unchanged document geometry beside panels and between toolbars', () => {
  for (const [width, height] of [[1440, 900], [1280, 720], [768, 800], [560, 720], [559, 720], [472, 805], [390, 720], [1280, 320]]) {
    const camera = initialSceneCamera(bounds, width, height);
    const { toolbarFrame, zoomBounds } = layoutEditorTopChrome(width, height);
    const navigation = layoutScreenNavigation(width, height, toolbarFrame).bounds;
    const bottom = Math.min(...layoutToolbar(width, height).panels.map((panel) => panel.y));
    const inspector = layoutLayers(width, height, 5, 0, width >= 560).panel;
    const right = inspector.x - 8;
    const top = Math.max(navigation.y + navigation.height, zoomBounds.y + zoomBounds.height);
    const upperLeft = worldToScreen(camera, bounds);
    const lowerRight = worldToScreen(camera, { x: bounds.x + bounds.width, y: bounds.y + bounds.height });
    assert.ok(camera.zoom >= MIN_ZOOM && camera.zoom <= 1);
    if (width === 390) assert.ok(camera.zoom > 0.35, 'the opening view uses space released by compact panels');
    assert.ok(upperLeft.x >= toolbarFrame.x - epsilon, `${width}: left edge`);
    assert.ok(lowerRight.x <= right + epsilon, `${width}: inspector clearance`);
    assert.ok(upperLeft.y >= top - epsilon, `${width}: top toolbar clearance`);
    assert.ok(lowerRight.y <= bottom + epsilon, `${width}: bottom toolbar clearance`);
    assert.ok(Math.abs((upperLeft.x + lowerRight.x) / 2 - (toolbarFrame.x + right) / 2) < epsilon);
    assert.ok(Math.abs((upperLeft.y + lowerRight.y) / 2 - (top + bottom) / 2) < epsilon);
  }
});

test('opening fit respects live chrome metrics, caps enlargement and handles insufficient space', (t) => {
  t.after(resetMetrics);
  t.after(resetTypography);
  assert.equal(initialSceneCamera(bounds, 2400, 1600).zoom, 1);
  const before = initialSceneCamera(bounds, 1280, 720);
  updateTypography({ baseSize: 28 });
  updateMetric('toolbarPadding', 24);
  const largerChrome = initialSceneCamera(bounds, 1280, 720);
  assert.ok(largerChrome.zoom < before.zoom);
  for (const [width, height] of [[320, 80], [12, 20], [0, 0], [NaN, Infinity]]) {
    const camera = initialSceneCamera(bounds, width, height);
    assert.ok(Object.values(camera).every(Number.isFinite));
    assert.equal(camera.zoom, MIN_ZOOM);
  }
  assert.deepEqual(initialSceneCamera({ ...bounds, width: 0 }, 1280, 720), DEFAULT_CAMERA);
  assert.deepEqual(initialSceneCamera({ ...bounds, x: NaN }, 1280, 720), DEFAULT_CAMERA);
  assert.deepEqual(bounds, { x: 100, y: -50, width: 760, height: 660 });
});
