import test from "node:test";
import assert from "node:assert/strict";
import {
  clampCornerRadius,
  roundedRectDistance,
  distanceToCoverage,
  roundedRectCoverage,
} from "../src/core/shapes.ts";

function approximately(actual, expected, tolerance = 1e-12) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `expected ${expected}, got ${actual}`,
  );
}

test("corner radius stays between zero and half the shorter side", () => {
  assert.equal(clampCornerRadius(100, 60, 10), 10);
  assert.equal(clampCornerRadius(100, 60, -10), 0);
  assert.equal(clampCornerRadius(100, 60, 100), 30);
  assert.equal(clampCornerRadius(60, 100, 100), 30);
  assert.equal(clampCornerRadius(0, 60, 10), 0);
  assert.equal(clampCornerRadius(100, 0, 10), 0);
  assert.equal(clampCornerRadius(-10, 60, 10), 0);
});

test("distance is negative inside and measures straight edges in local units", () => {
  assert.equal(roundedRectDistance({ x: 50, y: 30 }, 100, 60, 10), -30);
  assert.equal(roundedRectDistance({ x: 50, y: 0 }, 100, 60, 10), 0);
  assert.equal(roundedRectDistance({ x: 0, y: 30 }, 100, 60, 10), 0);
  assert.equal(roundedRectDistance({ x: 50, y: 5 }, 100, 60, 10), -5);
  assert.equal(roundedRectDistance({ x: 50, y: -3 }, 100, 60, 10), 3);
});

test("rounded corners follow circular arcs with known distances", () => {
  // The top-left arc is centered at (10, 10). These offsets form 3-4-5 triangles.
  approximately(roundedRectDistance({ x: 4, y: 2 }, 100, 60, 10), 0);
  approximately(roundedRectDistance({ x: 7, y: 6 }, 100, 60, 10), -5);
  approximately(roundedRectDistance({ x: 1, y: -2 }, 100, 60, 10), 5);
  approximately(
    roundedRectDistance({ x: 0, y: 0 }, 100, 60, 10),
    Math.sqrt(200) - 10,
  );
  assert.equal(roundedRectDistance({ x: 10, y: 10 }, 100, 60, 10), -10);
});

test("zero and negative radii give a rectangle, while large radii give a capsule", () => {
  for (const radius of [0, -10]) {
    assert.equal(roundedRectDistance({ x: 0, y: 0 }, 100, 60, radius), 0);
    assert.equal(roundedRectDistance({ x: -3, y: -4 }, 100, 60, radius), 5);
    assert.equal(roundedRectDistance({ x: 50, y: 30 }, 100, 60, radius), -30);
  }
  assert.equal(roundedRectDistance({ x: -3, y: -4 }, 100, 60), 5);
  approximately(roundedRectDistance({ x: 12, y: 6 }, 100, 60, 100), 0);
  assert.equal(roundedRectDistance({ x: 0, y: 30 }, 100, 60, 100), 0);
});

test("distance coverage has a linear transition centered on the boundary", () => {
  for (const [distance, expected] of [
    [-2, 1],
    [-0.5, 1],
    [-0.25, 0.75],
    [0, 0.5],
    [0.25, 0.25],
    [0.5, 0],
    [2, 0],
  ])
    assert.equal(distanceToCoverage(distance, 1), expected);
  assert.equal(distanceToCoverage(0.5, 2), 0.25);
  assert.equal(distanceToCoverage(-0.5, 2), 0.75);
});

test("coverage remains finite when the distance slope is zero", () => {
  for (const pixelWidth of [0, 1e-8]) {
    assert.equal(distanceToCoverage(0, pixelWidth), 0.5);
    assert.equal(distanceToCoverage(-1e-6, pixelWidth), 1);
    assert.equal(distanceToCoverage(1e-6, pixelWidth), 0);
    approximately(distanceToCoverage(2.5e-7, pixelWidth), 0.25);
  }
});

test("rounded rectangle coverage includes the edge transition and excludes empty shapes", () => {
  assert.equal(roundedRectCoverage({ x: 50, y: 30 }, 100, 60, 10, 1), 1);
  approximately(roundedRectCoverage({ x: 4, y: 2 }, 100, 60, 10, 1), 0.5);
  assert.equal(roundedRectCoverage({ x: 50, y: -0.25 }, 100, 60, 10, 1), 0.25);
  assert.equal(roundedRectCoverage({ x: 0, y: 0 }, 100, 60, 10, 1), 0);
  for (const [width, height] of [
    [0, 60],
    [100, 0],
    [0, 0],
    [-1, 60],
    [100, -1],
  ]) {
    assert.equal(roundedRectCoverage({ x: 0, y: 0 }, width, height, 10, 1), 0);
  }
});

test("zero dimensions have geometric distance even though their coverage is empty", () => {
  assert.equal(roundedRectDistance({ x: 3, y: 30 }, 0, 60, 10), 3);
  assert.equal(roundedRectDistance({ x: 3, y: -4 }, 0, 60, 10), 5);
  assert.equal(roundedRectDistance({ x: 3, y: 4 }, 0, 0, 10), 5);
});

test("shape distance and coverage are symmetric and leave points unchanged", () => {
  for (const point of [
    Object.freeze({ x: 4, y: 2 }),
    Object.freeze({ x: -3, y: 24 }),
    Object.freeze({ x: 37, y: 15 }),
  ]) {
    const original = { ...point };
    const distance = roundedRectDistance(point, 100, 60, 10);
    const coverage = roundedRectCoverage(point, 100, 60, 10, 1);
    for (const reflected of [
      { x: 100 - point.x, y: point.y },
      { x: point.x, y: 60 - point.y },
      { x: 100 - point.x, y: 60 - point.y },
    ]) {
      approximately(roundedRectDistance(reflected, 100, 60, 10), distance);
      approximately(roundedRectCoverage(reflected, 100, 60, 10, 1), coverage);
    }
    assert.deepEqual(point, original);
  }
});
