import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { scene, EXAMPLE_SCENE_BOUNDS } from '../src/example-scene.ts';
import { IDENTITY, compose, intersectRects, transformBounds, translation } from '../src/core/geometry.ts';
import { getRectCorners, pickNode, translateNode } from '../src/editor/geometry.ts';
import { findNode, replaceWorldNodes, resolveScene } from '../src/editor/scene-tree.ts';

register(new URL('./raster-test-loader.mjs', import.meta.url));
const { isIconId } = await import('../src/icons/index.ts');

const inside = (outer, inner) => inner.x >= outer.x - 1e-9 && inner.y >= outer.y - 1e-9
  && inner.x + inner.width <= outer.x + outer.width + 1e-9
  && inner.y + inner.height <= outer.y + outer.height + 1e-9;

test('starter scene uses named editable layers and valid shared icons within its authored bounds', () => {
  const entries = resolveScene(scene);
  const ids = entries.map(({ node }) => node.id);
  assert.equal(new Set(ids).size, ids.length, 'layer IDs must remain unambiguous for selection and history');
  for (const { node, world } of entries) {
    assert.ok(node.name?.trim(), `${node.id} has an approachable layer name`);
    assert.ok([node.x, node.y, node.width, node.height, ...Object.values(node.transform ?? IDENTITY)].every(Number.isFinite));
    assert.ok(node.width > 0 && node.height > 0, `${node.id} has selectable bounds`);
    if (node.type === 'icon') assert.ok(isIconId(node.iconId), `${node.id} resolves catalog artwork`);
    // Text is auto-sized by the editor after fonts load; test explicit geometry here.
    if (node.type !== 'text') {
      assert.ok(inside(EXAMPLE_SCENE_BOUNDS, transformBounds(world.transform ?? IDENTITY, world)), `${node.id} fits the initial composition`);
    }
    if (node.type === 'frame') {
      for (const child of node.children.filter((item) => item.type !== 'text')) {
        assert.ok(inside(node, transformBounds(child.transform ?? IDENTITY, child)),
          `${child.id} does not rely on frame clipping`);
      }
    }
  }
});

test('the portrait player stacks four editable tracks below the artwork and glass controls', () => {
  assert.ok(EXAMPLE_SCENE_BOUNDS.height > EXAMPLE_SCENE_BOUNDS.width);
  const entries = resolveScene(scene);
  const worldBounds = (id) => {
    const { world } = entries.find(({ node }) => node.id === id);
    return transformBounds(world.transform ?? IDENTITY, world);
  };
  const artwork = worldBounds('album-artwork'), playlist = worldBounds('track-list');
  const glass = worldBounds('playback-glass');
  assert.ok(playlist.y >= artwork.y + artwork.height);
  assert.ok(playlist.x < artwork.x + artwork.width && artwork.x < playlist.x + playlist.width);
  assert.ok(intersectRects(artwork, glass), 'the lens has album artwork behind it');
  assert.ok(glass.y + glass.height / 2 > artwork.y + artwork.height / 2);
  assert.ok(glass.y + glass.height <= playlist.y);

  const tracks = findNode(scene, 'track-list');
  const items = resolveScene({ ...scene, children: tracks.children }).map(({ node }) => node);
  assert.ok(!items.some((node) => node.type === 'rect' && node.width > playlist.width / 2 && node.height <= 2),
    'track rows have no horizontal divider lines');
  assert.equal(items.filter((node) => /^track-\d+-title$/.test(node.id)).length, 4);
  let previousBottom = playlist.y;
  for (let track = 1; track <= 4; track++) {
    const row = items.filter((node) => node.id.startsWith(`track-${track}-`));
    const title = row.find((node) => node.id.endsWith('-title'));
    const duration = row.find((node) => node.id.endsWith('-duration'));
    assert.ok(title?.type === 'text' && title.text.trim());
    assert.ok(duration?.type === 'text' && /^\d+:\d{2}$/.test(duration.text));
    const labels = row.filter((node) => node.type === 'text').map((node) => {
      const bounds = worldBounds(node.id);
      // Auto-width text has a one-pixel placeholder until fonts load. Reserve a line for its ink.
      return { ...bounds, height: Math.max(bounds.height, node.fontSize) };
    });
    assert.ok(labels.every((label) => inside(playlist, label) && label.y >= previousBottom));
    previousBottom = Math.max(...labels.map((label) => label.y + label.height));
  }
});

test('glass samples the finished artwork while its editable playback controls stay above it', () => {
  const entries = resolveScene(scene);
  const ids = entries.map(({ node }) => node.id);
  const glass = entries.filter(({ node }) => node.type === 'rect' && node.fill?.type === 'liquid-glass');
  assert.equal(glass.length, 1, 'the composition needs one actual refractive surface');
  const glassIndex = ids.indexOf(glass[0].node.id);
  for (const id of ['album-title', 'album-ribbon', 'track-4-title']) {
    const index = ids.indexOf(id);
    assert.ok(index >= 0 && index < glassIndex, `${id} is available in the backdrop`);
  }
  const playback = findNode(scene, 'glass-player');
  assert.equal(playback.type, 'frame');
  assert.equal(playback.children[0], glass[0].node);
  assert.ok(playback.children.slice(1).every((node) => ids.indexOf(node.id) > glassIndex),
    'all playback controls are drawn after the lens');
  const barBounds = transformBounds(playback.transform, playback);
  assert.equal(pickNode(scene.children, {
    x: barBounds.x + barBounds.width / 2, y: barBounds.y + barBounds.height / 2,
  })?.id, playback.id, 'the bar is picked as a group before the UI underneath');
});

test('moving the glass player carries its sharp controls without moving the UI behind it', () => {
  const initial = structuredClone(scene);
  const before = resolveScene(scene);
  const playback = before.find(({ node }) => node.id === 'glass-player');
  const delta = { x: -12, y: -120 };
  const moved = replaceWorldNodes(scene, [translateNode(playback.world, delta)]);
  const after = new Map(resolveScene(moved).map(({ node, world }) => [node.id, world]));
  const descendants = new Set(playback.node.children.map((node) => node.id));
  descendants.add(playback.node.id);
  for (const { node, world } of before) {
    const expected = descendants.has(node.id)
      ? { ...world, transform: compose(translation(delta.x, delta.y), world.transform ?? IDENTITY) }
      : world;
    assert.deepEqual(getRectCorners(after.get(node.id)), getRectCorners(expected), node.id);
  }
  assert.deepEqual(scene, initial, 'moving a frame preserves the reset source scene');
});
