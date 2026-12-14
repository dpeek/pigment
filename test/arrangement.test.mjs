import test from "node:test";
import assert from "node:assert/strict";
import {
  compose,
  rotation,
  scaling,
  translation,
} from "../src/core/geometry.ts";
import { arrangeNodes } from "../src/editor/arrangement.ts";
import { getRectCorners } from "../src/editor/geometry.ts";
import { getSelectionBounds } from "../src/editor/selection.ts";

const rect = (id, x, y, width, height) => ({
  type: "rect",
  id,
  x,
  y,
  width,
  height,
});
const actions = [
  "align-left",
  "align-center-x",
  "align-right",
  "align-top",
  "align-center-y",
  "align-bottom",
  "distribute-x",
  "distribute-y",
];
const close = (actual, expected) =>
  assert.ok(
    Math.abs(actual - expected) < 1e-8,
    `expected ${expected}, got ${actual}`,
  );
const bounds = (nodes) => nodes.map((node) => getSelectionBounds([node]));

function assertTranslationOnly(before, after, axis) {
  assert.deepEqual(
    after.map((node) => node.id),
    before.map((node) => node.id),
  );
  for (let index = 0; index < before.length; index++) {
    const a = before[index],
      b = after[index];
    for (const key of [
      "x",
      "y",
      "width",
      "height",
      "cornerRadius",
      "fill",
      "stroke",
      "fillAlternate",
      "strokeAlternate",
    ]) {
      assert.equal(b[key], a[key], `${key} remains unchanged`);
    }
    const originalCorners = getRectCorners(a),
      nextCorners = getRectCorners(b);
    const dx = nextCorners.nw.x - originalCorners.nw.x,
      dy = nextCorners.nw.y - originalCorners.nw.y;
    close(axis === "x" ? dy : dx, 0);
    for (const corner of ["nw", "ne", "se", "sw"]) {
      close(nextCorners[corner].x - originalCorners[corner].x, dx);
      close(nextCorners[corner].y - originalCorners[corner].y, dy);
    }
  }
}

test("all six alignments use selection edges and centers, preserving rotated geometry and paint", () => {
  const paint = { type: "solid", color: { r: 1, g: 0.5, b: 0, a: 1 } };
  const nodes = [
    {
      ...rect("rotated", 4, -8, 60, 30),
      transform: compose(translation(20, 50), rotation(Math.PI / 6)),
      cornerRadius: 7,
      fill: paint,
    },
    {
      ...rect("reflected", 0, 0, 35, 55),
      transform: compose(translation(-70, -40), scaling(-1, 2)),
      stroke: { width: 5, paint },
    },
    rect("plain", 200, 90, 20, 40),
  ];
  const selection = getSelectionBounds(nodes);
  for (const [action, axis, size, factor] of [
    ["align-left", "x", "width", 0],
    ["align-center-x", "x", "width", 0.5],
    ["align-right", "x", "width", 1],
    ["align-top", "y", "height", 0],
    ["align-center-y", "y", "height", 0.5],
    ["align-bottom", "y", "height", 1],
  ]) {
    const next = arrangeNodes(nodes, action);
    for (const box of bounds(next))
      close(
        box[axis] + box[size] * factor,
        selection[axis] + selection[size] * factor,
      );
    assertTranslationOnly(nodes, next, axis);
    assert.ok(
      arrangeNodes(next, action).every((node, index) => node === next[index]),
      "repeated alignment is a no-op",
    );
  }
});

test("distribution gives heterogeneous bounds equal gaps with fixed endpoints and painter order", () => {
  for (const axis of ["x", "y"]) {
    const nodes =
      axis === "x"
        ? [
            rect("middle", 30, 40, 40, 25),
            rect("last", 200, -10, 30, 30),
            rect("first", -40, 20, 20, 15),
          ]
        : [
            rect("middle", 40, 30, 25, 40),
            rect("last", -10, 200, 30, 30),
            rect("first", 20, -40, 15, 20),
          ];
    const next = arrangeNodes(nodes, `distribute-${axis}`);
    const boxes = bounds(next),
      size = axis === "x" ? "width" : "height";
    close(boxes[0][axis], 70);
    close(boxes[0][axis] - boxes[2][axis] - boxes[2][size], 90);
    close(boxes[1][axis] - boxes[0][axis] - boxes[0][size], 90);
    assert.equal(next[1], nodes[1]);
    assert.equal(next[2], nodes[2]);
    assertTranslationOnly(nodes, next, axis);
    assert.ok(
      arrangeNodes(next, `distribute-${axis}`).every(
        (node, index) => node === next[index],
      ),
    );
  }
});

test("distribution measures rotated bounds and keeps a stable order for tied starting positions", () => {
  const rotated = {
    ...rect("rotated", 0, 0, 20, 40),
    transform: compose(translation(90, 30), rotation(Math.PI / 2)),
  };
  const nodes = [
    rect("first", 0, 0, 10, 20),
    rotated,
    rect("last", 150, 100, 30, 20),
  ];
  const next = arrangeNodes(nodes, "distribute-x");
  const [first, middle, last] = bounds(next);
  close(middle.x - first.x - first.width, last.x - middle.x - middle.width);
  assertTranslationOnly(nodes, next, "x");
  const tied = [
    rect("tie-first", 0, 0, 10, 10),
    rect("tie-second", 0, 20, 10, 10),
    rect("last", 100, 40, 10, 10),
  ];
  const tiedNext = arrangeNodes(tied, "distribute-x");
  assert.equal(tiedNext[0], tied[0]);
  close(getSelectionBounds([tiedNext[1]]).x, 50);
  assert.equal(tiedNext[2], tied[2]);
});

test("overlapping shapes can have equal negative gaps without reordering or unstable repeated operations", () => {
  const nodes = [
    rect("first", 0, 0, 100, 20),
    rect("middle", 20, 30, 60, 20),
    rect("last", 80, 60, 100, 20),
  ];
  const next = arrangeNodes(nodes, "distribute-x");
  const [first, middle, last] = bounds(next);
  close(middle.x, 60);
  close(middle.x - first.x - first.width, -40);
  close(last.x - middle.x - middle.width, -40);
  assert.equal(next[0], nodes[0]);
  assert.equal(next[2], nodes[2]);
  assert.ok(
    arrangeNodes(next, "distribute-x").every(
      (node, index) => node === next[index],
    ),
  );
  const reversed = [
    rect("first", 0, 0, 10, 10),
    rect("wide", 5, 20, 200, 10),
    rect("last", 20, 40, 10, 10),
  ];
  assert.ok(
    arrangeNodes(reversed, "distribute-x").every(
      (node, index) => node === reversed[index],
    ),
    "do not force an order reversal",
  );
});

test("undercounts, invalid geometry, already-arranged and insignificant deltas are no-ops", () => {
  const first = rect("first", 0, 0, 10, 10);
  const second = rect("second", 10, 10, 20, 20);
  for (const action of actions) {
    assert.deepEqual(arrangeNodes([], action), []);
    assert.equal(arrangeNodes([first], action)[0], first);
    for (const invalid of [
      { ...second, width: 0 },
      { ...second, y: NaN },
      { ...second, width: Infinity },
      { ...second, transform: scaling(0, 1) },
      { ...second, transform: translation(Infinity, 0) },
    ]) {
      const nodes = [first, invalid, rect("third", 200, 100, 10, 10)];
      assert.ok(
        arrangeNodes(nodes, action).every(
          (node, index) => node === nodes[index],
        ),
      );
    }
  }
  for (const action of ["distribute-x", "distribute-y"])
    assert.deepEqual(arrangeNodes([first, second], action), [first, second]);
  const nearlyAligned = [first, { ...second, x: 5e-10 }];
  assert.ok(
    arrangeNodes(nearlyAligned, "align-left").every(
      (node, index) => node === nearlyAligned[index],
    ),
  );
});

test("arrangement never mutates frozen inputs or nested appearance data", () => {
  function freeze(value) {
    if (value && typeof value === "object") {
      Object.values(value).forEach(freeze);
      Object.freeze(value);
    }
    return value;
  }
  const nodes = freeze([
    {
      ...rect("first", -20, -40, 20, 20),
      fill: { type: "solid", color: { r: 1, g: 0, b: 0, a: 0.5 } },
    },
    { ...rect("second", 50, 30, 40, 30), transform: translation(2, 3) },
    rect("last", 200, 200, 10, 10),
  ]);
  const before = structuredClone(nodes);
  for (const action of actions) arrangeNodes(nodes, action);
  assert.deepEqual(nodes, before);
});
