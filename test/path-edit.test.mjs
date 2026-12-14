import assert from "node:assert/strict";
import test from "node:test";
import {
  hitPathPoint,
  movePathPoint,
  pathEditorPoints,
  relatedPathPoints,
  samePathPoint,
  translatePathPoints,
} from "../src/core/path-edit.ts";
import { isValidVectorGraphic } from "../src/core/path.ts";
import {
  circle,
  close,
  cubic,
  line,
  move,
  strokeIcon,
} from "../src/icons/path-helpers.ts";

const ref = (commandIndex, part = "to", shapeIndex = 0) => ({
  shapeIndex,
  commandIndex,
  part,
});
const open = () =>
  strokeIcon(
    [move(0, 0), cubic(2, 0, 4, 0, 6, 0), cubic(8, 0, 10, 0, 12, 0)],
    [move(0, 0), line(8, 8)],
  );
function freeze(value) {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

test("moving an anchor preserves attached handle offsets and leaves the snapshot immutable", () => {
  const original = freeze(open());
  const before = structuredClone(original);
  const edited = movePathPoint(original, ref(1), { x: 6, y: 3 });
  const path = edited.shapes[0].path;
  assert.deepEqual(path[1], cubic(2, 0, 4, 3, 6, 3));
  assert.deepEqual(path[2], cubic(8, 3, 10, 0, 12, 0));
  assert.equal(path[0], original.shapes[0].path[0]);
  assert.equal(edited.shapes[1], original.shapes[1]);
  assert.equal(edited.shapes[0].stroke, original.shapes[0].stroke);
  assert.equal(edited.viewBox, original.viewBox);
  assert.deepEqual(original, before);
  assert.equal(isValidVectorGraphic(edited), true);
  assert.deepEqual(
    relatedPathPoints(original, ref(1)).map(({ ref }) => ref),
    [ref(1), ref(1, "control2"), ref(2, "control1")],
  );
});

test("moving a Bézier control changes only that control and relates it to its own anchor", () => {
  const original = freeze(open());
  const edited = movePathPoint(original, ref(2, "control1"), { x: 9, y: 4 });
  assert.deepEqual(edited.shapes[0].path[2], cubic(9, 4, 10, 0, 12, 0));
  assert.equal(edited.shapes[0].path[1], original.shapes[0].path[1]);
  assert.equal(edited.shapes[1], original.shapes[1]);
  const related = relatedPathPoints(edited, ref(2, "control1"));
  assert.deepEqual(
    related.map(({ ref }) => ref),
    [ref(1), ref(1, "control2"), ref(2, "control1")],
  );
  assert.deepEqual(
    related.find((point) => samePathPoint(point.ref, ref(2, "control1")))
      .anchor,
    { x: 6, y: 0 },
  );
});

test("closed cubic seams are one anchor and move both endpoint copies and both handles", () => {
  const original = freeze(strokeIcon(circle(12, 12, 6)));
  const points = pathEditorPoints(original);
  assert.equal(points.filter((point) => point.kind === "anchor").length, 4);
  assert.equal(points.filter((point) => point.kind === "control").length, 8);
  assert.ok(!points.some((point) => samePathPoint(point.ref, ref(4))));
  const destination = { x: 20, y: 14 };
  const edited = movePathPoint(original, ref(0), destination);
  const path = edited.shapes[0].path;
  assert.deepEqual(path[0].to, destination);
  assert.deepEqual(path[4].to, destination);
  for (const [index, part] of [
    [1, "control1"],
    [4, "control2"],
  ]) {
    assert.deepEqual(path[index][part], {
      x: original.shapes[0].path[index][part].x + 2,
      y: original.shapes[0].path[index][part].y + 2,
    });
  }
  assert.deepEqual(
    movePathPoint(original, ref(4), destination),
    edited,
    "an explicit seam ref aliases the move command",
  );
  assert.deepEqual(
    relatedPathPoints(original, ref(4)).map(({ ref }) => ref),
    [ref(0), ref(1, "control1"), ref(4, "control2")],
  );
  assert.equal(
    pathEditorPoints(edited).filter((point) => point.kind === "anchor").length,
    4,
  );
});

test("coincident coordinates never join independent shapes, contours, or an open return", () => {
  const original = freeze(
    strokeIcon(
      [
        move(0, 0),
        cubic(2, 0, 2, 2, 0, 0),
        close(),
        move(0, 0),
        cubic(-2, 0, -2, -2, 0, 0),
        close(),
        move(0, 0),
        line(2, 2),
        line(0, 0),
      ],
      [move(0, 0), cubic(0, 3, 3, 3, 3, 0)],
    ),
  );
  const points = pathEditorPoints(original).filter(
    (point) => point.kind === "anchor",
  );
  assert.deepEqual(
    points.map(({ ref }) => ref),
    [ref(0), ref(3), ref(6), ref(7), ref(8), ref(0, "to", 1), ref(1, "to", 1)],
  );
  const edited = movePathPoint(original, ref(0), { x: 1, y: 1 });
  assert.deepEqual(edited.shapes[0].path[1], cubic(3, 1, 3, 3, 1, 1));
  assert.deepEqual(
    edited.shapes[0].path.slice(2),
    original.shapes[0].path.slice(2),
  );
  assert.equal(edited.shapes[1], original.shapes[1]);
  const implicitClose = strokeIcon([
    move(0, 0),
    line(4, 0),
    line(4, 4),
    close(),
  ]);
  assert.equal(pathEditorPoints(implicitClose).length, 3);
  assert.deepEqual(
    movePathPoint(implicitClose, ref(0), { x: 1, y: 1 }).shapes[0].path[2],
    line(4, 4),
  );
});

test("stale refs, no-op positions, nonfinite input and overflowing handle translations are safe no-ops", () => {
  const original = freeze(open());
  for (const invalid of [
    ref(-1),
    ref(200),
    ref(1, "to", 20),
    ref(0, "control1"),
    ref(0.5),
    ref(NaN),
  ]) {
    assert.equal(movePathPoint(original, invalid, { x: 2, y: 2 }), original);
    assert.deepEqual(relatedPathPoints(original, invalid), []);
  }
  for (const point of [
    { x: NaN, y: 2 },
    { x: 1, y: Infinity },
    { x: 0, y: 0 },
  ]) {
    assert.equal(movePathPoint(original, ref(0), point), original);
  }
  const overflow = strokeIcon([
    move(0, 0),
    cubic(Number.MAX_VALUE, 0, 2, 0, 4, 0),
  ]);
  assert.equal(
    movePathPoint(overflow, ref(0), { x: Number.MAX_VALUE, y: 0 }),
    overflow,
  );
  const hugeDelta = strokeIcon([move(-Number.MAX_VALUE, 0)]);
  assert.equal(
    movePathPoint(hugeDelta, ref(0), { x: Number.MAX_VALUE, y: 0 }),
    hugeDelta,
  );
  const invalidGraphic = { ...original, shapes: [{ path: [line(1, 1)] }] };
  assert.deepEqual(pathEditorPoints(invalidGraphic), []);
  assert.equal(
    movePathPoint(invalidGraphic, ref(0), { x: 2, y: 2 }),
    invalidGraphic,
  );
});

test("point hit testing uses screen-space distance with stable ties and inclusive radius", () => {
  const points = pathEditorPoints(strokeIcon([move(10, 10), line(20, 10)]));
  assert.equal(hitPathPoint(points, { x: 15, y: 10 }, 5), points[0]);
  assert.equal(hitPathPoint(points, { x: 17, y: 10 }, 5), points[1]);
  assert.equal(hitPathPoint(points, { x: 15, y: 10 }, 4), undefined);
  assert.equal(hitPathPoint(points, { x: 10, y: 10 }, 0), points[0]);
  assert.equal(hitPathPoint(points, { x: NaN, y: 10 }, 5), undefined);
  assert.equal(hitPathPoint(points, { x: 10, y: 10 }, -1), undefined);
});

test("translating adjacent anchors preserves their spacing and moves each attached handle once", () => {
  const original = freeze(open());
  const before = structuredClone(original);
  const edited = translatePathPoints(
    original,
    [ref(0), ref(1), ref(1), ref(1, "control1"), ref(1, "control2")],
    { x: 2, y: 3 },
  );
  assert.deepEqual(edited.shapes[0].path, [
    move(2, 3),
    cubic(4, 3, 6, 3, 8, 3),
    cubic(10, 3, 10, 0, 12, 0),
  ]);
  assert.equal(edited.shapes[1], original.shapes[1]);
  assert.equal(edited.shapes[0].stroke, original.shapes[0].stroke);
  assert.equal(
    edited.shapes[0].path[2].control2,
    original.shapes[0].path[2].control2,
  );
  assert.equal(edited.shapes[0].path[2].to, original.shapes[0].path[2].to);
  assert.equal(edited.viewBox, original.viewBox);
  assert.deepEqual(original, before);
  assert.equal(isValidVectorGraphic(edited), true);
});

test("translation canonicalizes closed seams and duplicate selections before moving handles", () => {
  const original = freeze(strokeIcon(circle(12, 12, 6)));
  const delta = { x: 2, y: -3 };
  const edited = translatePathPoints(
    original,
    [ref(4), ref(0), ref(1), ref(4, "control2")],
    delta,
  );
  const path = edited.shapes[0].path;
  const selected = [ref(0), ref(1)];
  for (const point of pathEditorPoints(original)) {
    const moves = selected.some(
      (ref) =>
        samePathPoint(ref, point.ref) || samePathPoint(ref, point.anchorRef),
    );
    assert.deepEqual(
      path[point.ref.commandIndex][point.ref.part],
      moves
        ? { x: point.point.x + delta.x, y: point.point.y + delta.y }
        : point.point,
    );
  }
  assert.deepEqual(path[4].to, path[0].to);
  assert.equal(
    pathEditorPoints(edited).filter((point) => point.kind === "anchor").length,
    4,
  );
  assert.deepEqual(
    translatePathPoints(original, [ref(0), ref(1)], delta),
    edited,
  );
});

test("multi-shape and multi-contour translations keep coincident independent anchors separate", () => {
  const original = freeze(
    strokeIcon(
      [
        move(0, 0),
        cubic(2, 0, 2, 2, 0, 0),
        close(),
        move(0, 0),
        cubic(-2, 0, -2, -2, 0, 0),
        close(),
      ],
      [move(0, 0), cubic(0, 3, 3, 3, 3, 0)],
      [move(0, 0), line(2, 2)],
    ),
  );
  const edited = translatePathPoints(original, [ref(0), ref(0, "to", 1)], {
    x: 1,
    y: 2,
  });
  assert.deepEqual(edited.shapes[0].path.slice(0, 3), [
    move(1, 2),
    cubic(3, 2, 3, 4, 1, 2),
    close(),
  ]);
  for (let i = 3; i < original.shapes[0].path.length; i++)
    assert.equal(edited.shapes[0].path[i], original.shapes[0].path[i]);
  assert.deepEqual(edited.shapes[1].path, [
    move(1, 2),
    cubic(1, 5, 3, 3, 3, 0),
  ]);
  assert.equal(edited.shapes[2], original.shapes[2]);
});

test("explicit control translations leave anchors and unselected handles alone", () => {
  const original = freeze(open());
  const edited = translatePathPoints(
    original,
    [ref(1, "control1"), ref(2, "control2")],
    { x: -1, y: 4 },
  );
  assert.deepEqual(edited.shapes[0].path, [
    move(0, 0),
    cubic(1, 4, 4, 0, 6, 0),
    cubic(8, 0, 9, 4, 12, 0),
  ]);
  assert.equal(edited.shapes[0].path[0], original.shapes[0].path[0]);
  assert.equal(edited.shapes[1], original.shapes[1]);
});

test("translation ignores stale refs and rejects nonfinite or overflowing edits atomically", () => {
  const original = freeze(open());
  const stale = [
    ref(-1),
    ref(200),
    ref(1, "to", 20),
    ref(0, "control1"),
    ref(0.5),
    ref(NaN),
  ];
  assert.equal(translatePathPoints(original, stale, { x: 2, y: 2 }), original);
  assert.deepEqual(
    translatePathPoints(original, [...stale, ref(0)], { x: 2, y: 2 }),
    translatePathPoints(original, [ref(0)], { x: 2, y: 2 }),
  );
  for (const delta of [
    { x: NaN, y: 2 },
    { x: 1, y: Infinity },
    { x: 0, y: 0 },
  ]) {
    assert.equal(
      translatePathPoints(original, [ref(0), ref(1)], delta),
      original,
    );
  }
  assert.equal(translatePathPoints(original, [], { x: 2, y: 2 }), original);
  const overflow = freeze(
    strokeIcon(
      [move(0, 0), cubic(Number.MAX_VALUE, 0, 2, 0, 4, 0)],
      [move(0, 0), line(2, 2)],
    ),
  );
  assert.equal(
    translatePathPoints(overflow, [ref(0, "to", 1), ref(0)], {
      x: Number.MAX_VALUE,
      y: 0,
    }),
    overflow,
  );
  const hugeAnchor = freeze(strokeIcon([move(Number.MAX_VALUE, 0)]));
  assert.equal(
    translatePathPoints(hugeAnchor, [ref(0)], { x: Number.MAX_VALUE, y: 0 }),
    hugeAnchor,
  );
  const invalidGraphic = { ...original, shapes: [{ path: [line(1, 1)] }] };
  assert.equal(
    translatePathPoints(invalidGraphic, [ref(0)], { x: 2, y: 2 }),
    invalidGraphic,
  );
});
