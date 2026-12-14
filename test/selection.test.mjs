import test from "node:test";
import assert from "node:assert/strict";
import {
  compose,
  rotation,
  scaling,
  translation,
} from "../src/core/geometry.ts";
import { screenToWorld, worldToScreen } from "../src/core/camera.ts";
import {
  getSelectionBounds,
  selectNodesInMarquee,
} from "../src/editor/selection.ts";

const rect = {
  type: "rect",
  id: "first",
  x: -20,
  y: -10,
  width: 40,
  height: 20,
};

function close(actual, expected) {
  for (const key of Object.keys(expected))
    assert.ok(
      Math.abs(actual[key] - expected[key]) < 1e-9,
      `${key}: expected ${expected[key]}, got ${actual[key]}`,
    );
}

test("selection bounds combine transformed logical corners without paint or padding", () => {
  const rotated = {
    ...rect,
    id: "rotated",
    transform: compose(translation(80, 30), rotation(Math.PI / 2)),
  };
  close(getSelectionBounds([rect, rotated]), {
    x: -20,
    y: -10,
    width: 110,
    height: 60,
  });
  close(getSelectionBounds([rotated]), { x: 70, y: 10, width: 20, height: 40 });
  assert.equal(getSelectionBounds([]), undefined);
});

test("marquee selects partial intersections and unpainted interiors in painter order", () => {
  const overlapping = {
    ...rect,
    id: "last",
    x: 10,
    cornerRadius: 10,
    stroke: {
      width: 3,
      paint: { type: "solid", color: { r: 1, g: 1, b: 1, a: 0 } },
    },
  };
  const distant = { ...rect, id: "distant", x: 200 };
  assert.deepEqual(
    selectNodesInMarquee([rect, distant, overlapping], {
      x: 15,
      y: -2,
      width: 10,
      height: 4,
    }),
    ["first", "last"],
  );
  assert.deepEqual(
    selectNodesInMarquee([rect], { x: -100, y: -3, width: 200, height: 6 }),
    ["first"],
    "crossing edges count even when neither rectangle contains any corner of the other",
  );
  assert.deepEqual(
    selectNodesInMarquee([rect], { x: 20, y: -2, width: 4, height: 4 }),
    [],
    "edge contact alone has no area",
  );
});

test("rotated, sheared and reflected shapes reject empty corners of their world bounding box", () => {
  const diamond = {
    ...rect,
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    transform: compose(translation(200, 100), rotation(Math.PI / 4)),
  };
  assert.deepEqual(
    selectNodesInMarquee([diamond], { x: 132, y: 105, width: 12, height: 12 }),
    [],
  );
  assert.deepEqual(
    selectNodesInMarquee([diamond], { x: 195, y: 165, width: 10, height: 10 }),
    ["first"],
  );
  for (const a of [1, -1]) {
    const shear = {
      ...rect,
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      transform: { a, b: 0, c: 1, d: 1, tx: a === 1 ? 0 : 100, ty: 0 },
    };
    assert.deepEqual(
      selectNodesInMarquee([shear], { x: 5, y: 85, width: 5, height: 5 }),
      [],
    );
    assert.deepEqual(
      selectNodesInMarquee([shear], { x: 95, y: 45, width: 10, height: 10 }),
      ["first"],
    );
  }
});

test("empty, singular and nonfinite geometry cannot enter marquee results", () => {
  const invalidNodes = [
    { ...rect, width: 0 },
    { ...rect, height: -1 },
    { ...rect, x: NaN },
    { ...rect, transform: scaling(0, 1) },
    { ...rect, transform: { a: 1, b: 2, c: 2, d: 4, tx: 0, ty: 0 } },
    { ...rect, transform: translation(Infinity, 0) },
  ];
  assert.deepEqual(
    selectNodesInMarquee(invalidNodes, {
      x: -100,
      y: -100,
      width: 200,
      height: 200,
    }),
    [],
  );
  assert.equal(getSelectionBounds(invalidNodes), undefined);
  for (const invalid of [
    { width: 0 },
    { height: 0 },
    { width: -1 },
    { x: NaN },
    { height: Infinity },
  ])
    assert.deepEqual(
      selectNodesInMarquee([rect], {
        x: -100,
        y: -100,
        width: 200,
        height: 200,
        ...invalid,
      }),
      [],
    );
});

test("marquee selection intersects the common visible area of transformed frame clips and children", () => {
  const transform = compose(translation(300, 120), scaling(-1, 2));
  const clip = {
    type: "frame",
    id: "clip",
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    transform,
    cornerRadius: 50,
    clipContent: true,
    children: [],
  };
  const child = { ...rect, x: 0, y: 0, width: 100, height: 100, transform };
  const corner = { x: 292, y: 121, width: 7, height: 6 };
  assert.deepEqual(selectNodesInMarquee([clip], corner), []);
  assert.deepEqual(selectNodesInMarquee([child], corner, [clip]), []);
  assert.deepEqual(selectNodesInMarquee([child], corner), [child.id]);
  const band = { x: 195, y: 216, width: 115, height: 8 };
  assert.deepEqual(selectNodesInMarquee([child], band, [clip]), [child.id]);
  const rightHalf = { ...clip, x: 50, width: 50, cornerRadius: 0 };
  const leftChild = { ...child, width: 40 };
  assert.deepEqual(
    selectNodesInMarquee([leftChild], band, [clip, rightHalf]),
    [],
    "overlapping the marquee and each clip separately does not imply a shared intersection",
  );
});

test("selection uses document coordinates through camera changes and leaves all inputs untouched", () => {
  const nodes = Object.freeze([
    Object.freeze({ ...rect, transform: Object.freeze(translation(15, -25)) }),
  ]);
  const bounds = Object.freeze({ x: -3, y: -30, width: 8, height: 8 });
  const before = structuredClone({ nodes, bounds });
  const result = selectNodesInMarquee(nodes, bounds);
  assert.deepEqual(result, ["first"]);
  for (const camera of [
    { x: 0, y: 0, zoom: 1 },
    { x: -300, y: 800, zoom: 4 },
    { x: 12, y: -8, zoom: 0.25 },
  ]) {
    const a = screenToWorld(camera, worldToScreen(camera, bounds));
    const b = screenToWorld(
      camera,
      worldToScreen(camera, {
        x: bounds.x + bounds.width,
        y: bounds.y + bounds.height,
      }),
    );
    assert.deepEqual(
      selectNodesInMarquee(nodes, {
        ...a,
        width: b.x - a.x,
        height: b.y - a.y,
      }),
      result,
    );
  }
  getSelectionBounds(nodes);
  assert.deepEqual({ nodes, bounds }, before);
});
