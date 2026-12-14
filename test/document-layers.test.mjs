import test from "node:test";
import assert from "node:assert/strict";
import {
  compose,
  rotation,
  transformBounds,
  translation,
} from "../src/core/geometry.ts";
import { cameraTransform } from "../src/core/camera.ts";
import { reflowScene } from "../src/frame-layout.ts";

const { documentLayers } = await import("../src/renderer.ts");

const fill = { type: "solid", color: { r: 1, g: 0.4, b: 0.2, a: 1 } };
const rect = (id, transform) => ({
  type: "rect",
  id,
  x: 0,
  y: 0,
  width: 20,
  height: 30,
  fill,
  transform,
});
const frame = (id, children, transform) => ({
  type: "frame",
  id,
  x: 0,
  y: 0,
  width: 1,
  height: 1,
  children,
  transform,
});

test("nested frame leaves render in painter order using parent and camera transforms", () => {
  const parent = { a: 0, b: 1, c: -1, d: 0, tx: 200, ty: 30 };
  const nested = translation(40, 50);
  const own = translation(2, 3);
  const icon = {
    type: "icon",
    id: "icon",
    x: 0,
    y: 0,
    width: 24,
    height: 24,
    iconId: "select",
    fill,
  };
  const scene = {
    background: fill,
    children: [
      rect("back"),
      frame(
        "parent",
        [
          rect("inside", own),
          frame("nested", [icon], nested),
          rect("front-inside"),
        ],
        parent,
      ),
      rect("front"),
    ],
  };
  const before = structuredClone(scene);
  const camera = { x: 10, y: 20, zoom: 2 };
  const layers = documentLayers(scene, camera, 800, 600);
  assert.deepEqual(
    layers.map((layer) => layer.rectangles.map(({ id }) => id)),
    [
      ["background", "back", "inside"],
      ["front-inside", "front"],
    ],
  );
  assert.deepEqual(
    layers[0].rectangles[2].transform,
    compose(cameraTransform(camera), compose(parent, own)),
  );
  assert.deepEqual(
    layers[0].icons[0].transform,
    compose(cameraTransform(camera), compose(parent, nested)),
  );
  assert.deepEqual(
    layers[1].rectangles[0].transform,
    compose(cameraTransform(camera), parent),
  );
  assert.equal(
    layers[0].icons.length,
    1,
    "children extending beyond a frame are not clipped",
  );
  assert.deepEqual(
    scene,
    before,
    "render preparation leaves the document unchanged",
  );
});

test("unstyled frame bounds never produce painted rectangles and icon culling uses the resolved transform", () => {
  const icon = {
    type: "icon",
    id: "icon",
    x: 0,
    y: 0,
    width: 24,
    height: 24,
    iconId: "select",
    fill,
  };
  const scene = {
    background: fill,
    children: [
      frame("offscreen", [icon], translation(10000, 0)),
      frame("empty", [], translation(10, 20)),
    ],
  };
  const layers = documentLayers(scene, { x: 0, y: 0, zoom: 1 }, 800, 600);
  assert.deepEqual(
    layers.flatMap((layer) => layer.rectangles.map(({ id }) => id)),
    ["background"],
  );
  assert.equal(layers.flatMap((layer) => layer.icons).length, 0);
});

test("clip boundaries split adjacent rectangle batches and empty clips skip their descendants", () => {
  const clipped = (id, children, transform) => ({
    ...frame(id, children, transform),
    clipContent: true,
  });
  const outer = clipped("outer", [
    rect("inside"),
    clipped("inner", [rect("nested")]),
    rect("after-inner"),
  ]);
  const scene = {
    background: fill,
    children: [
      outer,
      clipped("offscreen", [rect("hidden")], translation(1000, 1000)),
      { ...clipped("empty", [rect("also-hidden")]), width: 0 },
      rect("outside"),
    ],
  };
  const layers = documentLayers(scene, { x: 0, y: 0, zoom: 1 }, 100, 100);
  assert.deepEqual(
    layers.map((layer) => [
      layer.rectangles.map((node) => node.id),
      layer.clipFrames.map((node) => node.id),
    ]),
    [
      [["background"], []],
      [["inside"], ["outer"]],
      [["nested"], ["outer", "inner"]],
      [["after-inner"], ["outer"]],
      [["outside"], []],
    ],
  );
});

test("rendering an authored stack positions its children before applying frame and camera transforms", () => {
  const stack = {
    ...frame(
      "stack",
      [
        rect("fixed"),
        { ...rect("fill", rotation(Math.PI / 2)), layoutFill: true },
      ],
      translation(100, 80),
    ),
    width: 80,
    height: 100,
    layout: {
      direction: "column",
      align: "stretch",
      gap: 8,
      paddingX: 4,
      paddingY: 2,
    },
  };
  const scene = { background: fill, children: [stack] };
  const before = structuredClone(scene);
  const camera = { x: -20, y: 20, zoom: 2 };
  const drawn = documentLayers(scene, camera, 800, 600)
    .flatMap(({ rectangles }) => rectangles)
    .slice(1);
  assert.deepEqual(
    drawn.map((node) =>
      Object.values(transformBounds(node.transform, node)).map(Math.round),
    ),
    [
      [188, 184, 144, 60],
      [188, 260, 144, 116],
    ],
  );
  assert.deepEqual(scene, before);
});

test("Hug measures nested stacks inside out and shares their bounds with clipping and rendering", () => {
  const inner = {
    ...frame("inner", [
      { ...rect("fill"), layoutFill: true },
      rect("scaled", { a: 1, b: 0, c: 0, d: 0.5, tx: 0, ty: 0 }),
    ]),
    width: 120,
    height: 100,
    layoutFill: true,
    layout: { direction: "column", mainSize: "hug", paddingY: 3, gap: 4 },
  };
  const outer = {
    ...frame("outer", [inner, rect("bottom")], translation(100, 80)),
    width: 180,
    height: 200,
    clipContent: true,
    fill,
    layout: {
      direction: "column",
      mainSize: "hug",
      align: "stretch",
      paddingX: 10,
      paddingY: 5,
      gap: 8,
    },
  };
  const scene = { background: fill, children: [outer] };
  const resolved = reflowScene(scene);
  const [card] = resolved.children;
  assert.deepEqual([card.width, card.height], [180, 103]);
  assert.equal(card.transform, outer.transform);
  const [nested, bottom] = card.children;
  assert.deepEqual([nested.width, nested.height], [160, 55]);
  assert.equal(
    nested.children[0].height,
    30,
    "Fill contributes its existing size on the hugged axis",
  );
  assert.equal(bottom.transform.ty, 68);
  assert.equal(reflowScene(resolved), resolved);
  assert.equal(scene.children[0].height, 200);
  const painted = documentLayers(scene, { x: 0, y: 0, zoom: 1 }, 800, 600);
  const drawing = painted.find(({ clipFrames }) =>
    clipFrames.some(({ id }) => id === card.id),
  );
  assert.equal(drawing.clipFrames[0].height, card.height);
  assert.equal(
    drawing.rectangles.find(({ id }) => id === "bottom").transform.ty,
    148,
  );
});

test("a row hugs width including gaps and padding and honors a nested column’s hugged height", () => {
  const inner = {
    ...frame("inner", [rect("item")]),
    width: 40,
    height: 110,
    layout: { direction: "column", mainSize: "hug" },
  };
  const row = {
    ...frame("row", [inner, rect("last")]),
    width: 200,
    height: 80,
    layout: {
      direction: "row",
      mainSize: "hug",
      align: "stretch",
      paddingX: 4,
      gap: 6,
    },
  };
  const [resolved] = reflowScene({
    background: fill,
    children: [row],
  }).children;
  assert.deepEqual([resolved.width, resolved.height], [74, 80]);
  assert.equal(resolved.children[0].height, 30);
  assert.equal(resolved.children[1].height, 80);
  const empty = { ...row, width: 0, children: [] };
  assert.equal(
    reflowScene({ background: fill, children: [empty] }).children[0].width,
    8,
  );
});

test("one bundled-font run supplies advances, source clusters and scene paths without browser metrics", async () => {
  const { readFile } = await import("node:fs/promises");
  const { loadGlyphFace } = await import("../src/core/glyph-run.ts");
  const bytes = await readFile(
    new URL("../public/fonts/pigment-sans-latin.woff2", import.meta.url),
  );
  const face = await loadGlyphFace(Uint8Array.from(bytes).buffer);
  const layout = (text) => face.layout(text, 14);
  const tight = layout("AV");
  const spaced = layout("AV ");
  assert.ok(tight.advance < layout("A").advance + layout("V").advance);
  assert.equal(spaced.advance, tight.advance + layout(" ").advance);
  assert.equal(spaced.glyphs.at(-1).drawing, undefined);
  assert.deepEqual(spaced.glyphs.slice(0, 2), tight.glyphs);
  const accented = layout("e\u0301g");
  assert.deepEqual(
    accented.glyphs.map((glyph) => glyph.cluster),
    [0, 2],
  );
  assert.ok(accented.glyphs[0].ink.y < 0);
  assert.ok(
    accented.glyphs[1].ink.y + accented.glyphs[1].ink.height >
      accented.capHeight,
  );
  assert.equal(
    accented.glyphs[0].drawing.graphic,
    layout("é").glyphs[0].drawing.graphic,
  );
  assert.equal(
    face.layout("é", 72).glyphs[0].drawing.graphic,
    accented.glyphs[0].drawing.graphic,
  );
  for (const [text, missing] of [
    ["A🌏", "🌏"],
    ["A\nV", "\n"],
    ["\t", "\t"],
    ["A\u200eV", "\u200e"],
  ]) {
    assert.deepEqual(
      layout(text)
        .glyphs.filter((glyph) => glyph.missing)
        .map((glyph) => glyph.missing),
      [missing],
    );
  }
  assert.equal(layout("").advance, 0);
  const node = {
    type: "text",
    id: "sample",
    text: "AV ",
    x: 10,
    y: 20,
    fontSize: 14,
    width: spaced.advance,
    height: spaced.capHeight,
    fill,
  };
  const runs = new Map([[node.id, spaced]]);
  const scene = { background: fill, children: [node] };
  const camera = { x: 0, y: 0, zoom: 1 };
  const [layer] = documentLayers(scene, camera, 100, 60, runs);
  assert.equal(layer.labels.length, 0);
  assert.deepEqual(
    layer.icons.map((icon) => icon.source.graphic),
    tight.glyphs.map((glyph) => glyph.drawing.graphic),
  );
  assert.equal(layer.icons[0].x, node.x + spaced.glyphs[0].drawing.x);
  assert.equal(layer.icons[0].y, node.y + spaced.glyphs[0].drawing.y);
  const [offscreen] = documentLayers(
    scene,
    { ...camera, x: 200 },
    100,
    60,
    runs,
  );
  assert.equal(offscreen.icons.length, 0);
  const missing = layout("A🌏");
  const [marked] = documentLayers(
    {
      background: fill,
      children: [{ ...node, text: "A🌏", width: missing.advance }],
    },
    camera,
    100,
    60,
    new Map([[node.id, missing]]),
  );
  assert.equal(marked.labels.length, 0);
  assert.equal(
    marked.icons.at(-1).source.graphic,
    missing.glyphs.at(-1).drawing.graphic,
  );
});

test("editor text sizing and clipped document drawing use the same outline paragraph", async (t) => {
  const { readFile } = await import("node:fs/promises");
  const { loadGlyphFace } = await import("../src/core/glyph-run.ts");
  const { layoutOutlineText, setDocumentTextFaces, sizeTextNode } =
    await import("../src/text-layout.ts");
  const { hitTestNode } = await import("../src/editor/geometry.ts");
  const bytes = await readFile(
    new URL("../public/fonts/pigment-sans-latin.woff2", import.meta.url),
  );
  setDocumentTextFaces({
    "katagami-sans": await loadGlyphFace(Uint8Array.from(bytes).buffer),
  });
  t.after(() => setDocumentTextFaces(undefined));
  const node = {
    type: "text",
    id: "label",
    text: "office AV 🌏\nsecond line",
    x: 4,
    y: 6,
    fontSize: 20,
    lineHeight: 27,
    width: 65,
    height: 4,
    fill,
    transform: translation(2, 4),
  };
  const point = sizeTextNode({ ...node, sizing: "auto-width" });
  const wrapped = sizeTextNode({ ...node, sizing: "auto-height" });
  const fixed = sizeTextNode({ ...node, sizing: "fixed" });
  const paragraph = layoutOutlineText(fixed).paragraph;
  assert.equal(layoutOutlineText(point).paragraph.lines.length, 2);
  assert.equal(point.width, layoutOutlineText(point).paragraph.maxAdvance);
  assert.ok(paragraph.lines.length > 2);
  assert.deepEqual(
    [wrapped.width, wrapped.height, fixed.width, fixed.height],
    [65, paragraph.height, 65, 4],
  );
  assert.equal(paragraph.missingCount, 1);
  const visibleInk = paragraph.glyphs.at(-1).ink;
  assert.ok(visibleInk.y > fixed.height);
  assert.ok(
    hitTestNode(fixed, {
      x: fixed.x + 2 + visibleInk.x + visibleInk.width / 2,
      y: fixed.y + 4 + visibleInk.y + visibleInk.height / 2,
    }),
  );

  const outer = {
    ...frame("clip", [fixed], compose(translation(210, 120), rotation(0.3))),
    width: 120,
    height: 150,
    clipContent: true,
  };
  const camera = { x: -10, y: 20, zoom: 1.5 };
  const layers = documentLayers(
    { background: fill, children: [outer] },
    camera,
    800,
    600,
  );
  assert.ok(layers.every(({ labels }) => labels.length === 0));
  const layer = layers.find(({ clipFrames }) => clipFrames.length);
  assert.deepEqual(
    layer.clipFrames.map(({ id }) => id),
    ["clip"],
  );
  assert.deepEqual(
    layer.icons.map(({ source }) => source.graphic),
    paragraph.glyphs.flatMap(({ drawing }) =>
      drawing ? [drawing.graphic] : [],
    ),
  );
  assert.deepEqual(
    layer.icons[0].transform,
    compose(cameraTransform(camera), compose(outer.transform, fixed.transform)),
  );
});
