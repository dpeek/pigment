import test from "node:test";
import assert from "node:assert/strict";
import { deletePathAnchors } from "../src/core/path-delete.ts";
import { pathEditorPoints } from "../src/core/path-edit.ts";
import { isValidVectorGraphic } from "../src/core/path.ts";
import {
  circle,
  close,
  cubic,
  line,
  move,
  strokeIcon,
} from "../src/icons/path-helpers.ts";

const ref = (commandIndex, shapeIndex = 0, part = "to") => ({
  shapeIndex,
  commandIndex,
  part,
});
function freeze(value) {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

test("deleting an interior anchor reconnects neighboring lines and preserves unaffected data", () => {
  const original = freeze(
    strokeIcon(
      [move(0, 0), line(4, 2), line(8, 0), line(12, 3)],
      [move(3, 3), line(5, 5)],
    ),
  );
  const before = structuredClone(original);
  const edited = deletePathAnchors(original, [ref(1), ref(1)]);
  assert.deepEqual(edited.shapes[0].path, [
    move(0, 0),
    line(8, 0),
    line(12, 3),
  ]);
  assert.equal(edited.shapes[0].path[0], original.shapes[0].path[0]);
  assert.equal(edited.shapes[0].path[2], original.shapes[0].path[3]);
  assert.equal(edited.shapes[0].stroke, original.shapes[0].stroke);
  assert.equal(edited.shapes[1], original.shapes[1]);
  assert.equal(edited.viewBox, original.viewBox);
  assert.deepEqual(original, before);
  assert.equal(isValidVectorGraphic(edited), true);
});

test("open endpoints truncate cleanly and the first surviving anchor becomes move", () => {
  const original = strokeIcon([
    move(0, 0),
    cubic(1, 0, 2, 2, 3, 2),
    line(6, 3),
    line(10, 5),
  ]);
  const first = deletePathAnchors(original, [ref(0)]);
  assert.deepEqual(first.shapes[0].path, [move(3, 2), line(6, 3), line(10, 5)]);
  assert.equal(first.shapes[0].path[1], original.shapes[0].path[2]);
  assert.deepEqual(
    deletePathAnchors(original, [ref(3)]).shapes[0].path,
    original.shapes[0].path.slice(0, -1),
  );
  assert.deepEqual(
    deletePathAnchors(original, [ref(0), ref(3)]).shapes[0].path,
    [move(3, 2), line(6, 3)],
  );
  assert.deepEqual(
    deletePathAnchors(original, [ref(0), ref(1), ref(3)]).shapes[0].path,
    [move(6, 3)],
  );
});

test("simultaneous curve deletion retains only handles attached to the surviving endpoints", () => {
  const original = strokeIcon([
    move(0, 0),
    cubic(1, 2, 3, 5, 4, 4),
    cubic(5, 3, 6, 8, 8, 7),
    cubic(9, 6, 11, 1, 12, 0),
    line(15, 0),
  ]);
  const edited = deletePathAnchors(original, [ref(1), ref(2)]);
  assert.deepEqual(edited.shapes[0].path, [
    move(0, 0),
    cubic(1, 2, 11, 1, 12, 0),
    line(15, 0),
  ]);
  assert.equal(
    edited.shapes[0].path[1].control1,
    original.shapes[0].path[1].control1,
  );
  assert.equal(
    edited.shapes[0].path[1].control2,
    original.shapes[0].path[3].control2,
  );
  assert.deepEqual(
    deletePathAnchors(original, [ref(1), ref(3)]).shapes[0].path,
    [move(0, 0), cubic(1, 2, 6, 8, 8, 7), cubic(9, 6, 15, 0, 15, 0)],
  );
});

test("mixed line and curve bridges collapse missing handles onto surviving anchors", () => {
  const intoCurve = strokeIcon([
    move(0, 0),
    line(4, 2),
    cubic(5, 3, 7, 1, 8, 0),
  ]);
  assert.deepEqual(deletePathAnchors(intoCurve, [ref(1)]).shapes[0].path, [
    move(0, 0),
    cubic(0, 0, 7, 1, 8, 0),
  ]);
  const fromCurve = strokeIcon([
    move(0, 0),
    cubic(1, 2, 3, 3, 4, 2),
    line(8, 0),
  ]);
  assert.deepEqual(deletePathAnchors(fromCurve, [ref(1)]).shapes[0].path, [
    move(0, 0),
    cubic(1, 2, 8, 0, 8, 0),
  ]);
  const buriedCurve = strokeIcon([
    move(0, 0),
    line(3, 0),
    cubic(4, 2, 5, 2, 6, 0),
    line(9, 0),
  ]);
  assert.deepEqual(
    deletePathAnchors(buriedCurve, [ref(1), ref(2)]).shapes[0].path,
    [move(0, 0), line(9, 0)],
  );
});

test("implicit closed contours retain closure through start, last, and wraparound deletions", () => {
  const original = strokeIcon([
    move(0, 0),
    line(8, 0),
    line(8, 8),
    line(0, 8),
    close(),
  ]);
  const first = deletePathAnchors(original, [ref(0)]);
  assert.deepEqual(first.shapes[0].path, [
    move(8, 0),
    line(8, 8),
    line(0, 8),
    line(8, 0),
    close(),
  ]);
  assert.deepEqual(deletePathAnchors(original, [ref(3)]).shapes[0].path, [
    move(0, 0),
    line(8, 0),
    line(8, 8),
    line(0, 0),
    close(),
  ]);
  assert.deepEqual(
    deletePathAnchors(original, [ref(0), ref(3)]).shapes[0].path,
    [move(8, 0), line(8, 8), line(8, 0), close()],
  );
  assert.equal(
    pathEditorPoints(first).filter((point) => point.kind === "anchor").length,
    3,
  );
  assert.equal(isValidVectorGraphic(first), true);
});

test("explicit closed seams are one anchor and curve handles reconnect across the seam", () => {
  const original = freeze(strokeIcon(circle(12, 12, 6)));
  const fromStart = deletePathAnchors(original, [ref(0)]);
  assert.deepEqual(deletePathAnchors(original, [ref(4)]), fromStart);
  assert.deepEqual(deletePathAnchors(original, [ref(0), ref(4)]), fromStart);
  const path = fromStart.shapes[0].path;
  assert.deepEqual(path[0], move(12, 18));
  assert.equal(path[1], original.shapes[0].path[2]);
  assert.equal(path[2], original.shapes[0].path[3]);
  assert.equal(path[3].control1, original.shapes[0].path[4].control1);
  assert.equal(path[3].control2, original.shapes[0].path[1].control2);
  assert.deepEqual(path[3].to, path[0].to);
  assert.equal(path.at(-1).type, "close");
  assert.equal(
    pathEditorPoints(fromStart).filter((point) => point.kind === "anchor")
      .length,
    3,
  );
  const wraparound = deletePathAnchors(original, [ref(0), ref(3)]).shapes[0]
    .path;
  assert.equal(wraparound[2].control1, original.shapes[0].path[3].control1);
  assert.equal(wraparound[2].control2, original.shapes[0].path[1].control2);
  assert.deepEqual(wraparound[2].to, wraparound[0].to);
  assert.equal(isValidVectorGraphic(fromStart), true);
});

test("coincident independent contours and shapes stay separate during simultaneous deletion", () => {
  const original = freeze(
    strokeIcon(
      [
        move(0, 0),
        line(4, 0),
        line(0, 0),
        close(),
        move(0, 0),
        line(0, 4),
        line(4, 4),
        move(0, 0),
        line(-4, 0),
      ],
      [move(0, 0), line(9, 9)],
    ),
  );
  const edited = deletePathAnchors(original, [ref(0), ref(5)]);
  assert.deepEqual(edited.shapes[0].path, [
    move(4, 0),
    move(0, 0),
    line(4, 4),
    move(0, 0),
    line(-4, 0),
  ]);
  assert.equal(edited.shapes[1], original.shapes[1]);
  assert.equal(edited.shapes[0].path.at(-2), original.shapes[0].path.at(-2));
  assert.equal(isValidVectorGraphic(edited), true);
});

test("one remaining closed anchor becomes move only and deleting all anchors keeps empty shapes", () => {
  const original = strokeIcon(
    [move(0, 0), line(8, 0), line(8, 8), close()],
    [move(2, 2)],
  );
  assert.deepEqual(
    deletePathAnchors(original, [ref(1), ref(2)]).shapes[0].path,
    [move(0, 0)],
  );
  const empty = deletePathAnchors(original, [
    ref(0),
    ref(1),
    ref(2),
    ref(0, 1),
  ]);
  assert.equal(empty.shapes.length, 2);
  assert.deepEqual(
    empty.shapes.map((shape) => shape.path),
    [[], []],
  );
  assert.equal(empty.shapes[0].stroke, original.shapes[0].stroke);
  assert.equal(isValidVectorGraphic(empty), true);
  const loop = strokeIcon([move(0, 0), cubic(3, 4, -3, 4, 0, 0), close()]);
  assert.deepEqual(deletePathAnchors(loop, [ref(1)]).shapes[0].path, []);
});

test("controls, invalid refs and invalid graphics are no-ops without copying the document", () => {
  const original = freeze(
    strokeIcon([move(0, 0), cubic(1, 2, 3, 2, 4, 0), close()]),
  );
  for (const refs of [
    [],
    [ref(1, 0, "control1")],
    [ref(1, 0, "control2")],
    [ref(2)],
    [ref(-1)],
    [ref(100)],
    [ref(0.5)],
    [ref(NaN)],
    [ref(0, -1)],
    [ref(0, 100)],
  ]) {
    assert.equal(deletePathAnchors(original, refs), original);
  }
  assert.deepEqual(
    deletePathAnchors(original, [ref(1), ref(100), ref(0, 0, "control1")]),
    deletePathAnchors(original, [ref(1)]),
  );
  const invalid = { ...original, shapes: [{ path: [line(2, 3)] }] };
  assert.equal(deletePathAnchors(invalid, [ref(0)]), invalid);
});

test("deletion preserves modes on surviving rebuilt endpoints and promoted moves", () => {
  const original = freeze(
    strokeIcon([
      { ...move(0, 0), handleMode: "free" },
      { ...cubic(2, 0, 4, 0, 6, 0), handleMode: "aligned" },
      { ...cubic(8, 0, 10, 0, 12, 0), handleMode: "mirrored" },
      { ...cubic(14, 0, 16, 0, 18, 0), handleMode: "free" },
    ]),
  );
  const path = deletePathAnchors(original, [ref(1)]).shapes[0].path;
  assert.equal(path[1].handleMode, "mirrored");
  assert.equal(path[1].control2, original.shapes[0].path[2].control2);
  assert.equal(path[2], original.shapes[0].path[3]);
  const promoted = deletePathAnchors(original, [ref(0)]).shapes[0].path;
  assert.deepEqual(promoted[0], { ...move(6, 0), handleMode: "aligned" });
  const lone = deletePathAnchors(original, [ref(0), ref(1), ref(3)]).shapes[0]
    .path;
  assert.deepEqual(lone, [{ ...move(12, 0), handleMode: "mirrored" }]);
  const lines = strokeIcon([
    move(0, 0),
    line(4, 4),
    { ...line(8, 0), handleMode: "free" },
  ]);
  assert.equal(
    deletePathAnchors(lines, [ref(1)]).shapes[0].path[1].handleMode,
    "free",
  );
});

test("closed-seam deletion promotes the surviving anchor mode without copying it onto the return edge", () => {
  const commands = circle(12, 12, 6);
  commands[1] = { ...commands[1], handleMode: "mirrored" };
  const original = freeze(strokeIcon(commands));
  const path = deletePathAnchors(original, [ref(0)]).shapes[0].path;
  assert.equal(path[0].type, "move");
  assert.equal(path[0].handleMode, "mirrored");
  assert.equal(path[3].type, "cubic");
  assert.equal(path[3].handleMode, undefined);
  assert.deepEqual(path[3].to, path[0].to);
  assert.equal(path[3].control2, original.shapes[0].path[1].control2);
});
