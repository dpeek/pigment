import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { compose, translation } from '../src/core/geometry.ts';
import { cameraTransform } from '../src/core/camera.ts';

register(new URL('./raster-test-loader.mjs', import.meta.url));
const { documentLayers } = await import('../src/renderer.ts');

const fill = { type: 'solid', color: { r: 1, g: 0.4, b: 0.2, a: 1 } };
const rect = (id, transform) => ({ type: 'rect', id, x: 0, y: 0, width: 20, height: 30, fill, transform });
const frame = (id, children, transform) => ({ type: 'frame', id, x: 0, y: 0, width: 1, height: 1, children, transform });

test('nested frame leaves render in painter order using parent and camera transforms', () => {
  const parent = { a: 0, b: 1, c: -1, d: 0, tx: 200, ty: 30 };
  const nested = translation(40, 50);
  const own = translation(2, 3);
  const icon = { type: 'icon', id: 'icon', x: 0, y: 0, width: 24, height: 24, iconId: 'select', fill };
  const scene = { background: fill, children: [rect('back'), frame('parent', [
    rect('inside', own), frame('nested', [icon], nested), rect('front-inside'),
  ], parent), rect('front')] };
  const before = structuredClone(scene);
  const camera = { x: 10, y: 20, zoom: 2 };
  const layers = documentLayers(scene, camera, 800, 600);
  assert.deepEqual(layers.map((layer) => layer.rectangles.map(({ id }) => id)), [
    ['background', 'back', 'inside'], ['front-inside', 'front'],
  ]);
  assert.deepEqual(layers[0].rectangles[2].transform, compose(cameraTransform(camera), compose(parent, own)));
  assert.deepEqual(layers[0].icons[0].transform, compose(cameraTransform(camera), compose(parent, nested)));
  assert.deepEqual(layers[1].rectangles[0].transform, compose(cameraTransform(camera), parent));
  assert.equal(layers[0].icons.length, 1, 'children extending beyond a frame are not clipped');
  assert.deepEqual(scene, before, 'render preparation leaves the document unchanged');
});

test('unstyled frame bounds never produce painted rectangles and icon culling uses the resolved transform', () => {
  const icon = { type: 'icon', id: 'icon', x: 0, y: 0, width: 24, height: 24, iconId: 'select', fill };
  const scene = { background: fill, children: [
    frame('offscreen', [icon], translation(10000, 0)), frame('empty', [], translation(10, 20)),
  ] };
  const layers = documentLayers(scene, { x: 0, y: 0, zoom: 1 }, 800, 600);
  assert.deepEqual(layers.flatMap((layer) => layer.rectangles.map(({ id }) => id)), ['background']);
  assert.equal(layers.flatMap((layer) => layer.icons).length, 0);
});

test('clip boundaries split adjacent rectangle batches and empty clips skip their descendants', () => {
  const clipped = (id, children, transform) => ({ ...frame(id, children, transform), clipContent: true });
  const outer = clipped('outer', [
    rect('inside'), clipped('inner', [rect('nested')]), rect('after-inner'),
  ]);
  const scene = { background: fill, children: [
    outer, clipped('offscreen', [rect('hidden')], translation(1000, 1000)),
    { ...clipped('empty', [rect('also-hidden')]), width: 0 }, rect('outside'),
  ] };
  const layers = documentLayers(scene, { x: 0, y: 0, zoom: 1 }, 100, 100);
  assert.deepEqual(layers.map((layer) => [layer.rectangles.map((node) => node.id), layer.clipFrames.map((node) => node.id)]), [
    [['background'], []], [['inside'], ['outer']], [['nested'], ['outer', 'inner']],
    [['after-inner'], ['outer']], [['outside'], []],
  ]);
});
