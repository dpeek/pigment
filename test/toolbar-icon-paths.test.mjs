import test from "node:test";
import assert from "node:assert/strict";
import { isValidVectorGraphic } from "../src/core/path.ts";
import { selectGraphic } from "../src/icons/select.ts";
import { rectangleGraphic } from "../src/icons/rectangle.ts";
import { duplicateGraphic } from "../src/icons/duplicate.ts";
import { deleteGraphic } from "../src/icons/delete.ts";
import { redoGraphic } from "../src/icons/redo.ts";
import { resetGraphic } from "../src/icons/reset.ts";
import { undoGraphic } from "../src/icons/undo.ts";

test("converted toolbar icons preserve separate strokes, open ends, and closed outlines", () => {
  for (const [graphic, shapes, closed] of [
    [selectGraphic, 1, 1],
    [rectangleGraphic, 1, 1],
    [duplicateGraphic, 2, 1],
    [deleteGraphic, 5, 0],
    [redoGraphic, 2, 0],
    [resetGraphic, 2, 0],
  ]) {
    assert.equal(isValidVectorGraphic(graphic), true);
    assert.deepEqual(graphic.viewBox, { x: 0, y: 0, width: 24, height: 24 });
    assert.equal(graphic.shapes.length, shapes);
    assert.equal(
      graphic.shapes
        .flatMap((shape) => shape.path)
        .filter((command) => command.type === "close").length,
      closed,
    );
    for (const shape of graphic.shapes) {
      assert.equal(shape.fill, undefined);
      assert.deepEqual(shape.stroke, { width: 2, cap: "round", join: "round" });
    }
  }
});

test("Redo is the reflected Undo geometry, including both independent strokes and curve handles", () => {
  assert.equal(redoGraphic.shapes.length, undoGraphic.shapes.length);
  for (let shape = 0; shape < undoGraphic.shapes.length; shape++) {
    const expected = undoGraphic.shapes[shape].path;
    const actual = redoGraphic.shapes[shape].path;
    assert.equal(actual.length, expected.length);
    for (let index = 0; index < actual.length; index++) {
      assert.equal(actual[index].type, expected[index].type);
      for (const key of ["to", "control1", "control2"]) {
        if (!expected[index][key]) continue;
        assert.ok(
          Math.abs(actual[index][key].x - (24 - expected[index][key].x)) <
            1e-10,
        );
        assert.ok(
          Math.abs(actual[index][key].y - expected[index][key].y) < 1e-10,
        );
      }
    }
  }
});

test("Reset keeps the long 270-degree arc and its short return to the arrow head", () => {
  const path = resetGraphic.shapes[0].path;
  assert.deepEqual(
    path.slice(0, 4).map((command) => command.to),
    [
      { x: 3, y: 12 },
      { x: 12, y: 21 },
      { x: 21, y: 12 },
      { x: 12, y: 3 },
    ],
  );
  assert.deepEqual(path[4].to, { x: 5.26, y: 5.74 });
  assert.deepEqual(path[5], { type: "line", to: { x: 3, y: 8 } });
});

// Centers/radii/sweeps from the source SVG endpoint arc definitions, independent
// of the authored cubic controls. Each entry addresses one original arc.
const arcs = [
  [
    selectGraphic,
    0,
    1,
    2,
    4.49119440547281,
    4.49119440547281,
    0.495,
    2.3885675669311217,
  ],
  [
    selectGraphic,
    0,
    4,
    2,
    20.499349746335383,
    11.00004544247004,
    0.5,
    2.500689380215237,
  ],
  [
    selectGraphic,
    0,
    7,
    1,
    14.998970392366958,
    15.001014581340545,
    2,
    -1.0654432945249008,
  ],
  [
    selectGraphic,
    0,
    9,
    2,
    11.000045442470041,
    20.499349746335383,
    0.5,
    2.500689380215237,
  ],
  [duplicateGraphic, 0, 1, 1, 12, 12.007949192431123, 2, 1.0471975511965979],
  [
    duplicateGraphic,
    0,
    3,
    2,
    2.993051721424842,
    7.999999999999999,
    1,
    2.1104046410976127,
  ],
  [duplicateGraphic, 0, 6, 1, 12, 3.992050807568877, 2, 1.0471975511965979],
  [duplicateGraphic, 0, 8, 2, 21.00694827857516, 8, 1, 2.110404641097611],
  [duplicateGraphic, 1, 2, 2, 21.00694827857516, 16, 1, 2.1104046410976127],
  [duplicateGraphic, 1, 5, 1, 12, 20.00794919243112, 2, 1.0471975511965979],
  [
    duplicateGraphic,
    1,
    7,
    2,
    2.993051721424842,
    15.999999999999996,
    1,
    2.1104046410976127,
  ],
  [deleteGraphic, 2, 2, 1, 17, 20, 2, 1.5707963267948966],
  [deleteGraphic, 2, 4, 1, 7, 20, 2, 1.5707963267948966],
  [deleteGraphic, 4, 2, 1, 10, 4, 2, 1.5707963267948966],
  [deleteGraphic, 4, 4, 1, 14, 4, 2, 1.5707963267948966],
  [redoGraphic, 1, 1, 1, 12, 17, 9, 1.5707963267948966],
  [
    redoGraphic,
    1,
    2,
    1,
    11.990835122115918,
    16.999995333610645,
    9,
    0.7300763918130501,
  ],
  [resetGraphic, 0, 1, 3, 12, 12, 9, -4.71238898038469],
  [
    resetGraphic,
    0,
    4,
    1,
    12.036678185302742,
    12.749931010562225,
    9.75,
    -0.7647191076349994,
  ],
];

test("all converted toolbar arcs preserve sweep, endpoint tangents, and subpixel radial accuracy", () => {
  for (const [
    graphic,
    shapeIndex,
    startIndex,
    count,
    cx,
    cy,
    radius,
    sweep,
  ] of arcs) {
    const path = graphic.shapes[shapeIndex].path;
    let start = path[startIndex - 1].to;
    let totalAngle = 0;
    for (const curve of path.slice(startIndex, startIndex + count)) {
      assert.equal(curve.type, "cubic");
      for (const [end, control] of [
        [start, curve.control1],
        [curve.to, curve.control2],
      ]) {
        const dot =
          (end.x - cx) * (control.x - end.x) +
          (end.y - cy) * (control.y - end.y);
        assert.ok(
          Math.abs(dot) < 1e-8,
          "endpoint tangent remains perpendicular to the radius",
        );
      }
      let previous = start;
      for (let step = 1; step <= 128; step++) {
        const t = step / 128,
          s = 1 - t;
        const current = Object.fromEntries(
          ["x", "y"].map((axis) => [
            axis,
            s ** 3 * start[axis] +
              3 * s * s * t * curve.control1[axis] +
              3 * s * t * t * curve.control2[axis] +
              t ** 3 * curve.to[axis],
          ]),
        );
        assert.ok(
          Math.abs(Math.hypot(current.x - cx, current.y - cy) - radius) <
            radius * 0.000273 + 1e-10,
        );
        const a = { x: previous.x - cx, y: previous.y - cy };
        const b = { x: current.x - cx, y: current.y - cy };
        const angle = Math.atan2(a.x * b.y - a.y * b.x, a.x * b.x + a.y * b.y);
        assert.equal(Math.sign(angle), Math.sign(sweep));
        totalAngle += angle;
        previous = current;
      }
      start = curve.to;
    }
    assert.ok(
      Math.abs(totalAngle - sweep) < 1e-9,
      "the complete original arc sweep is retained",
    );
  }
});
