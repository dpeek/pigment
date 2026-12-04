import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { register } from 'node:module';
import { Face, Font, UnicodeBuffer, shape } from 'text-shaper';
import { AFTERGLOW_COVER_ID, scene, EXAMPLE_SCENE_BOUNDS } from '../src/example-scene.ts';
import { IDENTITY, compose, intersectRects, transformBounds, translation } from '../src/core/geometry.ts';
import { getRectCorners, pickNode, translateNode } from '../src/editor/geometry.ts';
import { findNode, replaceWorldNodes, resolveScene } from '../src/editor/scene-tree.ts';
import { getTextLineHeight } from '../src/text-layout.ts';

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
  const lines = node.text.split('\n');
  const widths = lines.map((line) => {
    const { positions } = shape(face, new UnicodeBuffer().addStr(line));
    return positions.reduce((sum, glyph) => sum + glyph.xAdvance, 0) * node.fontSize / face.unitsPerEm;
  });
  return { ...worldBounds(node.id), width: Math.max(...widths),
    height: node.fontSize + (lines.length - 1) * getTextLineHeight(node) };
}

test('starter scene uses named editable layers and valid shared icons within its authored bounds', () => {
  const [page] = scene.children;
  assert.equal(page.type, 'frame');
  assert.equal(page.fill.type, 'linear-gradient');
  assert.deepEqual(page.fill.start, { x: 0, y: 0 });
  assert.deepEqual(page.fill.end, { x: 0, y: page.height });
  assert.equal(page.cornerRadius, 24);
  assert.equal(page.clipContent, true);
  assert.equal(page.dropShadow, undefined);
  assert.deepEqual(page.children.map((node) => node.id),
    ['album-artwork', 'album-description', 'track-list', 'album-home', 'glass-player', 'album-search']);
  const ids = entries.map(({ node }) => node.id);
  assert.equal(new Set(ids).size, ids.length, 'layer IDs must remain unambiguous for selection and history');
  for (const { node, world } of entries) {
    assert.ok(node.name?.trim(), `${node.id} has an approachable layer name`);
    assert.ok([node.x, node.y, node.width, node.height, ...Object.values(node.transform ?? IDENTITY)].every(Number.isFinite));
    assert.ok(node.width > 0 && node.height > 0, `${node.id} has selectable bounds`);
    if (node.type === 'icon') assert.ok(isIconId(node.iconId), `${node.id} resolves catalog artwork`);
    // Text is auto-sized when fonts load. The track list extends through the page's bottom clip.
    if (node.type !== 'text' && node.id !== 'track-list') {
      assert.ok(inside(EXAMPLE_SCENE_BOUNDS, transformBounds(world.transform ?? IDENTITY, world)), `${node.id} fits the initial composition`);
    }
    if (node.type === 'frame') {
      for (const child of node.children.filter((item) => item.type !== 'text' && item.id !== 'track-list')) {
        assert.ok(inside(node, transformBounds(child.transform ?? IDENTITY, child)),
          `${child.id} does not rely on frame clipping`);
      }
    }
  }
});

test('the full-bleed cover fades below the title, artist and centered Play button', () => {
  const artwork = findNode(scene, 'album-artwork');
  const entries = resolveScene({ ...scene, children: [artwork] });
  assert.equal(artwork.type, 'frame');
  const coverBounds = worldBounds(artwork.id);
  assert.deepEqual(coverBounds, { ...EXAMPLE_SCENE_BOUNDS, height: EXAMPLE_SCENE_BOUNDS.width });
  assert.deepEqual(artwork.fill, { type: 'image', assetId: AFTERGLOW_COVER_ID });
  const shade = entries.find(({ node }) => node.id === 'album-shade');
  assert.equal(artwork.children[0], shade.node, 'the fade paints directly over the frame fill');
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
  assert.deepEqual(play.fill, { type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } });
  assert.equal(play.cornerRadius, 16);
  assert.deepEqual(play.children.map((node) => node.id), ['album-play-icon', 'album-play-label']);
  assert.equal(play.children[0].iconId, 'play');
  assert.equal(play.children[1].text, 'Play');
  const button = worldBounds(play.id);
  assert.ok(inside(coverBounds, button));
  assert.equal(button.x + button.width / 2, coverBounds.x + coverBounds.width / 2);
  assert.ok(worldBounds('album-title').y < worldBounds('album-artist').y && worldBounds('album-artist').y < button.y);
  assert.equal(findNode(scene, 'playback-artist').text, 'pigment');
  assert.ok(!findNode(scene, 'album-edition'));
  assert.ok(resolveScene(scene).every(({ node }) => node.type !== 'text'
    || !/^(prism|a little space to slow down|easier afternoons\.?)$/i.test(node.text)), 'the introductory header is removed');
});

test('a two-line album note fits between the cover and first track', () => {
  const note = findNode(scene, 'album-description');
  assert.equal(note.type, 'text');
  assert.equal(note.sizing, 'auto-width');
  const lines = note.text.split('\n');
  assert.equal(lines.length, 2);
  assert.ok(lines.every((line) => line.trim()));
  const bounds = labelBounds(note), artwork = worldBounds('album-artwork');
  assert.ok(inside(worldBounds('album-page'), bounds));
  assert.ok(bounds.y > artwork.y + artwork.height);
  assert.ok(bounds.y + bounds.height < worldBounds('track-1-title').y);
});

test('the cover has a round glass back button and a glass share and more toolbar', () => {
  const back = worldBounds('album-back'), actions = worldBounds('album-actions'), cover = worldBounds('album-artwork');
  assert.ok(inside(cover, back) && inside(cover, actions));
  assert.ok(back.x + back.width < cover.width / 2 && actions.x > cover.width / 2);
  assert.ok(Math.max(back.y + back.height, actions.y + actions.height) < worldBounds('album-title').y);
  for (const [id, icons] of [['album-back', ['back']], ['album-actions', ['share', 'more']]]) {
    const control = findNode(scene, id);
    assert.equal(control.fill.blur, 2);
    if (id === 'album-back') assert.equal(control.width, control.height);
    else assert.ok(control.width > control.height);
    assert.deepEqual(control.children.map((node) => node.iconId), icons);
  }
});

test('the track list continues behind and below the floating player', () => {
  assert.ok(EXAMPLE_SCENE_BOUNDS.height > EXAMPLE_SCENE_BOUNDS.width);
  const artwork = worldBounds('album-artwork'), playlist = worldBounds('track-list');
  const player = worldBounds('glass-player'), page = worldBounds('album-page');
  assert.ok(playlist.y >= artwork.y + artwork.height);
  assert.ok(playlist.x < artwork.x + artwork.width && artwork.x < playlist.x + playlist.width);
  const tracks = findNode(scene, 'track-list');
  const items = resolveScene({ ...scene, children: tracks.children }).map(({ node }) => node);
  assert.ok(!items.some((node) => node.type === 'rect'), 'rows have neither highlights nor dividers');
  const titles = items.filter((node) => /^track-\d+-title$/.test(node.id));
  assert.equal(titles.length, 8);
  assert.ok(titles.some((title) => {
    const overlap = intersectRects(player, labelBounds(title));
    return overlap && overlap.width >= title.fontSize && overlap.height >= title.fontSize / 2;
  }), 'a track title is visible through the player glass');
  const last = labelBounds(titles.at(-1));
  const visibleLast = intersectRects(last, page);
  assert.ok(visibleLast && visibleLast.height >= last.height / 2 && visibleLast.height < last.height,
    'the bottom edge of the page crops part of the last title');
  assert.ok(last.y >= player.y + player.height, 'the last title peeks out below the player');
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

test('Home and Search flank the floating player with balanced gaps and page insets', () => {
  const page = worldBounds('album-page'), player = worldBounds('glass-player');
  const home = worldBounds('album-home'), search = worldBounds('album-search');
  assert.equal(home.x - page.x, 10);
  assert.equal(page.x + page.width - (search.x + search.width), 10);
  assert.equal(page.y + page.height - (player.y + player.height), 10);
  assert.equal(player.x - (home.x + home.width), 8);
  assert.equal(search.x - (player.x + player.width), 8);
  for (const iconId of ['home', 'search']) {
    const control = findNode(scene, `album-${iconId}`), bounds = worldBounds(control.id);
    assert.equal(bounds.y, player.y);
    assert.equal(bounds.height, player.height);
    assert.equal(bounds.width, bounds.height);
    assert.equal(control.children.length, 1);
    const [icon] = control.children;
    assert.equal(icon.type, 'icon');
    assert.equal(icon.iconId, iconId);
    assert.equal(icon.x + icon.width / 2, control.width / 2);
    assert.equal(icon.y + icon.height / 2, control.height / 2);
  }
});

test('the playback bar matches the corner toolbars and fits its compact controls between the rounded ends', () => {
  const bar = worldBounds('glass-player');
  for (const id of ['album-back', 'album-actions', 'album-home', 'glass-player', 'album-search']) {
    const control = findNode(scene, id);
    assert.equal(control.type, 'frame', id);
    assert.equal(control.height, bar.height, id);
    assert.equal(control.cornerRadius, bar.height / 2, id);
    assert.equal(control.fill.type, 'liquid-glass', id);
    assert.equal(control.stroke, undefined, id);
    assert.deepEqual(control.dropShadow, { offsetX: 0, offsetY: 3, blur: 8,
      color: { r: 4 / 255, g: 9 / 255, b: 12 / 255, a: 0.32 } }, id);
  }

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
  const playback = findNode(scene, 'glass-player');
  assert.deepEqual(playback.fill.color, { r: 1, g: 1, b: 1, a: 1 });
  assert.equal(playback.fill.blur, 4);
  const glassIndex = ids.indexOf(playback.id);
  for (const id of ['album-title', 'album-artwork', ...ids.filter((id) => /^track-\d+-title$/.test(id))]) {
    const index = ids.indexOf(id);
    assert.ok(index >= 0 && index < glassIndex, `${id} is available in the backdrop`);
  }
  const controls = playback.children;
  assert.deepEqual(controls.map((node) => node.id), ['playback-thumbnail', 'playback-title', 'playback-artist', 'pause-track']);
  assert.deepEqual(controls[0].fill, { type: 'image', assetId: AFTERGLOW_COVER_ID });
  assert.equal(controls[0].cornerRadius, 4);
  assert.equal(controls[3].iconId, 'pause');
  const barBounds = transformBounds(playback.transform, playback);
  const [page] = scene.children;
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
