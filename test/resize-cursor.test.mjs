import test from 'node:test';
import assert from 'node:assert/strict';
import { rotation } from '../src/core/geometry.ts';
import { getResizeAngle } from '../src/editor/geometry.ts';

const rect = { type: 'rect', id: 'cursor', x: 10, y: 20, width: 120, height: 80 };
const handles = ['n', 'e', 's', 'w', 'nw', 'ne', 'se', 'sw'];

function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-10, `expected ${expected}, got ${actual}`);
  assert.ok(actual >= 0 && actual < 180);
}

test('edge resize cursor angles retain fractional rotation rather than snapping to compass directions', () => {
  for (const angle of [0, 12.345, 37.25, 90, 179.75, -21.5]) {
    const node = { ...rect, transform: rotation(angle * Math.PI / 180) };
    const horizontal = (angle + 180) % 180;
    const vertical = (angle + 270) % 180;
    close(getResizeAngle(node, 'e'), horizontal);
    close(getResizeAngle(node, 'w'), horizontal);
    close(getResizeAngle(node, 'n'), vertical);
    close(getResizeAngle(node, 's'), vertical);
  }
});

test('corner cursor angles follow each current diagonal as the aspect ratio changes', () => {
  const angle = 17.3;
  for (const [width, height] of [[120, 80], [80, 120], [200, 20]]) {
    const node = { ...rect, width, height, transform: rotation(angle * Math.PI / 180) };
    const diagonal = Math.atan2(height, width) * 180 / Math.PI;
    close(getResizeAngle(node, 'se'), angle + diagonal);
    close(getResizeAngle(node, 'nw'), angle + diagonal);
    close(getResizeAngle(node, 'ne'), (angle - diagonal + 180) % 180);
    close(getResizeAngle(node, 'sw'), (angle - diagonal + 180) % 180);
  }
});

test('resize axes preserve shear and reflection without depending on world position', () => {
  const node = Object.freeze({ ...rect, transform: Object.freeze({ a: -2, b: 1, c: 0.5, d: 3, tx: 50, ty: -20 }) });
  // X axis is (-2,1), Y axis is (0.5,3); the two corner diagonals differ.
  close(getResizeAngle(node, 'e'), Math.atan2(1, -2) * 180 / Math.PI);
  close(getResizeAngle(node, 'n'), Math.atan2(3, 0.5) * 180 / Math.PI);
  close(getResizeAngle(node, 'se'), Math.atan2(360, -200) * 180 / Math.PI);
  close(getResizeAngle(node, 'ne'), (Math.atan2(-120, -280) * 180 / Math.PI + 180) % 180);
  const distant = { ...node, x: 1e20, y: -1e20, transform: { ...node.transform, tx: 1e30, ty: -1e30 } };
  for (const handle of handles) assert.equal(getResizeAngle(distant, handle), getResizeAngle(node, handle));
  assert.equal(node.transform.tx, 50);
});

test('empty geometry and nonfinite or degenerate resize directions have a safe fallback', () => {
  for (const geometry of [{ width: 0 }, { height: -1 }, { width: Infinity }, { height: NaN }]) {
    for (const handle of handles) assert.equal(getResizeAngle({ ...rect, ...geometry }, handle), 0);
  }
  for (const transform of [
    { a: 0, b: 0, c: 0, d: 0, tx: 0, ty: 0 },
    { a: NaN, b: Infinity, c: NaN, d: Infinity, tx: 0, ty: 0 },
  ]) {
    for (const handle of handles) assert.equal(getResizeAngle({ ...rect, transform }, handle), 0);
  }
});
