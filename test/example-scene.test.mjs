import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Face, Font, UnicodeBuffer, shape } from "text-shaper";
import {
  AFTERGLOW_COVER_ID,
  scene as authored,
  EXAMPLE_SCENE_BOUNDS,
} from "../src/example-scene.ts";
import {
  IDENTITY,
  compose,
  intersectRects,
  transformBounds,
  translation,
} from "../src/core/geometry.ts";
import {
  getRectCorners,
  pickNode,
  translateNode,
} from "../src/editor/geometry.ts";
import {
  findNode,
  mapNodes,
  replaceWorldNodes,
  resolveScene,
} from "../src/editor/scene-tree.ts";
import { getTextLineHeight } from "../src/text-layout.ts";
import { reflowScene } from "../src/frame-layout.ts";

const { isIconId } = await import("../src/icons/index.ts");

const inside = (outer, inner) =>
  inner.x >= outer.x - 1e-9 &&
  inner.y >= outer.y - 1e-9 &&
  inner.x + inner.width <= outer.x + outer.width + 1e-9 &&
  inner.y + inner.height <= outer.y + outer.height + 1e-9;

// Measure the authored text before checking stack geometry, as the editor does.
const fontFile = await readFile(
  new URL("../public/fonts/pigment-sans-latin.woff2", import.meta.url),
);
const albumFont = await Font.loadAsync(Uint8Array.from(fontFile).buffer);
function textDimensions(node) {
  const face = new Face(albumFont, { wght: node.fontWeight ?? 400 });
  const lines = node.text.split("\n");
  const widths = lines.map((line) => {
    const { positions } = shape(face, new UnicodeBuffer().addStr(line));
    return (
      (positions.reduce((sum, glyph) => sum + glyph.xAdvance, 0) *
        node.fontSize) /
      face.unitsPerEm
    );
  });
  return {
    width: Math.max(...widths),
    height: node.fontSize + (lines.length - 1) * getTextLineHeight(node),
  };
}
const scene = reflowScene({
  ...authored,
  children: mapNodes(authored.children, (node) => {
    if (node.type !== "text") return node;
    const { width, height } = textDimensions(node);
    return { ...node, width, height: height - node.fontSize * 0.28 };
  }),
});
const entries = resolveScene(scene);
function worldBounds(id, nodes = entries) {
  const { world } = nodes.find(({ node }) => node.id === id);
  return transformBounds(world.transform ?? IDENTITY, world);
}
function labelBounds(node) {
  return { ...worldBounds(node.id), ...textDimensions(node) };
}

test("starter scene uses named editable layers and valid shared icons within its authored bounds", () => {
  const [page] = scene.children;
  assert.equal(page.type, "frame");
  assert.equal(page.fill.type, "linear-gradient");
  assert.deepEqual(page.fill.start, { x: 0, y: 0 });
  assert.deepEqual(page.fill.end, { x: 0, y: page.height });
  assert.equal(page.cornerRadius, 24);
  assert.equal(page.clipContent, true);
  assert.equal(page.dropShadow, undefined);
  assert.deepEqual(
    page.children.map((node) => node.id),
    ["album-content", "album-footer"],
  );
  assert.deepEqual(
    page.children[0].children.map((node) => node.id),
    ["album-artwork", "album-note", "track-list"],
  );
  assert.deepEqual(
    page.children[1].children.map((node) => node.id),
    ["album-home", "glass-player", "album-search"],
  );
  const ids = entries.map(({ node }) => node.id);
  assert.equal(
    new Set(ids).size,
    ids.length,
    "layer IDs must remain unambiguous for selection and history",
  );
  for (const { node, world } of entries) {
    assert.ok(node.name?.trim(), `${node.id} has an approachable layer name`);
    assert.ok(
      [
        node.x,
        node.y,
        node.width,
        node.height,
        ...Object.values(node.transform ?? IDENTITY),
      ].every(Number.isFinite),
    );
    assert.ok(
      node.width > 0 && node.height > 0,
      `${node.id} has selectable bounds`,
    );
    if (node.type === "icon")
      assert.ok(isIconId(node.iconId), `${node.id} resolves catalog artwork`);
    // The track list extends through the page's bottom clip.
    if (node.id !== "track-list" && !node.id.startsWith("track-8-")) {
      assert.ok(
        inside(
          EXAMPLE_SCENE_BOUNDS,
          transformBounds(world.transform ?? IDENTITY, world),
        ),
        `${node.id} fits the initial composition`,
      );
    }
    if (node.type === "frame") {
      for (const child of node.children.filter(
        (item) => item.type !== "text" && item.id !== "track-list",
      )) {
        assert.ok(
          inside(node, transformBounds(child.transform ?? IDENTITY, child)),
          `${child.id} does not rely on frame clipping`,
        );
      }
    }
  }
});

test("the full-bleed cover fades below the title, artist and centered Play button", () => {
  const artwork = findNode(scene, "album-artwork");
  const entries = resolveScene({ ...scene, children: [artwork] });
  assert.equal(artwork.type, "frame");
  const coverBounds = worldBounds(artwork.id);
  const page = worldBounds("album-page");
  assert.deepEqual(coverBounds, {
    x: page.x,
    y: page.y,
    width: page.width,
    height: page.width,
  });
  assert.deepEqual(artwork.fill, {
    type: "image",
    assetId: AFTERGLOW_COVER_ID,
  });
  const shade = entries.find(({ node }) => node.id === "album-shade");
  assert.equal(
    artwork.children[0],
    shade.node,
    "the fade paints directly over the frame fill",
  );
  assert.equal(shade.node.fill.type, "linear-gradient");
  assert.equal(shade.node.fill.colors[0].a, 0);
  assert.equal(shade.node.fill.colors[1].a, 1);
  for (const [id, content] of [
    ["album-title", "afterglow"],
    ["album-artist", "pigment"],
  ]) {
    const label = entries.find(({ node }) => node.id === id);
    assert.ok(
      entries.indexOf(label) > entries.indexOf(shade),
      `${id} paints over the fade`,
    );
    assert.equal(label.node.text.toLowerCase().replace(/[\s.]/g, ""), content);
    assert.ok(
      inside(coverBounds, transformBounds(label.world.transform, label.world)),
      `${id} is on the cover`,
    );
  }
  const play = findNode(scene, "album-play");
  assert.equal(play.type, "frame");
  assert.deepEqual(play.fill, {
    type: "solid",
    color: { r: 1, g: 1, b: 1, a: 1 },
  });
  assert.equal(play.cornerRadius, 16);
  assert.deepEqual(
    play.children.map((node) => node.id),
    ["album-play-icon", "album-play-label"],
  );
  assert.equal(play.children[0].iconId, "play");
  assert.equal(play.children[1].text, "Play");
  const button = worldBounds(play.id);
  assert.ok(inside(coverBounds, button));
  assert.equal(
    button.x + button.width / 2,
    coverBounds.x + coverBounds.width / 2,
  );
  assert.ok(
    worldBounds("album-title").y < worldBounds("album-artist").y &&
      worldBounds("album-artist").y < button.y,
  );
  assert.equal(findNode(scene, "playback-artist").text, "pigment");
  assert.ok(!findNode(scene, "album-edition"));
  assert.ok(
    resolveScene(scene).every(
      ({ node }) =>
        node.type !== "text" ||
        !/^(prism|a little space to slow down|easier afternoons\.?)$/i.test(
          node.text,
        ),
    ),
    "the introductory header is removed",
  );
});

test("editable glass circles sit above the artwork and extend across the page edge", () => {
  const [page, title, edge, play] = scene.children;
  assert.deepEqual(
    [title.id, edge.id, play.id],
    ["album-title-lens", "album-edge-lens", "album-play-lens"],
  );
  for (const lens of [title, edge, play]) {
    assert.equal(lens.type, "rect");
    assert.equal(lens.fill.type, "liquid-glass");
    assert.equal(lens.width, lens.height);
    assert.equal(lens.cornerRadius, lens.width / 2);
  }
  const titleLens = worldBounds(title.id),
    playLens = worldBounds(play.id),
    edgeLens = worldBounds(edge.id);
  assert.ok(intersectRects(titleLens, worldBounds("album-title")));
  assert.ok(intersectRects(playLens, worldBounds("album-play")));
  assert.ok(intersectRects(playLens, titleLens));
  const outsidePage = {
    x: page.x + page.width + 12,
    y: edgeLens.y + edgeLens.height / 2,
  };
  assert.equal(pickNode(scene.children, outsidePage)?.id, edge.id);
});

test("a two-line album note fits between the cover and first track", () => {
  const note = findNode(scene, "album-description");
  assert.equal(note.type, "text");
  assert.equal(note.sizing, "auto-width");
  const lines = note.text.split("\n");
  assert.equal(lines.length, 2);
  assert.ok(lines.every((line) => line.trim()));
  const bounds = labelBounds(note),
    artwork = worldBounds("album-artwork");
  assert.ok(inside(worldBounds("album-page"), bounds));
  assert.ok(bounds.y > artwork.y + artwork.height);
  assert.ok(bounds.y + bounds.height < worldBounds("track-1-title").y);
});

test("the cover has a round glass back button and a glass share and more toolbar", () => {
  const back = worldBounds("album-back"),
    actions = worldBounds("album-actions"),
    cover = worldBounds("album-artwork");
  assert.ok(inside(cover, back) && inside(cover, actions));
  assert.ok(
    back.x + back.width < cover.width / 2 && actions.x > cover.width / 2,
  );
  assert.ok(
    Math.max(back.y + back.height, actions.y + actions.height) <
      worldBounds("album-title").y,
  );
  for (const [id, icons] of [
    ["album-back", ["back"]],
    ["album-actions", ["share", "more"]],
  ]) {
    const control = findNode(scene, id);
    assert.equal(control.fill.lens.frost, 2);
    if (id === "album-back") assert.equal(control.width, control.height);
    else assert.ok(control.width > control.height);
    assert.deepEqual(
      control.children.map((node) => node.iconId),
      icons,
    );
  }
});

test("the track list continues behind and below the floating player", () => {
  assert.ok(EXAMPLE_SCENE_BOUNDS.height > EXAMPLE_SCENE_BOUNDS.width);
  const artwork = worldBounds("album-artwork"),
    playlist = worldBounds("track-list");
  const player = worldBounds("glass-player"),
    page = worldBounds("album-page");
  assert.ok(playlist.y >= artwork.y + artwork.height);
  assert.ok(
    playlist.x < artwork.x + artwork.width &&
      artwork.x < playlist.x + playlist.width,
  );
  const tracks = findNode(scene, "track-list");
  const items = resolveScene({ ...scene, children: tracks.children }).map(
    ({ node }) => node,
  );
  assert.ok(
    !items.some((node) => node.type === "rect"),
    "rows have neither highlights nor dividers",
  );
  const titles = items.filter((node) => /^track-\d+-title$/.test(node.id));
  assert.equal(titles.length, 8);
  assert.ok(
    titles.some((title) => {
      const overlap = intersectRects(player, labelBounds(title));
      return (
        overlap &&
        overlap.width >= title.fontSize &&
        overlap.height >= title.fontSize / 2
      );
    }),
    "a track title is visible through the player glass",
  );
  const last = labelBounds(titles.at(-1));
  const visibleLast = intersectRects(last, page);
  assert.ok(
    visibleLast &&
      visibleLast.height >= last.height / 2 &&
      visibleLast.height < last.height,
    "the bottom edge of the page crops part of the last title",
  );
  assert.ok(
    last.y >= player.y + player.height,
    "the last title peeks out below the player",
  );
  let previousBottom = playlist.y;
  for (let track = 1; track <= titles.length; track++) {
    const row = items.filter((node) => node.id.startsWith(`track-${track}-`));
    const title = row.find((node) => node.id.endsWith("-title"));
    const duration = row.find((node) => node.id.endsWith("-duration"));
    assert.ok(title?.type === "text" && title.text.trim());
    assert.ok(duration?.type === "text" && /^\d+:\d{2}$/.test(duration.text));
    const number = row.find((node) => node.id.endsWith("-number"));
    const isPlaying = title.text === findNode(scene, "playback-title").text;
    assert.equal(
      row.some((node) => node.type === "icon" && node.iconId === "more"),
      isPlaying,
    );
    assert.equal(number?.text, isPlaying ? undefined : String(track));
    for (const label of row.filter((node) => node.type === "text")) {
      assert.equal(label.fontSize, title.fontSize);
      assert.equal(worldBounds(label.id).y, worldBounds(title.id).y);
    }
    const labels = row
      .filter((node) => node.type === "text")
      .map((node) => {
        const bounds = worldBounds(node.id);
        return { ...bounds, height: Math.max(bounds.height, node.fontSize) };
      });
    assert.ok(
      labels.every(
        (label) => inside(playlist, label) && label.y >= previousBottom,
      ),
    );
    previousBottom = Math.max(...labels.map((label) => label.y + label.height));
  }
});

test("Home and Search flank the floating player with balanced gaps and page insets", () => {
  const page = worldBounds("album-page"),
    player = worldBounds("glass-player");
  const home = worldBounds("album-home"),
    search = worldBounds("album-search");
  assert.equal(home.x - page.x, 10);
  assert.equal(page.x + page.width - (search.x + search.width), 10);
  assert.equal(page.y + page.height - (player.y + player.height), 10);
  assert.equal(player.x - (home.x + home.width), 8);
  assert.equal(search.x - (player.x + player.width), 8);
  for (const iconId of ["home", "search"]) {
    const control = findNode(scene, `album-${iconId}`),
      bounds = worldBounds(control.id);
    assert.equal(bounds.y, player.y);
    assert.equal(bounds.height, player.height);
    assert.equal(bounds.width, bounds.height);
    assert.equal(control.children.length, 1);
    const [icon] = control.children;
    assert.equal(icon.type, "icon");
    assert.equal(icon.iconId, iconId);
    const placed = worldBounds(icon.id);
    assert.equal(placed.x + placed.width / 2, bounds.x + bounds.width / 2);
    assert.equal(placed.y + placed.height / 2, bounds.y + bounds.height / 2);
  }
});

test("the playback bar matches the corner toolbars and fits its compact controls between the rounded ends", () => {
  const bar = worldBounds("glass-player");
  for (const id of [
    "album-back",
    "album-actions",
    "album-home",
    "glass-player",
    "album-search",
  ]) {
    const control = findNode(scene, id);
    assert.equal(control.type, "frame", id);
    assert.equal(control.height, bar.height, id);
    assert.equal(control.cornerRadius, bar.height / 2, id);
    assert.equal(control.fill.type, "liquid-glass", id);
    assert.equal(control.stroke, undefined, id);
    assert.deepEqual(
      control.dropShadow,
      {
        offsetX: 0,
        offsetY: 3,
        blur: 8,
        color: { r: 4 / 255, g: 9 / 255, b: 12 / 255, a: 0.32 },
      },
      id,
    );
  }

  const thumbnail = worldBounds("playback-thumbnail"),
    pause = worldBounds("pause-track");
  for (const control of [thumbnail, pause]) {
    assert.ok(inside(bar, control));
    assert.ok(
      control.y > bar.y && control.y + control.height < bar.y + bar.height,
    );
  }
  assert.ok(pause.height < thumbnail.height);
  const title = findNode(scene, "playback-title"),
    artist = findNode(scene, "playback-artist");
  assert.ok(
    artist.fontSize < title.fontSize &&
      title.fontSize < findNode(scene, "track-1-title").fontSize,
  );
  for (const label of [title, artist]) {
    const bounds = labelBounds(label);
    assert.ok(inside(bar, bounds), label.id);
    assert.ok(
      thumbnail.x + thumbnail.width < bounds.x &&
        bounds.x + bounds.width < pause.x,
      label.id,
    );
  }
  assert.ok(
    worldBounds(title.id).y + title.fontSize <= worldBounds(artist.id).y,
  );
});

test("untinted glass samples the finished artwork while its editable playback controls stay above it", () => {
  const ids = entries.map(({ node }) => node.id);
  const playback = findNode(scene, "glass-player");
  assert.deepEqual(playback.fill.color, { r: 1, g: 1, b: 1, a: 1 });
  assert.equal(playback.fill.lens.frost, 4);
  const glassIndex = ids.indexOf(playback.id);
  for (const id of [
    "album-title",
    "album-artwork",
    ...ids.filter((id) => /^track-\d+-title$/.test(id)),
  ]) {
    const index = ids.indexOf(id);
    assert.ok(
      index >= 0 && index < glassIndex,
      `${id} is available in the backdrop`,
    );
  }
  const controls = playback.children;
  assert.deepEqual(
    controls.map((node) => node.id),
    ["playback-thumbnail", "playback-labels", "pause-track"],
  );
  assert.deepEqual(controls[0].fill, {
    type: "image",
    assetId: AFTERGLOW_COVER_ID,
  });
  assert.equal(controls[0].cornerRadius, 4);
  assert.deepEqual(
    controls[1].children.flatMap((row) => row.children.map(({ id }) => id)),
    ["playback-title", "playback-artist"],
  );
  assert.equal(controls[1].clipContent, true);
  assert.equal(controls[1].layoutFill, true);
  assert.equal(controls[2].iconId, "pause");
  const barBounds = worldBounds(playback.id);
  const [page] = scene.children;
  assert.equal(
    pickNode(page.children, {
      x: barBounds.x + barBounds.width / 2,
      y: barBounds.y + barBounds.height / 2,
    })?.id,
    "album-footer",
    "the controls are picked before the content underneath",
  );
});

test("narrowing the page shrinks the playback labels while keeping its two controls fixed", () => {
  const [page] = scene.children;
  const playback = findNode(scene, "glass-player");
  const reduction = 64;
  const resized = reflowScene(
    replaceWorldNodes(scene, [{ ...page, width: page.width - reduction }]),
  );
  const [thumbnail, labels, pause] = findNode(resized, playback.id).children;
  assert.equal(thumbnail, playback.children[0]);
  assert.equal(labels.width, playback.children[1].width - reduction);
  assert.equal(labels.transform.tx, playback.children[1].transform.tx);
  assert.equal(pause.width, playback.children[2].width);
  assert.equal(
    pause.transform.tx,
    playback.children[2].transform.tx - reduction,
  );
  assert.equal(
    reflowScene(resized),
    resized,
    "the same stack layout is stable across frames",
  );
});

test("resizing Afterglow reflows the full-bleed cover, track columns and pinned controls", () => {
  const [page] = scene.children;
  for (const [width, height] of [
    [260, 590],
    [420, 740],
  ]) {
    const resized = reflowScene(
      replaceWorldNodes(scene, [{ ...page, width, height }]),
    );
    const entries = resolveScene(resized);
    const bounds = (id) => worldBounds(id, entries);
    assert.equal(bounds("album-artwork").width, width);
    assert.equal(bounds("album-note").width, width);
    assert.equal(bounds("album-back").x, 12);
    const actions = bounds("album-actions");
    assert.equal(actions.x + actions.width, width - 12);
    for (const id of [
      "album-title",
      "album-artist",
      "album-meta",
      "album-play",
    ]) {
      const item = bounds(id);
      assert.equal(item.x + item.width / 2, width / 2, id);
    }
    const row = bounds("track-1-row"),
      next = bounds("track-2-row");
    assert.equal(row.width, width - 32);
    assert.equal(next.y, row.y + row.height);
    const title = bounds("track-1-title-cell"),
      time = bounds("track-1-time-cell");
    assert.equal(time.x + time.width, row.x + row.width - 8);
    assert.equal(time.x - (title.x + title.width), 13);
    const footer = bounds("album-footer"),
      search = bounds("album-search");
    assert.equal(footer.width, width);
    assert.equal(footer.y + footer.height, height);
    assert.equal(search.x + search.width, width - 10);
    assert.equal(bounds("glass-player").width, width - 100);
    assert.equal(reflowScene(resized), resized);
  }
});

test("moving the glass player carries its sharp controls without moving the UI behind it", () => {
  const footer = findNode(scene, "album-footer");
  const free = { ...footer, layout: undefined };
  const movable = replaceWorldNodes(scene, [free]);
  const initial = structuredClone(movable);
  const before = resolveScene(movable);
  const playback = before.find(({ node }) => node.id === "glass-player");
  const delta = { x: -12, y: -120 };
  const moved = reflowScene(
    replaceWorldNodes(movable, [translateNode(playback.world, delta)]),
  );
  const after = new Map(
    resolveScene(moved).map(({ node, world }) => [node.id, world]),
  );
  const descendants = new Set(
    resolveScene({ ...scene, children: [playback.node] }).map(
      ({ node }) => node.id,
    ),
  );
  for (const { node, world } of before) {
    const expected = descendants.has(node.id)
      ? {
          ...world,
          transform: compose(
            translation(delta.x, delta.y),
            world.transform ?? IDENTITY,
          ),
        }
      : world;
    assert.deepEqual(
      getRectCorners(after.get(node.id)),
      getRectCorners(expected),
      node.id,
    );
  }
  assert.deepEqual(
    movable,
    initial,
    "moving a frame preserves the reset source scene",
  );
});
