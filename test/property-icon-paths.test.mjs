import test from "node:test";
import assert from "node:assert/strict";
import { isValidVectorGraphic } from "../src/core/path.ts";
import { rotationGraphic } from "../src/icons/angle.ts";
import { cornerRadiusGraphic } from "../src/icons/radius.ts";
import { strokeWidthGraphic } from "../src/icons/stroke-width.ts";

function cubicPoint(start, curve, t) {
  const s = 1 - t;
  return Object.fromEntries(
    ["x", "y"].map((axis) => [
      axis,
      s ** 3 * start[axis] +
        3 * s * s * t * curve.control1[axis] +
        3 * s * t * t * curve.control2[axis] +
        t ** 3 * curve.to[axis],
    ]),
  );
}

function assertArc(start, curves, center, radius, expectedSweep) {
  let angle = Math.atan2(start.y - center.y, start.x - center.x);
  let sweep = 0;
  for (const curve of curves) {
    assert.equal(curve.type, "cubic");
    for (let sample = 1; sample <= 200; sample++) {
      const point = cubicPoint(start, curve, sample / 200);
      assert.ok(
        Math.abs(Math.hypot(point.x - center.x, point.y - center.y) - radius) <
          0.00028 * radius,
      );
      const nextAngle = Math.atan2(point.y - center.y, point.x - center.x);
      const delta = Math.atan2(
        Math.sin(nextAngle - angle),
        Math.cos(nextAngle - angle),
      );
      assert.equal(Math.sign(delta), Math.sign(expectedSweep));
      sweep += delta;
      angle = nextAngle;
    }
    for (const [point, control] of [
      [start, curve.control1],
      [curve.to, curve.control2],
    ]) {
      const tangentDotRadius =
        (point.x - center.x) * (control.x - point.x) +
        (point.y - center.y) * (control.y - point.y);
      assert.ok(Math.abs(tangentDotRadius) < 1e-9);
    }
    start = curve.to;
  }
  assert.ok(Math.abs(sweep - expectedSweep) < 1e-10);
}

test("rotation icon preserves both independent arcs with their original centers and sweep directions", () => {
  const [axis, arc] = rotationGraphic.shapes.map((shape) => shape.path);
  assert.deepEqual(axis[0].to, { x: 3, y: 3 });
  assert.deepEqual(axis.at(-1).to, { x: 21, y: 21 });
  assertArc(axis[1].to, [axis[2]], { x: 5, y: 19 }, 2, -Math.PI / 2);
  assertArc(arc[0].to, arc.slice(1), { x: 3, y: 21 }, 10, Math.PI / 2);
});

test("radius icon follows the SVG large arc rather than the short gap between its endpoints", () => {
  const path = cornerRadiusGraphic.shapes[0].path;
  const start = { x: 20.34, y: 17.52 },
    end = { x: 17.52, y: 20.34 };
  const radius = 10;
  // Solve the circle center from the source endpoints and radius independently.
  const centerCoordinate =
    (start.x +
      start.y -
      Math.sqrt(2 * radius ** 2 - (start.x - start.y) ** 2)) /
    2;
  const center = { x: centerCoordinate, y: centerCoordinate };
  const shortSweep =
    2 * Math.asin(Math.hypot(end.x - start.x, end.y - start.y) / (2 * radius));
  assert.deepEqual(path[0].to, start);
  assert.deepEqual(path.at(-1).to, end);
  assertArc(start, path.slice(1), center, radius, shortSweep - Math.PI * 2);
  assert.equal(cornerRadiusGraphic.shapes[1].path.at(-1).type, "close");
  assert.equal(cornerRadiusGraphic.shapes[3].path.at(-1).type, "close");
  assert.deepEqual(
    cornerRadiusGraphic.shapes[2].path.map((command) => command.to),
    [
      { x: 13.41, y: 13.41 },
      { x: 17.59, y: 17.59 },
    ],
  );
});

test("property icon data retains separate round strokes and the stroke-width shapes stay closed", () => {
  for (const [graphic, count] of [
    [rotationGraphic, 2],
    [cornerRadiusGraphic, 4],
    [strokeWidthGraphic, 3],
  ]) {
    assert.equal(isValidVectorGraphic(graphic), true);
    assert.equal(graphic.shapes.length, count);
    for (const shape of graphic.shapes) {
      assert.equal(shape.fill, undefined);
      assert.deepEqual(shape.stroke, { width: 2, cap: "round", join: "round" });
    }
  }
  assert.deepEqual(
    strokeWidthGraphic.shapes[0].path.map((command) => command.to),
    [
      { x: 3.25, y: 3 },
      { x: 20.75, y: 3 },
    ],
  );
  for (const shape of strokeWidthGraphic.shapes.slice(1))
    assert.equal(shape.path.at(-1).type, "close");
});
