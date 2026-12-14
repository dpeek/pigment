import test from "node:test";
import assert from "node:assert/strict";
import { hitPathSegment } from "../src/core/path-hit.ts";
import {
  close,
  cubic,
  line,
  move,
  strokeIcon,
} from "../src/icons/path-helpers.ts";

const near = (actual, expected, tolerance = 1e-9) =>
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${actual} is within ${tolerance} of ${expected}`,
  );
function cubicPoint(points, t) {
  const u = 1 - t;
  return {
    x:
      u ** 3 * points[0].x +
      3 * u ** 2 * t * points[1].x +
      3 * u * t ** 2 * points[2].x +
      t ** 3 * points[3].x,
    y:
      u ** 3 * points[0].y +
      3 * u ** 2 * t * points[1].y +
      3 * u * t ** 2 * points[2].y +
      t ** 3 * points[3].y,
  };
}
const curved = (points) =>
  strokeIcon([
    move(points[0].x, points[0].y),
    cubic(
      points[1].x,
      points[1].y,
      points[2].x,
      points[2].y,
      points[3].x,
      points[3].y,
    ),
  ]);

test("line hits project onto the segment, include the radius boundary and clamp endpoints", () => {
  const graphic = strokeIcon([move(0, 0), line(10, 0)]);
  assert.deepEqual(hitPathSegment(graphic, { x: 4, y: 2 }, 2), {
    ref: { shapeIndex: 0, commandIndex: 1 },
    t: 0.4,
    point: { x: 4, y: 0 },
    distance: 2,
  });
  assert.equal(hitPathSegment(graphic, { x: 4, y: 2 }, 1.99), undefined);
  assert.deepEqual(hitPathSegment(graphic, { x: -3, y: 0 }, 3)?.point, {
    x: 0,
    y: 0,
  });
  assert.equal(hitPathSegment(graphic, { x: 12, y: 0 }, 2)?.t, 1);
  assert.equal(hitPathSegment(graphic, { x: 4, y: 0 }, 0)?.distance, 0);
});

test("cubic hits recover a nonuniform parameter on the actual curve at tiny radii", () => {
  const points = [
    { x: 2, y: 1 },
    { x: 18, y: -4 },
    { x: -3, y: 20 },
    { x: 22, y: 17 },
  ];
  const point = cubicPoint(points, 0.37);
  const hit = hitPathSegment(curved(points), point, 1e-10);
  assert.ok(hit);
  near(hit.t, 0.37, 1e-10);
  near(hit.distance, 0, 1e-10);
  const symmetric = curved([
    { x: 0, y: 0 },
    { x: 0, y: 8 },
    { x: 8, y: 8 },
    { x: 8, y: 0 },
  ]);
  assert.equal(hitPathSegment(symmetric, { x: 4, y: 6 }, 0)?.t, 0.5);
});

test("looping and backtracking cubics find the global nearest branch", () => {
  const curves = [
    [
      { x: 0, y: 0 },
      { x: 15, y: 20 },
      { x: -15, y: 20 },
      { x: 0, y: 0 },
    ],
    [
      { x: 0, y: 0 },
      { x: 40, y: 0 },
      { x: -30, y: 0 },
      { x: 10, y: 0 },
    ],
    [
      { x: 0, y: 0 },
      { x: 20, y: 20 },
      { x: 20, y: -20 },
      { x: 0, y: 0 },
    ],
  ];
  for (const points of curves) {
    for (const pointer of [
      { x: 12, y: 0 },
      { x: 2, y: 9 },
      { x: -4, y: 2 },
      { x: 0, y: 12 },
    ]) {
      const hit = hitPathSegment(curved(points), pointer, 100);
      assert.ok(hit);
      let sampled = Infinity;
      for (let i = 0; i <= 20000; i++) {
        const point = cubicPoint(points, i / 20000);
        sampled = Math.min(
          sampled,
          Math.hypot(point.x - pointer.x, point.y - pointer.y),
        );
      }
      assert.ok(
        hit.distance <= sampled + 1e-9,
        `${hit.distance} should be no worse than dense sample ${sampled}`,
      );
    }
  }
  const hit = hitPathSegment(curved(curves[1]), { x: 12, y: 0 }, 1e-10);
  assert.ok(hit && hit.t > 0 && hit.t < 1);
});

test("implicit closing edges are hittable while moves keep contours disconnected and ties stable", () => {
  const graphic = strokeIcon(
    [move(0, 0), line(8, 0), line(8, 8), close(), move(20, 20), line(22, 20)],
    [move(0, 0), line(8, 0)],
  );
  const closing = hitPathSegment(graphic, { x: 4, y: 4 }, 0);
  assert.deepEqual(closing?.ref, { shapeIndex: 0, commandIndex: 3 });
  assert.equal(closing?.t, 0.5);
  assert.equal(hitPathSegment(graphic, { x: 14, y: 14 }, 0.1), undefined);
  assert.deepEqual(hitPathSegment(graphic, { x: 4, y: 0 }, 0)?.ref, {
    shapeIndex: 0,
    commandIndex: 1,
  });
});

test("pointlike paths and extreme finite coordinates remain bounded and finite", () => {
  const pointlike = strokeIcon([move(3, 4), cubic(3, 4, 3, 4, 3, 4)]);
  assert.deepEqual(hitPathSegment(pointlike, { x: 3, y: 4 }, 0)?.point, {
    x: 3,
    y: 4,
  });
  assert.equal(hitPathSegment(pointlike, { x: 3, y: 6 }, 1), undefined);
  const extreme = strokeIcon([
    move(-Number.MAX_VALUE, 0),
    line(Number.MAX_VALUE, 0),
  ]);
  assert.equal(hitPathSegment(extreme, { x: 0, y: 0 }, 0)?.t, 0.5);
  const tiny = strokeIcon([move(0, 0), line(1e-200, 0)]);
  const hit = hitPathSegment(tiny, { x: 5e-201, y: 1e-201 }, 2e-201);
  assert.equal(hit?.t, 0.5);
  assert.equal(hit?.distance, 1e-201);
});

test("invalid inputs are safe no-ops and hit testing never mutates graphic data", () => {
  const graphic = strokeIcon([move(0, 0), line(10, 0)]);
  const before = structuredClone(graphic);
  for (const radius of [-1, NaN, Infinity])
    assert.equal(hitPathSegment(graphic, { x: 5, y: 0 }, radius), undefined);
  for (const pointer of [
    { x: NaN, y: 0 },
    { x: 5, y: Infinity },
  ])
    assert.equal(hitPathSegment(graphic, pointer, 2), undefined);
  assert.equal(
    hitPathSegment(
      { ...graphic, shapes: [{ path: [line(2, 2)] }] },
      { x: 1, y: 1 },
      4,
    ),
    undefined,
  );
  assert.equal(
    hitPathSegment(strokeIcon([move(2, 2)]), { x: 2, y: 2 }, 4),
    undefined,
  );
  hitPathSegment(graphic, { x: 5, y: 0 }, 1);
  assert.deepEqual(graphic, before);
});
