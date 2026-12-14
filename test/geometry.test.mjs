import test from "node:test";
import assert from "node:assert/strict";
import {
  IDENTITY,
  translation,
  scaling,
  rotation,
  compose,
  transformPoint,
  transformBounds,
  intersectRects,
} from "../src/core/geometry.ts";

function approximately(actual, expected, tolerance = 1e-12) {
  for (const key of Object.keys(expected)) {
    assert.ok(
      Math.abs(actual[key] - expected[key]) <= tolerance,
      `${key}: expected ${expected[key]}, got ${actual[key]}`,
    );
  }
}

test("identity, translation and nonuniform scaling have explicit coordinate semantics", () => {
  const point = { x: 3, y: -2 };
  assert.deepEqual(transformPoint(IDENTITY, point), point);
  assert.deepEqual(transformPoint(translation(10, 5), point), { x: 13, y: 3 });
  assert.deepEqual(transformPoint(scaling(2, 3), point), { x: 6, y: -6 });
  assert.deepEqual(transformPoint(scaling(2), point), { x: 6, y: -4 });
});

test("positive quarter-turns rotate rightward points downward", () => {
  approximately(transformPoint(rotation(Math.PI / 2), { x: 4, y: 0 }), {
    x: 0,
    y: 4,
  });
  approximately(transformPoint(rotation(-Math.PI / 2), { x: 4, y: 0 }), {
    x: 0,
    y: -4,
  });
});

test("composition applies inner first and preserves noncommutative ordering", () => {
  const point = { x: 1, y: 2 };
  const move = translation(10, 20);
  const scale = scaling(2, 3);
  assert.deepEqual(transformPoint(compose(move, scale), point), {
    x: 12,
    y: 26,
  });
  assert.deepEqual(transformPoint(compose(scale, move), point), {
    x: 22,
    y: 66,
  });

  const outer = { a: 2, b: 1, c: -1, d: 3, tx: 5, ty: -2 };
  const inner = { a: 0, b: 1, c: -1, d: 0, tx: 4, ty: 6 };
  assert.deepEqual(compose(outer, inner), {
    a: -1,
    b: 3,
    c: -2,
    d: -1,
    tx: 7,
    ty: 20,
  });
  assert.deepEqual(transformPoint(compose(outer, inner), { x: 2, y: 5 }), {
    x: -5,
    y: 21,
  });
});

test("transformed bounds include every corner under rotation, reflection and shear", () => {
  approximately(
    transformBounds(rotation(Math.PI / 2), { x: 2, y: 3, width: 4, height: 2 }),
    { x: -5, y: 2, width: 2, height: 4 },
  );
  assert.deepEqual(
    transformBounds(scaling(-2, 3), { x: 1, y: 2, width: 4, height: 5 }),
    { x: -10, y: 6, width: 8, height: 15 },
  );
  const shear = { a: 1, b: 0, c: -2, d: 1, tx: 3, ty: -4 };
  assert.deepEqual(
    transformBounds(shear, { x: 1, y: 2, width: 4, height: 3 }),
    { x: -6, y: -2, width: 10, height: 3 },
  );
  assert.deepEqual(
    transformBounds(translation(2, 3), { x: 1, y: 2, width: 0, height: 0 }),
    { x: 3, y: 5, width: 0, height: 0 },
  );
});

test("intersection distinguishes positive area from empty, touching and disjoint regions", () => {
  const a = { x: 0, y: 0, width: 10, height: 10 };
  const overlap = { x: 5, y: 3, width: 10, height: 4 };
  assert.deepEqual(intersectRects(a, overlap), {
    x: 5,
    y: 3,
    width: 5,
    height: 4,
  });
  assert.deepEqual(intersectRects(overlap, a), {
    x: 5,
    y: 3,
    width: 5,
    height: 4,
  });
  assert.deepEqual(intersectRects(a, a), a);
  for (const b of [
    { x: 10, y: 2, width: 4, height: 4 },
    { x: 10, y: 10, width: 4, height: 4 },
    { x: 2, y: 10, width: 4, height: 4 },
    { x: 20, y: 20, width: 4, height: 4 },
    { x: 2, y: 2, width: 0, height: 4 },
    { x: 2, y: 2, width: 4, height: 0 },
  ])
    assert.equal(intersectRects(a, b), null);
});

test("core operations do not mutate their inputs or shared identity", () => {
  const point = Object.freeze({ x: 2, y: 3 });
  const rect = Object.freeze({ x: 2, y: 3, width: 4, height: 5 });
  const transform = Object.freeze(translation(10, -2));
  assert.notEqual(transformPoint(IDENTITY, point), point);
  transformPoint(transform, point);
  transformBounds(transform, rect);
  intersectRects(rect, rect);
  compose(transform, IDENTITY);
  compose(IDENTITY, transform);
  assert.deepEqual(point, { x: 2, y: 3 });
  assert.deepEqual(rect, { x: 2, y: 3, width: 4, height: 5 });
  assert.deepEqual(transform, { a: 1, b: 0, c: 0, d: 1, tx: 10, ty: -2 });
  assert.equal(Object.isFrozen(IDENTITY), true);
});
