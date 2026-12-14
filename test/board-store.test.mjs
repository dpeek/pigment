import { expect, test } from "bun:test";
import { createMergeableStore } from "tinybase/mergeable-store";
import {
  applyBoardOperations,
  emptyBoardScene,
} from "../src/board/document.ts";
import { writeBoardStore, readBoardStore } from "../src/board/store.ts";

test("layer identities, ordering and authored strings survive sync and storage", () => {
  const store = createMergeableStore();
  const scene = applyBoardOperations(emptyBoardScene(), [
    {
      op: "create",
      parentId: null,
      node: {
        id: "__proto__",
        type: "frame",
        x: 0,
        y: 0,
        width: 40,
        height: 40,
      },
    },
    {
      op: "create",
      parentId: "__proto__",
      node: { type: "rect", id: ":1", name: "\uFFFD layer" },
    },
    {
      op: "create",
      parentId: "__proto__",
      beforeId: ":1",
      node: { type: "rect", id: "constructor" },
    },
  ]);
  writeBoardStore(store, scene, 2);
  const reloaded = createMergeableStore().setMergeableContent(
    store.getMergeableContent(),
  );
  expect(readBoardStore(reloaded)).toEqual({ scene, revision: 2 });
  const changed = applyBoardOperations(scene, [
    { op: "set", id: ":1", values: { name: null } },
    { op: "delete", id: "constructor" },
  ]);
  writeBoardStore(store, changed, 3);
  reloaded.applyMergeableChanges(store.getMergeableContent());
  expect(readBoardStore(reloaded)).toEqual({ scene: changed, revision: 3 });
  writeBoardStore(store, emptyBoardScene(), 4);
  reloaded.applyMergeableChanges(store.getMergeableContent());
  expect(readBoardStore(reloaded)).toEqual({
    scene: emptyBoardScene(),
    revision: 4,
  });
});
