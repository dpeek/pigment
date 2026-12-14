import test from "node:test";
import assert from "node:assert/strict";
import { compose, rotation, translation } from "../src/core/geometry.ts";
import {
  createRectNode,
  duplicateRectNode,
  getDrawBounds,
} from "../src/editor/creation.ts";
import { getNodeMetrics, getRectCorners } from "../src/editor/geometry.ts";

test("drawing normalizes all four drag directions without moving the starting corner", () => {
  const start = Object.freeze({ x: 100, y: 100 });
  for (const [end, expected] of [
    [
      { x: 160, y: 140 },
      { x: 100, y: 100, width: 60, height: 40 },
    ],
    [
      { x: 40, y: 140 },
      { x: 40, y: 100, width: 60, height: 40 },
    ],
    [
      { x: 160, y: 60 },
      { x: 100, y: 60, width: 60, height: 40 },
    ],
    [
      { x: 40, y: 60 },
      { x: 40, y: 60, width: 60, height: 40 },
    ],
  ])
    assert.deepEqual(getDrawBounds(start, Object.freeze(end)), expected);
  assert.deepEqual(getDrawBounds(start, start), {
    x: 100,
    y: 100,
    width: 0,
    height: 0,
  });
  assert.deepEqual(getDrawBounds(start, { x: 100.5, y: 102 }), {
    x: 100,
    y: 100,
    width: 0.5,
    height: 2,
  });
});

test("square drawing expands the shorter axis in its drag direction, including axis-aligned drags", () => {
  const start = { x: 100, y: 100 };
  for (const [end, expected] of [
    [
      { x: 160, y: 140 },
      { x: 100, y: 100, width: 60, height: 60 },
    ],
    [
      { x: 60, y: 160 },
      { x: 40, y: 100, width: 60, height: 60 },
    ],
    [
      { x: 160, y: 60 },
      { x: 100, y: 40, width: 60, height: 60 },
    ],
    [
      { x: 60, y: 40 },
      { x: 40, y: 40, width: 60, height: 60 },
    ],
    [
      { x: 40, y: 100 },
      { x: 40, y: 100, width: 60, height: 60 },
    ],
    [
      { x: 100, y: 40 },
      { x: 100, y: 40, width: 60, height: 60 },
    ],
  ])
    assert.deepEqual(getDrawBounds(start, end, true), expected);
  assert.deepEqual(getDrawBounds(start, start, true), {
    x: 100,
    y: 100,
    width: 0,
    height: 0,
  });
});

test("new rectangles copy their bounds and own their paint data", () => {
  const bounds = Object.freeze({ x: 10, y: 20, width: 100, height: 60 });
  const first = createRectNode("first", bounds);
  const second = createRectNode("second", bounds);
  assert.equal(first.type, "rect");
  assert.equal(first.id, "first");
  for (const key of Object.keys(bounds)) assert.equal(first[key], bounds[key]);
  assert.equal(first.transform, undefined);
  assert.ok(first.fill.color.a > 0);
  second.fill.color.r = 0;
  assert.notEqual(first.fill.color.r, second.fill.color.r);
});

test("duplicates preserve geometry and styles, own nested data, and move 20 scene pixels even when rotated", () => {
  const original = {
    type: "rect",
    id: "original",
    x: 10,
    y: 20,
    width: 100,
    height: 60,
    cornerRadius: 14,
    transform: compose(translation(250, 80), rotation(Math.PI / 3)),
    fill: {
      type: "linear-gradient",
      start: { x: 0, y: 0 },
      end: { x: 100, y: 60 },
      colors: [
        { r: 1, g: 0, b: 0, a: 1 },
        { r: 0, g: 0, b: 1, a: 0.5 },
      ],
    },
    stroke: {
      width: 3,
      paint: { type: "solid", color: { r: 1, g: 1, b: 1, a: 0.8 } },
    },
  };
  const snapshot = structuredClone(original);
  const copy = duplicateRectNode(original, "copy");
  assert.equal(copy.id, "copy");
  for (const key of ["x", "y", "width", "height", "cornerRadius"])
    assert.equal(copy[key], original[key]);
  assert.deepEqual(copy.fill, original.fill);
  assert.deepEqual(copy.stroke, original.stroke);
  assert.notEqual(copy.transform, original.transform);
  assert.deepEqual(getNodeMetrics(copy), getNodeMetrics(original));
  const before = getRectCorners(original);
  const after = getRectCorners(copy);
  for (const corner of ["nw", "ne", "se", "sw"]) {
    assert.ok(Math.abs(after[corner].x - before[corner].x - 20) < 1e-9);
    assert.ok(Math.abs(after[corner].y - before[corner].y - 20) < 1e-9);
  }
  copy.fill.start.x = 25;
  copy.fill.colors[0].r = 0;
  copy.stroke.paint.color.a = 0;
  assert.deepEqual(original, snapshot);

  const outline = {
    type: "rect",
    id: "outline",
    x: 0,
    y: 0,
    width: 80,
    height: 40,
  };
  const outlineCopy = duplicateRectNode(outline, "outline-copy");
  assert.equal("fill" in outlineCopy, false);
  assert.equal("stroke" in outlineCopy, false);
  assert.deepEqual(getRectCorners(outlineCopy).nw, { x: 20, y: 20 });
});
