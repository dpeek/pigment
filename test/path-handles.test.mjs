import test from "node:test";
import assert from "node:assert/strict";
import {
  editableHandleAnchors,
  movePathHandle,
  pathHandleMode,
  setPathHandleMode,
} from "../src/core/path-handles.ts";
import {
  isValidVectorGraphic,
  vectorGraphicEditKey,
  vectorGraphicKey,
} from "../src/core/path.ts";
import {
  pathEditorPoints,
  translatePathPoints,
} from "../src/core/path-edit.ts";
import {
  circle,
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
const fixture = () =>
  strokeIcon(
    [move(0, 0), cubic(1, 0, 4, 2, 6, 0), cubic(8, 0, 10, 3, 12, 0)],
    [move(1, 1), line(5, 5)],
  );
const point = (graphic, index, part) => graphic.shapes[0].path[index][part];
const near = (actual, expected) =>
  assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} ≈ ${expected}`);
function freeze(value) {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

test("two-handle eligibility follows topology and canonicalizes handles and closed seams", () => {
  const graphic = fixture();
  assert.deepEqual(
    editableHandleAnchors(graphic, [
      ref(0),
      ref(1),
      ref(1, "control2"),
      ref(2, "control1"),
      ref(2),
      ref(1),
    ]),
    [ref(1)],
  );
  const closed = strokeIcon(circle(12, 12, 6));
  assert.deepEqual(
    editableHandleAnchors(closed, [ref(4), ref(0), ref(4, "control2")]),
    [ref(0)],
  );
  const independent = strokeIcon(
    [move(0, 0), cubic(1, 0, 2, 0, 3, 0)],
    [move(3, 0), cubic(4, 0, 5, 0, 6, 0)],
  );
  assert.deepEqual(
    editableHandleAnchors(independent, [ref(1), ref(0, "to", 1)]),
    [],
  );
});

test("aligned mode preserves outgoing handle and the independent length of the incoming handle", () => {
  const original = freeze(fixture());
  const edited = setPathHandleMode(original, [ref(1)], "aligned");
  near(point(edited, 1, "control2").x, 6 - Math.sqrt(8));
  near(point(edited, 1, "control2").y, 0);
  assert.equal(point(edited, 2, "control1"), point(original, 2, "control1"));
  assert.equal(pathHandleMode(edited, ref(1)), "aligned");
  assert.equal(edited.shapes[1], original.shapes[1]);
  assert.equal(edited.shapes[0].path[0], original.shapes[0].path[0]);
  assert.equal(edited.shapes[0].stroke, original.shapes[0].stroke);
  assert.equal(edited.viewBox, original.viewBox);
  assert.equal(
    setPathHandleMode(edited, [ref(1)], "aligned"),
    edited,
    "reselecting a mode does not drift geometry or record an edit",
  );
  assert.equal(isValidVectorGraphic(edited), true);
});

test("a selected control determines the retained side when changing handle mode", () => {
  const original = fixture();
  const mirrored = setPathHandleMode(
    original,
    [ref(1), ref(1, "control2")],
    "mirrored",
  );
  assert.equal(point(mirrored, 1, "control2"), point(original, 1, "control2"));
  assert.deepEqual(point(mirrored, 2, "control1"), { x: 8, y: -2 });
  assert.equal(pathHandleMode(mirrored, ref(1, "control2")), "mirrored");
  assert.equal(pathHandleMode(mirrored, ref(2, "control1")), "mirrored");
});

test("dragging mirrored handles rotates and scales the opposite handle around a fixed anchor", () => {
  const original = setPathHandleMode(fixture(), [ref(1)], "mirrored");
  const edited = movePathHandle(original, ref(1, "control2"), { x: 7, y: 3 });
  assert.deepEqual(point(edited, 1, "control2"), { x: 7, y: 3 });
  assert.deepEqual(point(edited, 2, "control1"), { x: 5, y: -3 });
  assert.equal(point(edited, 1, "to"), point(original, 1, "to"));
  assert.equal(pathHandleMode(edited, ref(1)), "mirrored");
  const collapsed = movePathHandle(edited, ref(1, "control2"), { x: 6, y: 0 });
  assert.deepEqual(point(collapsed, 2, "control1"), { x: 6, y: 0 });
});

test("aligned drags keep the other length and a collapsed dragged handle keeps the opposite position", () => {
  const original = setPathHandleMode(fixture(), [ref(1)], "aligned");
  const edited = movePathHandle(original, ref(1, "control2"), { x: 6, y: 4 });
  assert.deepEqual(point(edited, 2, "control1"), { x: 6, y: -2 });
  const collapsed = movePathHandle(edited, ref(1, "control2"), { x: 6, y: 0 });
  assert.equal(point(collapsed, 2, "control1"), point(edited, 2, "control1"));
  const extended = movePathHandle(collapsed, ref(1, "control2"), {
    x: 9,
    y: 0,
  });
  assert.deepEqual(point(extended, 2, "control1"), { x: 4, y: 0 });
});

test("free mode changes only editing state and leaves handles independent", () => {
  const mirrored = setPathHandleMode(fixture(), [ref(1)], "mirrored");
  const free = setPathHandleMode(mirrored, [ref(1)], "free");
  assert.equal(vectorGraphicKey(free), vectorGraphicKey(mirrored));
  assert.notEqual(vectorGraphicEditKey(free), vectorGraphicEditKey(mirrored));
  const edited = movePathHandle(free, ref(1, "control2"), { x: 2, y: 5 });
  assert.equal(point(edited, 2, "control1"), point(free, 2, "control1"));
  const defaultFree = fixture();
  const explicitFree = {
    ...defaultFree,
    shapes: [
      {
        ...defaultFree.shapes[0],
        path: defaultFree.shapes[0].path.map((command) => ({
          ...command,
          handleMode: "free",
        })),
      },
      defaultFree.shapes[1],
    ],
  };
  assert.equal(
    vectorGraphicEditKey(defaultFree),
    vectorGraphicEditKey(explicitFree),
  );
  assert.equal(setPathHandleMode(defaultFree, [ref(1)], "free"), defaultFree);
});

test("closed seam modes live on the canonical anchor and govern both seam handles", () => {
  const original = strokeIcon(circle(12, 12, 6));
  const mirrored = setPathHandleMode(original, [ref(4)], "mirrored");
  assert.equal(mirrored.shapes[0].path[0].handleMode, "mirrored");
  assert.equal(mirrored.shapes[0].path[4].handleMode, undefined);
  assert.equal(pathHandleMode(mirrored, ref(4)), "mirrored");
  const edited = movePathHandle(mirrored, ref(4, "control2"), { x: 19, y: 8 });
  assert.deepEqual(point(edited, 1, "control1"), { x: 17, y: 16 });
  assert.equal(point(edited, 0, "to"), point(original, 0, "to"));
  assert.equal(point(edited, 4, "to"), point(original, 4, "to"));
});

test("mode changes apply to unique selected anchors and anchor translation retains constraints", () => {
  const original = strokeIcon([
    move(0, 0),
    cubic(1, 0, 4, 2, 6, 0),
    cubic(8, 0, 10, 3, 12, 0),
    cubic(14, 0, 16, 0, 18, 0),
  ]);
  const edited = setPathHandleMode(
    original,
    [ref(1), ref(2), ref(1), ref(0)],
    "mirrored",
  );
  assert.equal(pathHandleMode(edited, ref(1)), "mirrored");
  assert.equal(pathHandleMode(edited, ref(2)), "mirrored");
  assert.deepEqual(point(edited, 1, "control2"), { x: 4, y: 0 });
  assert.deepEqual(point(edited, 2, "control2"), { x: 10, y: 0 });
  const moved = translatePathPoints(edited, [ref(1), ref(2)], { x: 3, y: 4 });
  assert.equal(pathHandleMode(moved, ref(1)), "mirrored");
  assert.equal(pathHandleMode(moved, ref(2)), "mirrored");
  assert.deepEqual(point(moved, 1, "control2"), { x: 7, y: 4 });
});

test("setting mirrored on a collapsed preferred handle preserves the nonzero reference side", () => {
  const drawing = fixture();
  const original = {
    ...drawing,
    shapes: [
      {
        ...drawing.shapes[0],
        path: [
          drawing.shapes[0].path[0],
          drawing.shapes[0].path[1],
          { ...drawing.shapes[0].path[2], control1: { x: 6, y: 0 } },
        ],
      },
      drawing.shapes[1],
    ],
  };
  const mirrored = setPathHandleMode(original, [ref(1)], "mirrored");
  assert.deepEqual(point(mirrored, 2, "control1"), { x: 8, y: -2 });
  assert.equal(point(mirrored, 1, "control2"), point(original, 1, "control2"));
  const aligned = setPathHandleMode(original, [ref(1)], "aligned");
  assert.equal(vectorGraphicKey(aligned), vectorGraphicKey(original));
});

test("invalid references, modes, coordinates and overflowing constraints are safe atomic no-ops", () => {
  const original = freeze(fixture());
  const before = structuredClone(original);
  for (const invalid of [
    ref(-1),
    ref(999),
    ref(1, "to", 99),
    ref(0),
    ref(1, "control1"),
  ]) {
    assert.equal(setPathHandleMode(original, [invalid], "mirrored"), original);
  }
  assert.equal(setPathHandleMode(original, [ref(1)], "invalid"), original);
  assert.equal(movePathHandle(original, ref(1), { x: 3, y: 4 }), original);
  assert.equal(
    movePathHandle(original, ref(1, "control2"), { x: NaN, y: 2 }),
    original,
  );
  assert.equal(
    movePathHandle(original, ref(999, "control1"), { x: 3, y: 4 }),
    original,
  );
  const overflow = strokeIcon([
    move(0, 0),
    cubic(0, 0, 1, 1, Number.MAX_VALUE, 0),
    cubic(0, 0, 2, 2, 3, 3),
  ]);
  assert.equal(setPathHandleMode(overflow, [ref(1)], "mirrored"), overflow);
  const constrained = {
    ...overflow,
    shapes: [
      {
        ...overflow.shapes[0],
        path: overflow.shapes[0].path.map((command, index) =>
          index === 1 ? { ...command, handleMode: "mirrored" } : command,
        ),
      },
    ],
  };
  assert.equal(
    movePathHandle(constrained, ref(1, "control2"), { x: 0, y: 1 }),
    constrained,
  );
  assert.deepEqual(original, before);
  for (const mode of ["broken", null, 1]) {
    const invalid = {
      ...original,
      shapes: [
        {
          ...original.shapes[0],
          path: [
            { ...original.shapes[0].path[0], handleMode: mode },
            ...original.shapes[0].path.slice(1),
          ],
        },
      ],
    };
    assert.equal(isValidVectorGraphic(invalid), false);
    assert.deepEqual(pathEditorPoints(invalid), []);
  }
});
