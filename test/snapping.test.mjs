import test from "node:test";
import assert from "node:assert/strict";
import {
  SNAP_DISTANCE,
  SNAP_REACH,
  snapTranslation,
} from "../src/core/snapping.ts";

const box = (x, y, width = 20, height = 20) => ({ x, y, width, height });
const moving = box(0, 0);

test("translation snaps edges, cross-edges and centers to the nearest candidate", () => {
  const edge = snapTranslation(
    moving,
    { x: 77, y: 0 },
    [box(100, 50, 40, 20)],
    1,
  );
  assert.deepEqual(edge, {
    delta: { x: 80, y: 0 },
    guides: [{ axis: "x", position: 100, start: 0, end: 70 }],
  });
  const center = snapTranslation(
    moving,
    { x: 87, y: 0 },
    [box(70, 50, 60, 20)],
    1,
  );
  assert.deepEqual(center, {
    delta: { x: 90, y: 0 },
    guides: [{ axis: "x", position: 100, start: 0, end: 70 }],
  });
  const nearest = snapTranslation(
    moving,
    { x: 77, y: 0 },
    [box(103, 50, 40), box(98, 50, 40)],
    1,
  );
  assert.equal(nearest.delta.x, 78);
  assert.deepEqual(
    nearest.guides.map((guide) => guide.position),
    [98],
  );
});

test("snap distance and nearby search reach stay fixed in screen pixels at every zoom", () => {
  for (const zoom of [0.1, 0.5, 1, 2, 8]) {
    const scale = (rect) =>
      Object.fromEntries(
        Object.entries(rect).map(([key, value]) => [key, value / zoom]),
      );
    const bounds = scale(moving);
    const target = scale(box(100, 50, 40));
    const atThreshold = snapTranslation(
      bounds,
      { x: (80 - SNAP_DISTANCE) / zoom, y: 0 },
      [target],
      zoom,
    );
    assert.ok(Math.abs(atThreshold.delta.x * zoom - 80) < 1e-9);
    const outside = { x: (80 - SNAP_DISTANCE - 0.01) / zoom, y: 0 };
    assert.deepEqual(snapTranslation(bounds, outside, [target], zoom), {
      delta: outside,
      guides: [],
    });
    const tooFar = scale(box(100, 20 + SNAP_REACH + 0.01, 40));
    const delta = { x: 77 / zoom, y: 0 };
    assert.deepEqual(snapTranslation(bounds, delta, [tooFar], zoom), {
      delta,
      guides: [],
    });
  }
});

test("guides use final bounds after both corrections and merge identical alignment lines", () => {
  const result = snapTranslation(
    moving,
    { x: 77, y: 77 },
    [box(100, 100, 40, 40), box(100, 150, 40, 20)],
    1,
  );
  assert.deepEqual(result.delta, { x: 80, y: 80 });
  assert.deepEqual(result.guides, [
    { axis: "x", position: 100, start: 80, end: 170 },
    { axis: "y", position: 100, start: 80, end: 140 },
  ]);
  const overlap = snapTranslation(moving, { x: 98, y: 98 }, [box(100, 100)], 1);
  assert.deepEqual(overlap.delta, { x: 100, y: 100 });
  assert.deepEqual(
    overlap.guides,
    [
      { axis: "x", position: 100, start: 100, end: 120 },
      { axis: "y", position: 100, start: 100, end: 120 },
    ],
    "show at most one winning guide per axis even when all edges align",
  );
});

test("equal-distance ties favor nearer perpendicular targets and then numeric position", () => {
  const near = box(99, 40, 40),
    far = box(95, 120, 40);
  const delta = { x: 77, y: 0 };
  for (const targets of [
    [far, near],
    [near, far],
  ])
    assert.equal(snapTranslation(moving, delta, targets, 1).delta.x, 79);
  const low = box(95, 40, 40),
    high = box(99, 40, 40);
  assert.deepEqual(
    snapTranslation(moving, delta, [high, low], 1),
    snapTranslation(moving, delta, [low, high], 1),
  );
  assert.equal(snapTranslation(moving, delta, [high, low], 1).delta.x, 75);
});

test("invalid inputs cannot produce snapped coordinates or guide data", () => {
  const delta = { x: 77, y: 0 };
  for (const bounds of [
    box(0, 0, 0, 20),
    box(0, 0, -1, 20),
    box(NaN, 0),
    box(0, 0, Infinity),
    box(1e308, 0, 1e308),
  ]) {
    assert.deepEqual(snapTranslation(bounds, delta, [box(100, 50, 40)], 1), {
      delta,
      guides: [],
    });
  }
  for (const zoom of [0, -1, NaN, Infinity, Number.MIN_VALUE]) {
    assert.deepEqual(snapTranslation(moving, delta, [box(100, 50, 40)], zoom), {
      delta,
      guides: [],
    });
  }
  const invalidDelta = { x: Infinity, y: 0 };
  assert.deepEqual(
    snapTranslation(moving, invalidDelta, [box(100, 50, 40)], 1),
    { delta: invalidDelta, guides: [] },
  );
  assert.deepEqual(
    snapTranslation(
      moving,
      delta,
      [box(100, Infinity), box(100, 50, 0), box(100, 50, 40)],
      1,
    ),
    snapTranslation(moving, delta, [box(100, 50, 40)], 1),
  );
});

test("snapping reads frozen geometry and returns the original delta when no target qualifies", () => {
  const bounds = Object.freeze(box(-50, -30));
  const delta = Object.freeze({ x: 77, y: 0 });
  const targets = Object.freeze([Object.freeze(box(50, 20, 40))]);
  const before = structuredClone({ bounds, delta, targets });
  const result = snapTranslation(bounds, delta, targets, 1);
  assert.deepEqual(result.delta, { x: 80, y: 0 });
  assert.deepEqual({ bounds, delta, targets }, before);
  assert.equal(snapTranslation(bounds, delta, [], 1).delta, delta);
});
