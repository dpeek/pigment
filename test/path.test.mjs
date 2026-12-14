import assert from "node:assert/strict";
import test from "node:test";
import { isValidVectorGraphic, vectorGraphicKey } from "../src/core/path.ts";
import { undoGraphic } from "../src/icons/undo.ts";

const move = (x = 0, y = 0) => ({ type: "move", to: { x, y } });
const line = (x = 10, y = 10) => ({ type: "line", to: { x, y } });
const close = { type: "close" };
const box = { x: 0, y: 0, width: 24, height: 24 };
const graphic = (path = [move(), line(), close]) => ({
  viewBox: { ...box },
  shapes: [{ path, fill: "nonzero" }],
});

function freeze(value) {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

test("path validation accepts editable empty contours and compound open/closed paths", () => {
  for (const path of [
    [],
    [move()],
    [move(), move(1, 2)],
    [move(), close],
    [move(), line(), close, move(5, 5), line(8, 8)],
    [move(), line(), move(8, 8), line(10, 12)],
  ]) {
    assert.equal(isValidVectorGraphic(graphic(path)), true);
  }
  assert.equal(isValidVectorGraphic({ viewBox: box, shapes: [] }), true);
  assert.equal(isValidVectorGraphic(undoGraphic), true);
});

test("path validation rejects malformed commands, missing contours, and nonfinite coordinates", () => {
  for (const path of [
    null,
    "M0 0",
    [line()],
    [close],
    [move(), close, line()],
    [move(), close, close],
    [move(), null],
    [{ type: "arc", to: { x: 0, y: 0 } }],
    [move(NaN)],
    [move(0, Infinity)],
    [move(), { type: "cubic", control1: { x: 1, y: 2 }, to: { x: 2, y: 3 } }],
    [
      move(),
      {
        type: "cubic",
        control1: { x: 1, y: 2 },
        control2: { x: 3, y: NaN },
        to: { x: 2, y: 3 },
      },
    ],
  ]) {
    assert.equal(isValidVectorGraphic(graphic(path)), false);
  }
});

test("graphic validation rejects invalid viewBoxes and styles before reaching a backend", () => {
  const sparseShapes = [];
  sparseShapes.length = 1;
  for (const value of [
    null,
    {},
    { viewBox: box },
    { viewBox: box, shapes: [null] },
    { viewBox: box, shapes: sparseShapes },
  ])
    assert.equal(isValidVectorGraphic(value), false);
  for (const patch of [
    { width: 0 },
    { height: -1 },
    { x: NaN },
    { y: Infinity },
    { x: Number.MAX_VALUE, width: Number.MAX_VALUE },
  ]) {
    assert.equal(
      isValidVectorGraphic({ ...graphic(), viewBox: { ...box, ...patch } }),
      false,
    );
  }
  const stroke = { width: 2, cap: "round", join: "round" };
  for (const patch of [
    { width: 0 },
    { width: -1 },
    { width: Infinity },
    { cap: "triangle" },
    { join: "arcs" },
    { cap: { toString: () => "round" } },
    { miterLimit: 0 },
    { miterLimit: NaN },
  ]) {
    assert.equal(
      isValidVectorGraphic({
        ...graphic(),
        shapes: [{ path: [move(), line()], stroke: { ...stroke, ...patch } }],
      }),
      false,
    );
  }
  assert.equal(
    isValidVectorGraphic({
      ...graphic(),
      shapes: [{ path: [], fill: "unknown" }],
    }),
    false,
  );
  assert.throws(
    () => vectorGraphicKey({ viewBox: box, shapes: [{ path: [line()] }] }),
    RangeError,
  );
});

test("coverage keys depend on all geometry and style while ignoring object identity and key order", () => {
  const original = structuredClone(undoGraphic);
  const key = vectorGraphicKey(original);
  const reordered = {
    shapes: original.shapes.map((shape) => ({
      stroke: { join: "round", cap: "round", width: 2, miterLimit: 10 },
      path: shape.path.map((command) =>
        Object.fromEntries(Object.entries(command).reverse()),
      ),
    })),
    viewBox: { height: 24, width: 24, y: 0, x: 0 },
  };
  assert.equal(vectorGraphicKey(reordered), key);
  const mutations = [
    (value) => {
      value.viewBox.x = 1;
    },
    (value) => {
      value.viewBox.height = 25;
    },
    (value) => {
      value.shapes[0].path[1].to.x += 1;
    },
    (value) => {
      value.shapes[1].path[1].control1.x += 1;
    },
    (value) => {
      value.shapes[1].path[1].control2.y += 1;
    },
    (value) => {
      value.shapes[0].path.push(close);
    },
    (value) => {
      value.shapes[0].fill = "evenodd";
    },
    (value) => {
      value.shapes[0].stroke.width = 3;
    },
    (value) => {
      value.shapes[0].stroke.cap = "butt";
    },
    (value) => {
      value.shapes[0].stroke.join = "bevel";
    },
    (value) => {
      value.shapes[0].stroke.miterLimit = 5;
    },
    (value) => {
      value.shapes.reverse();
    },
  ];
  for (const mutate of mutations) {
    const changed = structuredClone(original);
    mutate(changed);
    assert.notEqual(vectorGraphicKey(changed), key);
  }
  const frozen = freeze(structuredClone(original));
  assert.equal(isValidVectorGraphic(frozen), true);
  assert.equal(vectorGraphicKey(frozen), key);
  assert.deepEqual(frozen, original);
});

test("Undo preserves SVG endpoints, separate strokes, and circular arcs within documented tolerance", () => {
  assert.deepEqual(undoGraphic.viewBox, box);
  assert.equal(undoGraphic.shapes.length, 2);
  assert.deepEqual(undoGraphic.shapes[0].path, [
    move(3, 7),
    line(3, 13),
    line(9, 13),
  ]);
  const path = undoGraphic.shapes[1].path;
  assert.deepEqual(path[0], move(21, 17));
  assert.deepEqual(path[1].to, { x: 12, y: 8 });
  assert.deepEqual(path[2].to, { x: 6, y: 10.3 });
  assert.deepEqual(path[3], line(3, 13));
  for (const shape of undoGraphic.shapes) {
    assert.equal(shape.fill, undefined);
    assert.deepEqual(shape.stroke, { width: 2, cap: "round", join: "round" });
  }
  const arcs = [
    {
      start: path[0].to,
      cubic: path[1],
      center: { x: 12, y: 17 },
      tolerance: 0.0025,
    },
    {
      start: path[1].to,
      cubic: path[2],
      center: { x: 12.00916487788408, y: 16.99999533361064 },
      tolerance: 0.000025,
    },
  ];
  for (const { start, cubic, center, tolerance } of arcs) {
    assert.equal(cubic.type, "cubic");
    for (let step = 0; step <= 1000; step++) {
      const t = step / 1000,
        s = 1 - t;
      const point = Object.fromEntries(
        ["x", "y"].map((axis) => [
          axis,
          s ** 3 * start[axis] +
            3 * s * s * t * cubic.control1[axis] +
            3 * s * t * t * cubic.control2[axis] +
            t ** 3 * cubic.to[axis],
        ]),
      );
      assert.ok(
        Math.abs(Math.hypot(point.x - center.x, point.y - center.y) - 9) <
          tolerance,
      );
    }
    // Radius and tangent must be perpendicular at both endpoints.
    for (const [end, control] of [
      [start, cubic.control1],
      [cubic.to, cubic.control2],
    ]) {
      const dot =
        (end.x - center.x) * (control.x - end.x) +
        (end.y - center.y) * (control.y - end.y);
      assert.ok(Math.abs(dot) < 1e-10);
    }
  }
});
