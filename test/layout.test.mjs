import test from "node:test";
import assert from "node:assert/strict";
import {
  box,
  column,
  findLayout,
  layout,
  measureLayout,
  row,
} from "../src/core/layout.ts";

test("nested content layout grows from children without separately maintained section heights", () => {
  const section = (extra = []) =>
    column(
      [
        box("heading", { width: 80, height: 20 }),
        row(
          [
            box("start", { width: 40, height: 32 }),
            box("end", { width: 40, height: 32 }),
          ],
          { gap: 8 },
        ),
        ...extra,
      ],
      { id: "section", padding: 8, gap: 4 },
    );
  assert.deepEqual(measureLayout(section()), { width: 104, height: 72 });
  const tree = column(
    [
      section([box("opacity", { width: 88, height: 32 })]),
      box("footer", { height: 16, width: 50 }),
    ],
    { gap: 10 },
  );
  assert.deepEqual(measureLayout(tree), { width: 104, height: 134 });
  const result = layout(tree, { x: 100, y: 200, ...measureLayout(tree) });
  assert.deepEqual(findLayout(result, "end").bounds, {
    x: 156,
    y: 232,
    width: 40,
    height: 32,
  });
  assert.deepEqual(findLayout(result, "opacity").bounds, {
    x: 108,
    y: 268,
    width: 88,
    height: 32,
  });
  assert.deepEqual(findLayout(result, "footer").bounds, {
    x: 100,
    y: 318,
    width: 50,
    height: 16,
  });
  assert.throws(
    () => findLayout(result, "missing"),
    /Layout node not found: missing/,
  );
});

test("fixed and fill children share remaining space after padding and gaps on either axis", () => {
  const tree = row(
    [
      box("fixed", { width: 40, height: 20 }),
      box("a", {
        width: "fill",
        height: "fill",
        intrinsic: { width: 100, height: 10 },
      }),
      box("b", { width: "fill", height: 10 }),
    ],
    {
      padding: { left: 10, right: 20, top: 5, bottom: 15 },
      gap: 8,
      align: "center",
    },
  );
  assert.deepEqual(measureLayout(tree), { width: 186, height: 40 });
  const result = layout(tree, { x: 10, y: 20, width: 200, height: 80 });
  assert.deepEqual(findLayout(result, "fixed").bounds, {
    x: 20,
    y: 45,
    width: 40,
    height: 20,
  });
  assert.deepEqual(findLayout(result, "a").bounds, {
    x: 68,
    y: 25,
    width: 57,
    height: 60,
  });
  assert.deepEqual(findLayout(result, "b").bounds, {
    x: 133,
    y: 50,
    width: 57,
    height: 10,
  });
  const vertical = column(
    [box("heading", { height: 10, width: 8 }), box("body", { height: "fill" })],
    { gap: 4, padding: 2, align: "stretch" },
  );
  const arranged = layout(vertical, { x: 0, y: 0, width: 50, height: 100 });
  assert.deepEqual(findLayout(arranged, "heading").bounds, {
    x: 2,
    y: 2,
    width: 8,
    height: 10,
  });
  assert.deepEqual(findLayout(arranged, "body").bounds, {
    x: 2,
    y: 16,
    width: 46,
    height: 82,
  });
});

test("alignment and justification position content while root bounds remain exact", () => {
  const child = box("text", { intrinsic: { width: 30, height: 10 } });
  for (const [align, y] of [
    ["start", 10],
    ["center", 20],
    ["end", 30],
  ]) {
    const result = layout(
      row([child], {
        width: 999,
        height: 999,
        align,
        justify: "end",
        padding: 10,
      }),
      { x: 0, y: 0, width: 100, height: 50 },
    );
    assert.deepEqual(result.bounds, { x: 0, y: 0, width: 100, height: 50 });
    assert.deepEqual(findLayout(result, "text").bounds, {
      x: 60,
      y,
      width: 30,
      height: 10,
    });
  }
  const centered = layout(row([child], { justify: "center" }), {
    x: 0,
    y: 0,
    width: 100,
    height: 20,
  });
  assert.equal(findLayout(centered, "text").bounds.x, 35);
});

test("constrained allocations preserve fixed sizes, give exhausted fill zero, and report descendant overflow", () => {
  const tree = row(
    [
      column([box("wide", { width: 80, height: 25 })], {
        id: "narrow",
        width: 20,
        height: 10,
      }),
      box("fixed", { width: 40, height: 20 }),
      box("fill", { width: "fill", height: "fill" }),
    ],
    { gap: 5, padding: 2, justify: "center" },
  );
  const result = layout(tree, { x: 0, y: 0, width: 50, height: 10 });
  assert.deepEqual(findLayout(result, "fill").bounds, {
    x: 72,
    y: 2,
    width: 0,
    height: 6,
  });
  assert.deepEqual(result.contentBounds, { x: 2, y: 2, width: 80, height: 25 });
  const empty = layout(column([], { padding: 10 }), {
    x: 0,
    y: 0,
    width: 0,
    height: 0,
  });
  assert.deepEqual(empty.contentBounds, { x: 10, y: 10, width: 0, height: 0 });
});

test("invalid sizes normalize safely and huge finite inputs cannot produce nonfinite rectangles", () => {
  const tree = row(
    [
      box("invalid", { width: NaN, height: -10 }),
      box("fill", { width: "fill", height: Infinity }),
    ],
    { gap: Infinity, padding: { top: -1, left: NaN } },
  );
  assert.deepEqual(measureLayout(tree), { width: 0, height: 0 });
  const result = layout(tree, { x: NaN, y: Infinity, width: -1, height: NaN });
  assert.deepEqual(result.bounds, { x: 0, y: 0, width: 0, height: 0 });
  assert.deepEqual(findLayout(result, "fill").bounds, result.bounds);
  const huge = row(
    [
      box("a", { width: Number.MAX_VALUE, height: Number.MAX_VALUE }),
      box("b", { width: Number.MAX_VALUE, height: 1 }),
    ],
    { gap: Number.MAX_VALUE, padding: Number.MAX_VALUE },
  );
  const hugeResult = layout(huge, {
    x: Number.MAX_VALUE,
    y: -Number.MAX_VALUE,
    ...measureLayout(huge),
  });
  for (const part of [hugeResult, ...hugeResult.children]) {
    assert.ok(Object.values(part.bounds).every(Number.isFinite));
    assert.ok(Object.values(part.contentBounds).every(Number.isFinite));
  }
});

test("measurement and arrangement are deterministic for deeply frozen input trees", () => {
  function freeze(value) {
    if (value && typeof value === "object") {
      Object.values(value).forEach(freeze);
      Object.freeze(value);
    }
    return value;
  }
  const children = freeze([
    box("left", { width: 12, height: 8 }),
    box("right", { width: "fill", intrinsic: { width: 20, height: 8 } }),
  ]);
  const tree = freeze(
    row(children, { gap: 4, padding: { left: 2, right: 2 }, align: "stretch" }),
  );
  const bounds = freeze({ x: -12.5, y: 3.25, width: 44.5, height: 13.5 });
  const original = JSON.stringify(tree);
  assert.deepEqual(layout(tree, bounds), layout(tree, bounds));
  assert.deepEqual(measureLayout(tree), { width: 40, height: 8 });
  assert.equal(JSON.stringify(tree), original);
});
