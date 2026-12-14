import test from "node:test";
import assert from "node:assert/strict";
import { pickLayerDrop } from "../src/editor/layer-drop.ts";
import { layerRowBounds, layoutLayers } from "../src/editor/layers-layout.ts";

const rect = (id) => ({ type: "rect", id, x: 0, y: 0, width: 50, height: 50 });
const deep = rect("deep");
const nested = { ...rect("nested"), type: "frame", children: [deep] };
const front = rect("front");
const back = rect("back");
const frame = {
  ...rect("frame"),
  type: "frame",
  children: [back, nested, front],
};
const rows = [
  { node: frame, depth: 0, parentId: null, siblingIndex: 1 },
  { node: front, depth: 1, parentId: "frame", siblingIndex: 2 },
  { node: nested, depth: 1, parentId: "frame", siblingIndex: 1 },
  { node: deep, depth: 2, parentId: "nested", siblingIndex: 0 },
  { node: back, depth: 1, parentId: "frame", siblingIndex: 0 },
  { node: rect("outside"), depth: 0, parentId: null, siblingIndex: 0 },
];
const layout = layoutLayers(1000, 1000, rows.length, 0);
const point = (index, y = 16, x = 100, current = layout) => {
  const bounds = layerRowBounds(current, index);
  return { x: bounds.x + x, y: bounds.y + y };
};

test("frame centers nest at the front of the frame, including nested frames", () => {
  assert.deepEqual(pickLayerDrop(layout, rows, point(0)), {
    kind: "inside",
    parentId: "frame",
    frameId: "frame",
    insertionIndex: 3,
    row: 0,
  });
  assert.deepEqual(pickLayerDrop(layout, rows, point(2)), {
    kind: "inside",
    parentId: "nested",
    frameId: "nested",
    insertionIndex: 1,
    row: 2,
  });
});

test("frame edge drops address before or after the entire subtree", () => {
  assert.deepEqual(pickLayerDrop(layout, rows, point(0, 1)), {
    kind: "between",
    parentId: null,
    insertionIndex: 2,
    gap: 0,
    depth: 0,
  });
  assert.deepEqual(pickLayerDrop(layout, rows, point(0, 31)), {
    kind: "between",
    parentId: null,
    insertionIndex: 1,
    gap: 5,
    depth: 0,
  });
  assert.deepEqual(pickLayerDrop(layout, rows, point(2, 31)), {
    kind: "between",
    parentId: "frame",
    insertionIndex: 1,
    gap: 4,
    depth: 1,
  });
});

test("leaf midpoint targets retain their sibling parent and original painter-array boundary", () => {
  assert.deepEqual(pickLayerDrop(layout, rows, point(1, 4)), {
    kind: "between",
    parentId: "frame",
    insertionIndex: 3,
    gap: 1,
    depth: 1,
  });
  assert.deepEqual(pickLayerDrop(layout, rows, point(1, 28)), {
    kind: "between",
    parentId: "frame",
    insertionIndex: 2,
    gap: 2,
    depth: 1,
  });
});

test("moving left at a shared subtree boundary chooses an ancestor without splitting its children", () => {
  assert.deepEqual(pickLayerDrop(layout, rows, point(4, 31)), {
    kind: "between",
    parentId: "frame",
    insertionIndex: 0,
    gap: 5,
    depth: 1,
  });
  assert.deepEqual(pickLayerDrop(layout, rows, point(4, 31, 4)), {
    kind: "between",
    parentId: null,
    insertionIndex: 1,
    gap: 5,
    depth: 0,
  });
  // The outer frame has another child after this gap, so only the inner frame
  // may be exited here even when the pointer requests the root level.
  assert.deepEqual(pickLayerDrop(layout, rows, point(3, 31, 4)), {
    kind: "between",
    parentId: "frame",
    insertionIndex: 1,
    gap: 4,
    depth: 1,
  });
});

test("collapsed and empty frames remain valid nesting targets", () => {
  const empty = { ...rect("empty"), type: "frame", children: [] };
  const collapsed = [
    rows[0],
    { node: empty, depth: 0, parentId: null, siblingIndex: 0 },
  ];
  const current = layoutLayers(1000, 1000, collapsed.length, 0);
  assert.equal(
    pickLayerDrop(current, collapsed, point(0, 16, 100, current))
      .insertionIndex,
    3,
  );
  assert.deepEqual(
    pickLayerDrop(current, collapsed, point(1, 16, 100, current)),
    {
      kind: "inside",
      parentId: "empty",
      frameId: "empty",
      insertionIndex: 0,
      row: 1,
    },
  );
  assert.deepEqual(
    pickLayerDrop(current, collapsed, point(0, 31, 100, current)),
    {
      kind: "between",
      parentId: null,
      insertionIndex: 1,
      gap: 1,
      depth: 0,
    },
  );
});

test("drop targeting excludes the heading, scrollbar and points outside the list", () => {
  const longRows = Array.from({ length: 30 }, (_, index) => ({
    node: rect(`item-${index}`),
    depth: 0,
    parentId: null,
    siblingIndex: 29 - index,
  }));
  const current = layoutLayers(1000, 500, longRows.length, 120);
  const { viewport } = current.scroll;
  for (const p of [
    { x: viewport.x + 20, y: viewport.y - 1 },
    { x: viewport.x - 1, y: viewport.y + 20 },
    { x: viewport.x + current.rowsWidth, y: viewport.y + 20 },
    { x: viewport.x + 20, y: viewport.y + viewport.height },
  ])
    assert.equal(pickLayerDrop(current, longRows, p), undefined);
  assert.deepEqual(
    pickLayerDrop(current, longRows, point(4, 4, 100, current)),
    {
      kind: "between",
      parentId: null,
      insertionIndex: 26,
      gap: 4,
      depth: 0,
    },
  );
});
