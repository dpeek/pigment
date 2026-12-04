import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { register } from 'node:module';
import { Face, Font, UnicodeBuffer, shape } from 'text-shaper';
import { AFTERGLOW_COVER_ID, scene, EXAMPLE_SCENE_BOUNDS } from '../src/example-scene.ts';
import { IDENTITY, compose, intersectRects, transformBounds, translation } from '../src/core/geometry.ts';
import { getRectCorners, pickNode, translateNode } from '../src/editor/geometry.ts';
import { findNode, replaceWorldNodes, resolveScene } from '../src/editor/scene-tree.ts';

register(new URL('./raster-test-loader.mjs', import.meta.url));
const { isIconId } = await import('../src/icons/index.ts');

const inside = (outer, inner) => inner.x >= outer.x - 1e-9 && inner.y >= outer.y - 1e-9
  && inner.x + inner.width <= outer.x + outer.width + 1e-9
  && inner.y + inner.height <= outer.y + outer.height + 1e-9;

const entries = resolveScene(scene);
const worldBounds = (id) => {
  const { world } = entries.find(({ node }) => node.id === id);
  return transformBounds(world.transform ?? IDENTITY, world);
};

// The authored auto-width layers have one-pixel placeholders until their font loads.
const fontFile = await readFile(new URL('../public/fonts/pigment-sans-latin.woff2', import.meta.url));
const albumFont = await Font.loadAsync(Uint8Array.from(fontFile).buffer);
function labelBounds(node) {
  const face = new Face(albumFont, { wght: node.fontWeight ?? 400 });
  const { positions } = shape(face, new UnicodeBuffer().addStr(node.text));
  const advance = positions.reduce((sum, glyph) => sum + glyph.xAdvance, 0);
  return { ...worldBounds(node.id), width: advance * node.fontSize / face.unitsPerEm, height: node.fontSize };
}

test('starter scene uses named editable layers and valid shared icons within its authored bounds', () => {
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

test('the full-bleed cover fades below the title, artist and centered Play button', () => {
  const artwork = findNode(scene, 'album-artwork');
  const entries = resolveScene({ ...scene, children: [artwork] });
  const cover = entries.find(({ node }) => node.id === 'album-surface');
  const coverBounds = transformBounds(cover.world.transform, cover.world);
  assert.deepEqual(coverBounds, { ...EXAMPLE_SCENE_BOUNDS, height: EXAMPLE_SCENE_BOUNDS.width });
  assert.deepEqual(cover.node.fill, { type: 'image', assetId: AFTERGLOW_COVER_ID });
  const shade = entries.find(({ node }) => node.id === 'album-shade');
  assert.ok(entries.indexOf(shade) > entries.indexOf(cover), 'the fade paints over the image');
  assert.equal(shade.node.fill.type, 'linear-gradient');
  assert.equal(shade.node.fill.colors[0].a, 0);
  assert.equal(shade.node.fill.colors[1].a, 1);
  for (const [id, content] of [['album-title', 'afterglow'], ['album-artist', 'pigment']]) {
    const label = entries.find(({ node }) => node.id === id);
    assert.ok(entries.indexOf(label) > entries.indexOf(shade), `${id} paints over the fade`);
    assert.equal(label.node.text.toLowerCase().replace(/[\s.]/g, ''), content);
    assert.ok(inside(coverBounds, transformBounds(label.world.transform, label.world)), `${id} is on the cover`);
  }
  const play = findNode(scene, 'album-play');
  assert.equal(play.type, 'frame');
  assert.ok(play.children.some((node) => node.type === 'text' && node.text === 'Play'));
  assert.ok(play.children.some((node) => node.type === 'icon' && node.iconId === 'play'));
  const button = worldBounds(play.id);
  assert.ok(inside(coverBounds, button));
  assert.equal(button.x + button.width / 2, coverBounds.x + coverBounds.width / 2);
  assert.ok(worldBounds('album-title').y < worldBounds('album-artist').y && worldBounds('album-artist').y < button.y);
  assert.equal(findNode(scene, 'playback-artist').text, 'pigment');
  assert.ok(!findNode(scene, 'album-edition'));
  assert.ok(resolveScene(scene).every(({ node }) => node.type !== 'text'
    || !/^(prism|a little space to slow down|easier afternoons\.?)$/i.test(node.text)), 'the introductory header is removed');
});

test('the cover has a round glass back button and a glass share and more toolbar', () => {
  const back = worldBounds('album-back'), actions = worldBounds('album-actions'), cover = worldBounds('album-surface');
  assert.ok(inside(cover, back) && inside(cover, actions));
  assert.ok(back.x + back.width < cover.width / 2 && actions.x > cover.width / 2);
  assert.ok(Math.max(back.y + back.height, actions.y + actions.height) < worldBounds('album-title').y);
  for (const [id, icons] of [['album-back', ['back']], ['album-actions', ['share', 'more']]]) {
    const control = findNode(scene, id);
    const glass = control.children.find((node) => node.type === 'rect' && node.fill?.type === 'liquid-glass');
    assert.ok(glass, `${id} uses the refractive material`);
    assert.ok(glass.cornerRadius >= glass.height / 2);
    if (id === 'album-back') assert.equal(glass.width, glass.height);
    else assert.ok(glass.width > glass.height);
    assert.deepEqual(control.children.slice(control.children.indexOf(glass) + 1)
      .filter((node) => node.type === 'icon').map((node) => node.iconId), icons);
  }
});

test('the track list continues behind and below the floating player', () => {
  assert.ok(EXAMPLE_SCENE_BOUNDS.height > EXAMPLE_SCENE_BOUNDS.width);
  const artwork = worldBounds('album-artwork'), playlist = worldBounds('track-list');
  const page = worldBounds('album-page'), player = worldBounds('glass-player');
  assert.ok(playlist.y >= artwork.y + artwork.height);
  assert.ok(playlist.x < artwork.x + artwork.width && artwork.x < playlist.x + playlist.width);
  const bottomInset = 10;
  assert.equal(player.width, (page.width - 2 * bottomInset) / 2);
  assert.equal(player.x + player.width / 2, page.x + page.width / 2);
  assert.equal(page.y + page.height - (player.y + player.height), bottomInset);

  const tracks = findNode(scene, 'track-list');
  const items = resolveScene({ ...scene, children: tracks.children }).map(({ node }) => node);
  assert.ok(!items.some((node) => node.type === 'rect'), 'rows have neither highlights nor dividers');
  const titles = items.filter((node) => /^track-\d+-title$/.test(node.id));
  assert.ok(titles.length > 4);
  assert.ok(titles.some((title) => {
    const overlap = intersectRects(player, labelBounds(title));
    return overlap && overlap.width >= title.fontSize && overlap.height >= title.fontSize;
  }), 'at least one em of a track title falls behind the glass');
  assert.ok(playlist.y + playlist.height > player.y + player.height, 'the last row extends below the player');
  let previousBottom = playlist.y;
  for (let track = 1; track <= titles.length; track++) {
    const row = items.filter((node) => node.id.startsWith(`track-${track}-`));
    const title = row.find((node) => node.id.endsWith('-title'));
    const duration = row.find((node) => node.id.endsWith('-duration'));
    assert.ok(title?.type === 'text' && title.text.trim());
    assert.ok(duration?.type === 'text' && /^\d+:\d{2}$/.test(duration.text));
    const number = row.find((node) => node.id.endsWith('-number'));
    const isPlaying = title.text === findNode(scene, 'playback-title').text;
    assert.equal(row.some((node) => node.type === 'icon' && node.iconId === 'more'), isPlaying);
    assert.equal(number?.text, isPlaying ? undefined : String(track));
    for (const label of row.filter((node) => node.type === 'text')) {
      assert.equal(label.fontSize, title.fontSize);
      assert.equal(label.y, title.y);
    }
    const labels = row.filter((node) => node.type === 'text').map((node) => {
      const bounds = worldBounds(node.id);
      // Auto-width text has a one-pixel placeholder until fonts load. Reserve a line for its ink.
      return { ...bounds, height: Math.max(bounds.height, node.fontSize) };
    });
    assert.ok(labels.every((label) => inside(playlist, label) && label.y >= previousBottom));
    previousBottom = Math.max(...labels.map((label) => label.y + label.height));
  }
});

test('the playback bar matches the corner toolbars and fits its compact controls between the rounded ends', () => {
  const bar = worldBounds('glass-player');
  assert.deepEqual(worldBounds('playback-glass'), bar);
  for (const id of ['album-back', 'album-actions']) assert.equal(bar.height, worldBounds(id).height, id);

  const thumbnail = worldBounds('playback-thumbnail'), pause = worldBounds('pause-track');
  for (const control of [thumbnail, pause]) {
    assert.ok(inside(bar, control));
    assert.ok(control.y > bar.y && control.y + control.height < bar.y + bar.height);
  }
  assert.ok(pause.height < thumbnail.height);
  const title = findNode(scene, 'playback-title'), artist = findNode(scene, 'playback-artist');
  assert.ok(artist.fontSize < title.fontSize && title.fontSize < findNode(scene, 'track-1-title').fontSize);
  for (const label of [title, artist]) {
    const bounds = labelBounds(label);
    assert.ok(inside(bar, bounds), label.id);
    assert.ok(thumbnail.x + thumbnail.width < bounds.x && bounds.x + bounds.width < pause.x, label.id);
  }
  assert.ok(worldBounds(title.id).y + title.fontSize <= worldBounds(artist.id).y);
});

test('untinted glass samples the finished artwork while its editable playback controls stay above it', () => {
  const ids = entries.map(({ node }) => node.id);
  const glass = findNode(scene, 'playback-glass');
  assert.equal(glass.fill.type, 'liquid-glass');
  const { r, g, b, a } = glass.fill.color;
  assert.deepEqual([r, g, b], [1, 1, 1]);
  assert.ok(a > 0);
  assert.ok(glass.width > glass.height && glass.cornerRadius >= glass.height / 2);
  for (const id of ['back-glass', 'actions-glass', 'playback-glass']) {
    assert.equal(findNode(scene, id).stroke, undefined, id);
  }
  const glassIndex = ids.indexOf(glass.id);
  for (const id of ['album-title', 'album-surface', ...ids.filter((id) => /^track-\d+-title$/.test(id))]) {
    const index = ids.indexOf(id);
    assert.ok(index >= 0 && index < glassIndex, `${id} is available in the backdrop`);
  }
  const playback = findNode(scene, 'glass-player');
  assert.equal(playback.type, 'frame');
  const controls = resolveScene({ ...scene, children: playback.children }).map(({ node }) => node);
  assert.ok(!controls.some((node) => node.id !== glass.id && node.type === 'rect'
    && inside(worldBounds(node.id), worldBounds(glass.id))), 'no tint layer covers the lens');
  assert.deepEqual(controls.find((node) => node.id === 'playback-thumbnail')?.fill,
    { type: 'image', assetId: AFTERGLOW_COVER_ID });
  assert.ok(controls.every((node) => !/^(progress-|volume-|elapsed-time$|total-time$)/.test(node.id)));
  assert.deepEqual(controls.filter((node) => node.type === 'icon').map((node) => node.iconId), ['pause']);
  assert.ok(!controls.some((node) => node.id === 'pause-surface'));
  assert.ok(ids.indexOf('pause-track') > glassIndex);
  const barBounds = transformBounds(playback.transform, playback);
  const [page] = scene.children;
  assert.equal(page.type, 'frame');
  assert.equal(page.clipContent, true);
  assert.ok(page.cornerRadius > 0);
  assert.equal(pickNode(page.children, {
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
  const descendants = new Set(resolveScene({ ...scene, children: [playback.node] }).map(({ node }) => node.id));
  for (const { node, world } of before) {
    const expected = descendants.has(node.id)
      ? { ...world, transform: compose(translation(delta.x, delta.y), world.transform ?? IDENTITY) }
      : world;
    assert.deepEqual(getRectCorners(after.get(node.id)), getRectCorners(expected), node.id);
  }
  assert.deepEqual(scene, initial, 'moving a frame preserves the reset source scene');
});
