import test from "node:test";
import assert from "node:assert/strict";
import {
  applyBoardOperations,
  diffBoardScenes,
  emptyBoardScene,
} from "../src/board/document.ts";
import { decodeBoardScene, encodeBoardScene } from "../src/board/scene.ts";
import { boardImageIds } from "../src/board/image-assets.ts";
import { getRectCorners } from "../src/editor/geometry.ts";
import { resolveScene } from "../src/editor/scene-tree.ts";

const create = (node, parentId = null, beforeId = null) => ({
  op: "create",
  parentId,
  beforeId,
  node,
});
const rect = (id) => ({ id, type: "rect" });
const frame = (id) => ({
  id,
  type: "frame",
  x: 0,
  y: 0,
  width: 100,
  height: 100,
});
const gold = { type: "solid", color: { r: 1, g: 0.8, b: 0.3, a: 1 } };

test("switching from Hug sends the editor’s measured dimension even when it did not change locally", () => {
  const layout = { direction: "column", mainSize: "hug" };
  const server = applyBoardOperations(emptyBoardScene(), [
    create({ ...frame("form"), layout }),
    create({ ...rect("label"), width: 50, height: 24 }, "form"),
  ]);
  const editor = {
    ...server,
    children: [{ ...server.children[0], height: 17 }],
  };
  const fixedLayout = { ...layout, mainSize: "fixed" };
  const fixed = {
    ...editor,
    children: [{ ...editor.children[0], layout: fixedLayout }],
  };
  const ops = diffBoardScenes(editor, fixed);
  assert.deepEqual(ops, [
    { op: "set", id: "form", values: { layout: fixedLayout, height: 17 } },
  ]);
  assert.equal(applyBoardOperations(server, ops).children[0].height, 17);
});

test("create, set, move and delete apply atomically without sharing mutable input", () => {
  const empty = emptyBoardScene();
  const scene = applyBoardOperations(empty, [
    create(frame("card")),
    create(rect("stripe"), "card"),
  ]);
  const board = applyBoardOperations(scene, [
    { op: "set", id: "stripe", values: { width: 12, fill: gold } },
    { op: "move", id: "stripe", parentId: null, beforeId: "card" },
    { op: "delete", id: "card" },
    { op: "set", id: null, values: { background: gold } },
  ]);
  assert.deepEqual(
    board.children.map(({ id }) => id),
    ["stripe"],
  );
  assert.deepEqual(board.children[0].fill, gold);
  assert.deepEqual(board.background, gold);
  assert.notEqual(board.background, gold);
  assert.equal(board.children[0].width, 12);
  assert.equal(scene.children[0].children[0].width, 100);
  assert.deepEqual(empty.children, []);

  assert.throws(
    () =>
      applyBoardOperations(scene, [
        { op: "delete", id: "card" },
        { op: "set", id: "stripe", values: { name: "after delete" } },
      ]),
    /unknown layer/i,
  );
  assert.deepEqual(
    scene.children[0].children.map(({ id }) => id),
    ["stripe"],
  );
});

test("diff round-trips nested reparenting while adding and removing frames", () => {
  const before = applyBoardOperations(emptyBoardScene(), [
    create(frame("old")),
    create(frame("child"), "old"),
    create(rect("moving"), "child"),
    create(rect("untouched")),
  ]);
  const after = applyBoardOperations(before, [
    { op: "move", id: "child", parentId: null, beforeId: "untouched" },
    { op: "move", id: "old", parentId: "child" },
    create(frame("new"), "child", "old"),
    { op: "move", id: "moving", parentId: "new" },
    { op: "delete", id: "old" },
    { op: "set", id: "moving", values: { fill: null, name: "Bar" } },
  ]);
  assert.deepEqual(
    applyBoardOperations(before, diffBoardScenes(before, after)),
    after,
  );
  assert.deepEqual(
    applyBoardOperations(after, diffBoardScenes(after, before)),
    before,
  );
  assert.deepEqual(
    applyBoardOperations(
      emptyBoardScene(),
      diffBoardScenes(emptyBoardScene(), after),
    ),
    after,
  );
});

test("board x and y place a frame and its descendants using one transform", () => {
  const quarterTurn = { a: 0, b: 1, c: -1, d: 0 };
  const before = applyBoardOperations(emptyBoardScene(), [
    create({ ...frame("card"), x: 352, y: 84, transform: quarterTurn }),
    create({ ...rect("child"), x: 36, y: 32 }, "card"),
  ]);
  assert.equal(before.children[0].x, 0);
  assert.equal(before.children[0].y, 0);
  assert.deepEqual(before.children[0].transform, {
    ...quarterTurn,
    tx: 352,
    ty: 84,
  });
  const childPosition = (scene) =>
    getRectCorners(resolveScene(scene)[1].world).nw;
  assert.deepEqual(childPosition(before), { x: 320, y: 120 });

  const move = { op: "set", id: "card", values: { x: 420 } };
  const after = applyBoardOperations(before, [move]);
  assert.deepEqual(childPosition(after), { x: 388, y: 120 });
  assert.deepEqual(diffBoardScenes(before, after), [move]);
  const snapshot = encodeBoardScene(after);
  assert.deepEqual(snapshot.children[0].transform, quarterTurn);
  assert.equal(snapshot.children[0].x, 420);
  assert.equal(snapshot.children[0].children[0].x, 36);
  assert.deepEqual(decodeBoardScene(snapshot), after);

  const reset = applyBoardOperations(after, [
    { op: "set", id: "card", values: { transform: null } },
  ]);
  assert.deepEqual(childPosition(reset), { x: 456, y: 116 });
});

test("moving a single layer to either end emits one anchored placement operation", () => {
  const before = applyBoardOperations(
    emptyBoardScene(),
    [..."abcde"].map((id) => create(rect(id))),
  );
  const front = applyBoardOperations(before, [
    { op: "move", id: "a", parentId: null },
  ]);
  assert.deepEqual(diffBoardScenes(before, front), [
    { op: "move", id: "a", parentId: null, beforeId: null },
  ]);
  assert.deepEqual(diffBoardScenes(front, before), [
    { op: "move", id: "a", parentId: null, beforeId: "b" },
  ]);
});

test("undoing a translation preserves a later fill change and an unrelated newly inserted layer", () => {
  const before = applyBoardOperations(emptyBoardScene(), [
    create(rect("card")),
  ]);
  const moved = applyBoardOperations(before, [
    { op: "set", id: "card", values: { x: 90 } },
  ]);
  const concurrent = applyBoardOperations(moved, [
    { op: "set", id: "card", values: { fill: gold } },
    create(rect("peer"), null, "card"),
  ]);
  const inverse = diffBoardScenes(moved, before);
  assert.deepEqual(inverse, [{ op: "set", id: "card", values: { x: 0 } }]);
  const undone = applyBoardOperations(concurrent, inverse);
  assert.deepEqual(
    undone.children.map(({ id }) => id),
    ["peer", "card"],
  );
  assert.equal(undone.children[1].x, 0);
  assert.deepEqual(undone.children[1].fill, gold);
});

test("reject non-document fields, invalid values and inconsistent tree edits", () => {
  const scene = applyBoardOperations(emptyBoardScene(), [
    create(frame("root")),
    create(rect("leaf"), "root"),
  ]);
  const invalid = [
    { op: "set", id: null, values: { background: null } },
    { op: "set", id: "root", values: { children: [] } },
    { op: "set", id: "root", values: { id: "other" } },
    { op: "set", id: "root", values: { fontSize: 32 } },
    { op: "set", id: "leaf", values: { width: -4 } },
    { op: "set", id: "leaf", values: { x: Infinity } },
    { op: "set", id: "leaf", values: { fill: { type: "solid", color: {} } } },
    {
      op: "set",
      id: "leaf",
      values: { fill: { type: "image", assetId: "missing" } },
    },
    create(rect("leaf")),
    create(rect("bad"), "leaf"),
    create(rect("other"), null, "leaf"),
    { op: "move", id: "root", parentId: "root" },
  ];
  for (const op of invalid)
    assert.throws(() => applyBoardOperations(scene, [op]), JSON.stringify(op));
});

test("image fills round-trip on boxes, including nested and inactive paints", () => {
  const fill = {
    type: "image",
    assetId: "a".repeat(64),
    fit: "contain",
    position: { x: 1, y: 0 },
    opacity: 0.7,
  };
  const prior = { type: "image", assetId: "b".repeat(64) };
  const empty = emptyBoardScene();
  const original = applyBoardOperations(empty, [
    create({ ...frame("group"), fill }),
    create({ ...rect("card"), fill, fillAlternate: prior }, "group"),
  ]);
  const replaced = applyBoardOperations(original, [
    { op: "set", id: "group", values: { fill: prior, fillAlternate: fill } },
  ]);
  assert.deepEqual(
    boardImageIds(original),
    new Set([fill.assetId, prior.assetId]),
  );
  assert.deepEqual(decodeBoardScene(encodeBoardScene(replaced)), replaced);
  assert.deepEqual(
    applyBoardOperations(empty, diffBoardScenes(empty, replaced)),
    replaced,
  );
  assert.deepEqual(
    applyBoardOperations(replaced, diffBoardScenes(replaced, original)),
    original,
  );

  for (const patch of [
    { fill: { ...fill, fit: "stretch" } },
    { fill: { ...fill, position: { x: -1, y: 0 } } },
    { fillAlternate: { ...fill, opacity: 2 } },
    { stroke: { width: 2, paint: fill } },
    { strokeAlternate: fill },
  ])
    assert.throws(() =>
      applyBoardOperations(original, [
        { op: "set", id: "card", values: patch },
      ]),
    );
  assert.throws(() =>
    applyBoardOperations(original, [
      { op: "set", id: null, values: { background: fill } },
    ]),
  );
});
