import assert from "node:assert/strict";
import test from "node:test";
import { penGraphic, penPath } from "../src/core/path-pen.ts";
import { pathEditorPoints, relatedPathPoints } from "../src/core/path-edit.ts";
import { pathHandleMode } from "../src/core/path-handles.ts";
import { isValidVectorGraphic } from "../src/core/path.ts";

const anchor = (x, y, handle) => ({
  point: { x, y },
  ...(handle ? { outgoing: { x: handle[0], y: handle[1] } } : {}),
});
const viewBox = { x: 0, y: 0, width: 24, height: 24 };
function freeze(value) {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

test("pen clicks produce straight segments and close uses the implicit final edge", () => {
  const anchors = [anchor(2, 3), anchor(18, 3), anchor(12, 20)];
  const open = penPath(anchors);
  assert.deepEqual(open, [
    { type: "move", to: { x: 2, y: 3 } },
    { type: "line", to: { x: 18, y: 3 } },
    { type: "line", to: { x: 12, y: 20 } },
  ]);
  assert.deepEqual(penPath(anchors, true), [...open, { type: "close" }]);
  assert.equal(isValidVectorGraphic(penGraphic(viewBox, anchors, true)), true);
});

test("pen drags reflect incoming handles and preserve smooth mirrored interior joins", () => {
  const anchors = [
    anchor(2, 12, [5, 12]),
    anchor(12, 12, [15, 6]),
    anchor(22, 12, [22, 15]),
  ];
  const graphic = penGraphic(viewBox, anchors);
  assert.deepEqual(graphic.shapes[0].path, [
    { type: "move", to: { x: 2, y: 12 }, handleMode: "mirrored" },
    {
      type: "cubic",
      control1: { x: 5, y: 12 },
      control2: { x: 9, y: 18 },
      to: { x: 12, y: 12 },
      handleMode: "mirrored",
    },
    {
      type: "cubic",
      control1: { x: 15, y: 6 },
      control2: { x: 22, y: 9 },
      to: { x: 22, y: 12 },
      handleMode: "mirrored",
    },
  ]);
  const ref = { shapeIndex: 0, commandIndex: 1, part: "to" };
  const handles = relatedPathPoints(graphic, ref).filter(
    (point) => point.kind === "control",
  );
  assert.equal(handles.length, 2);
  assert.equal(pathHandleMode(graphic, ref), "mirrored");
  assert.deepEqual(
    {
      x: (handles[0].point.x + handles[1].point.x) / 2,
      y: (handles[0].point.y + handles[1].point.y) / 2,
    },
    { x: 12, y: 12 },
  );
});

test("mixed clicks and drags collapse only missing handles onto the corresponding anchor", () => {
  const path = penPath([
    anchor(2, 12),
    anchor(10, 8, [14, 6]),
    anchor(20, 12),
    anchor(22, 20),
  ]);
  assert.deepEqual(path[1], {
    type: "cubic",
    control1: { x: 2, y: 12 },
    control2: { x: 6, y: 10 },
    to: { x: 10, y: 8 },
    handleMode: "mirrored",
  });
  assert.deepEqual(path[2], {
    type: "cubic",
    control1: { x: 14, y: 6 },
    control2: { x: 20, y: 12 },
    to: { x: 20, y: 12 },
  });
  assert.deepEqual(path[3], { type: "line", to: { x: 22, y: 20 } });
});

test("closing curved paths keeps a single seam anchor and both of its mirrored handles", () => {
  const graphic = penGraphic(
    viewBox,
    [anchor(5, 12, [5, 8]), anchor(19, 12, [19, 16])],
    true,
  );
  const path = graphic.shapes[0].path;
  assert.equal(path.length, 4);
  assert.deepEqual(path[2], {
    type: "cubic",
    control1: { x: 19, y: 16 },
    control2: { x: 5, y: 16 },
    to: { x: 5, y: 12 },
  });
  assert.equal(
    path[2].handleMode,
    undefined,
    "the seam mode belongs only to the move command",
  );
  assert.deepEqual(path[3], { type: "close" });
  assert.equal(
    pathEditorPoints(graphic).filter((point) => point.kind === "anchor").length,
    2,
  );
  assert.equal(
    relatedPathPoints(graphic, { shapeIndex: 0, commandIndex: 0, part: "to" })
      .length,
    3,
  );
  assert.equal(
    pathHandleMode(graphic, { shapeIndex: 0, commandIndex: 2, part: "to" }),
    "mirrored",
  );
});

test("draft conversion preserves inputs and gives output its own geometry and standard appearance", () => {
  const anchors = freeze([anchor(3, 4, [6, 8]), anchor(20, 20)]);
  const bounds = freeze({ x: -4, y: 2, width: 32, height: 16 });
  const before = structuredClone(anchors);
  const graphic = penGraphic(bounds, anchors);
  assert.deepEqual(anchors, before);
  assert.deepEqual(graphic.viewBox, bounds);
  assert.notEqual(graphic.viewBox, bounds);
  assert.notEqual(graphic.shapes[0].path[0].to, anchors[0].point);
  assert.notEqual(graphic.shapes[0].path[1].control1, anchors[0].outgoing);
  assert.deepEqual(graphic.shapes[0].stroke, {
    width: 2,
    cap: "round",
    join: "round",
  });
  assert.equal(graphic.shapes[0].fill, undefined);
});

test("empty, single-anchor and coincident drafts remain valid editable geometry", () => {
  assert.deepEqual(penPath([], true), []);
  assert.deepEqual(penPath([anchor(3, 4)], true), [
    { type: "move", to: { x: 3, y: 4 } },
  ]);
  for (const anchors of [
    [],
    [anchor(3, 4, [5, 6])],
    [anchor(3, 4), anchor(3, 4)],
    [anchor(3, 4, [3, 4]), anchor(3, 4, [3, 4])],
  ]) {
    assert.equal(
      isValidVectorGraphic(penGraphic(viewBox, anchors, true)),
      true,
    );
  }
});

test("nonfinite and overflowing handles reject the entire draft without invalid graphics", () => {
  for (const invalid of [
    anchor(NaN, 4),
    anchor(3, Infinity),
    anchor(3, 4, [Infinity, 0]),
    anchor(Number.MAX_VALUE, 0, [-Number.MAX_VALUE, 0]),
  ]) {
    assert.deepEqual(penPath([anchor(0, 0), invalid]), []);
    const graphic = penGraphic(viewBox, [anchor(0, 0), invalid]);
    assert.deepEqual(graphic.shapes[0].path, []);
    assert.equal(isValidVectorGraphic(graphic), true);
  }
  const huge = penPath([
    anchor(Number.MAX_VALUE, 0, [Number.MAX_VALUE, 0]),
    anchor(0, 0),
  ]);
  assert.equal(
    huge.length,
    2,
    "representable reflection avoids an overflowing doubled anchor",
  );
  for (const bounds of [
    { ...viewBox, width: 0 },
    { ...viewBox, x: Infinity },
  ]) {
    const graphic = penGraphic(bounds, [anchor(0, 0), anchor(2, 2)]);
    assert.equal(isValidVectorGraphic(graphic), true);
    assert.deepEqual(graphic.shapes[0].path, []);
  }
});
