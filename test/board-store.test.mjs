import { expect, test } from "bun:test";
import { createMergeableStore } from "tinybase/mergeable-store";
import {
  applyBoardOperations,
  emptyBoardScene,
} from "../src/board/document.ts";
import { writeBoardStore, readBoardStore } from "../src/board/store.ts";

test("older checkbox rows read at the indicator height and shrink a hugging parent", () => {
  const store = createMergeableStore();
  const scene = applyBoardOperations(emptyBoardScene(), [
    {
      op: "create",
      parentId: null,
      node: {
        id: "form",
        type: "frame",
        x: 20,
        y: 30,
        width: 100,
        height: 44,
        layout: { direction: "column", mainSize: "hug", paddingY: 6 },
      },
    },
  ]);
  const form = scene.children[0];
  form.height = 44;
  form.children.push({
    id: "check",
    type: "component",
    component: "checkbox",
    version: 1,
    x: 0,
    y: 0,
    width: 100,
    height: 32,
    props: { label: "Opt in" },
  });
  writeBoardStore(store, scene, 2);
  const reloaded = readBoardStore(store);
  expect(reloaded.revision).toBe(2);
  expect(reloaded.scene.children[0].height).toBe(32);
  expect(reloaded.scene.children[0].children[0].height).toBe(20);
});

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

test("board details sync independently and can be cleared without affecting the artwork", () => {
  const store = createMergeableStore();
  const change = (scene, values) =>
    applyBoardOperations(scene, [{ op: "set", id: null, values }]);
  const original = emptyBoardScene();
  const details = {
    title: ":Sunset",
    description: "First line\nSecond line",
  };
  const scene = change(original, details);
  writeBoardStore(store, scene, 1);
  expect(readBoardStore(store)).toEqual({
    scene: { ...original, ...details },
    revision: 1,
  });
  store.setValue("author", ":old");
  expect(readBoardStore(store).scene.author).toBeUndefined();
  writeBoardStore(store, change(scene, { description: null }), 2);
  expect(store.getValue("author")).toBeUndefined();
  expect(readBoardStore(store).scene).toEqual({
    ...original,
    title: details.title,
  });
  writeBoardStore(store, original, 3);
  expect(readBoardStore(store).scene).toEqual(original);
  for (const values of [
    { title: "x".repeat(101) },
    { author: "Fake" },
    { creator: { id: "gpui" } },
    { description: "x".repeat(301) },
    { title: "a\nb" },
    { author: "a\tb" },
    { description: "a\x00b" },
  ])
    expect(() => change(original, values)).toThrow();
});
