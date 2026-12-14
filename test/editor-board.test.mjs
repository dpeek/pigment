import test from "node:test";
import assert from "node:assert/strict";
import { mock } from "bun:test";
import { createEditorView, useEditorView } from "./editor-view-stub.mjs";
import {
  applyBoardOperations,
  emptyBoardScene,
} from "../src/board/document.ts";
import { layerName } from "../src/editor/layer-name.ts";

mock.module("../src/editor/view.ts", () => ({ createEditorView }));
const { createEditor } = await import("../src/editor/editor.ts");

function boardEditor(t) {
  const originalWindow = globalThis.window;
  globalThis.window = new EventTarget();
  const surface = Object.assign(new EventTarget(), {
    style: {},
    focus() {},
    clientWidth: 900,
    clientHeight: 600,
    getBoundingClientRect() {
      return { left: 0, top: 0, width: 900, height: 600 };
    },
  });
  const view = {
    surface,
    cancelLayerDrag() {
      return false;
    },
    hitUi() {
      return false;
    },
    destroy() {},
    update(_scene, ids, state) {
      this.selected = ids;
      this.state = state;
    },
  };
  useEditorView(view);
  let board = applyBoardOperations(emptyBoardScene(), [
    { op: "create", parentId: null, node: { id: "card", type: "rect" } },
  ]);
  const batches = [];
  const editor = createEditor(surface, board, {
    board: {
      commit(ops) {
        batches.push(ops);
        board = applyBoardOperations(board, ops);
        editor.applyBoardScene(board);
      },
    },
  });
  t.after(() => {
    editor.destroy();
    useEditorView(undefined);
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  });
  function remote(...ops) {
    board = applyBoardOperations(board, ops);
    editor.applyBoardScene(board);
  }
  return {
    editor,
    view,
    actions: view.actions,
    batches,
    remote,
    board: () => board,
  };
}

test("board edits publish one operation batch for the complete interaction", (t) => {
  const { editor, view, actions, batches, remote, board } = boardEditor(t);
  actions.select("card");
  actions.beginPropertyEdit("width");
  actions.previewPropertyEdit(120);
  actions.previewPropertyEdit(160);
  assert.equal(batches.length, 0);
  remote(
    { op: "create", parentId: null, node: { id: "sibling", type: "rect" } },
    { op: "set", id: "card", values: { name: "Peer name" } },
  );
  assert.equal(editor.scene.children[0].width, 160);
  actions.previewPropertyEdit(170);
  assert.equal(
    editor.scene.children[0].name,
    "Peer name",
    "the next preview includes the peer’s edit",
  );
  assert.deepEqual(
    editor.scene.children.map((node) => node.id),
    ["card", "sibling"],
  );
  actions.endPropertyEdit(true);
  assert.deepEqual(batches, [
    [{ op: "set", id: "card", values: { width: 170 } }],
  ]);
  assert.deepEqual(editor.scene, board());
  assert.deepEqual(view.selected, ["card"]);

  actions.beginPropertyEdit("width");
  actions.previewPropertyEdit(180);
  remote({ op: "delete", id: "card" });
  actions.endPropertyEdit(true);
  assert.equal(batches.length, 1);
  assert.deepEqual(view.selected, []);
  assert.deepEqual(editor.scene, board());
});

test("inserting and configuring Select publishes distinct undoable component edits", (t) => {
  const { editor, actions, batches, board } = boardEditor(t);
  editor.insertSelect();
  const inserted = editor.scene.children.at(-1);
  assert.equal(inserted.type, "component");
  assert.equal(batches[0][0].node.component, "select");
  const props = {
    label: "Size",
    options: [{ value: "s", label: "Small" }],
    initialValue: "s",
  };
  assert.throws(
    () =>
      actions.setSelectProps(inserted.id, {
        ...props,
        initialValue: "missing",
      }),
    /initial value/,
  );
  actions.setSelectProps(inserted.id, props);
  assert.deepEqual(batches[1], [
    { op: "set", id: inserted.id, values: { props } },
  ]);
  assert.deepEqual(board().children.at(-1).props, props);
  actions.undo();
  assert.deepEqual(board().children.at(-1).props, inserted.props);
  actions.redo();
  assert.deepEqual(editor.scene.children.at(-1).props, props);
});

test("board undo and redo preserve remote property edits and skip superseded history", (t) => {
  const { editor, actions, batches, remote } = boardEditor(t);
  actions.renameLayer("card", "Mine");
  remote({ op: "set", id: "card", values: { width: 140 } });
  actions.undo();
  assert.equal(editor.scene.children[0].name, undefined);
  assert.equal(editor.scene.children[0].width, 140);
  actions.redo();
  assert.equal(editor.scene.children[0].name, "Mine");
  remote({ op: "set", id: "card", values: { name: "Theirs" } });
  actions.undo();
  assert.equal(editor.scene.children[0].name, "Theirs");
  assert.equal(batches.length, 3);
});

test("board layer IDs are unique, labels stay readable and reset cannot reset shared work", (t) => {
  const { editor, actions, batches, remote } = boardEditor(t);
  actions.select("card");
  actions.duplicate();
  const copy = editor.scene.children[1];
  assert.match(copy.id, /^rectangle-\d+-[a-f\d-]{36}$/);
  assert.equal(layerName(copy), "Rectangle 1");
  remote({
    op: "set",
    id: copy.id,
    values: { name: "Edited by a collaborator" },
  });
  actions.undo();
  assert.equal(editor.scene.children[1].name, "Edited by a collaborator");
  actions.reset();
  assert.equal(editor.scene.children.length, 2);
  assert.equal(batches.length, 1);
  assert.equal(actions.importFillImage, undefined);
});

test("a replaced layer identity drops stale previews and history", (t) => {
  const { editor, actions, batches, remote } = boardEditor(t);
  actions.renameLayer("card", "Before");
  actions.select("card");
  actions.beginPropertyEdit("width");
  actions.previewPropertyEdit(160);
  remote(
    { op: "delete", id: "card" },
    {
      op: "create",
      parentId: null,
      node: {
        id: "card",
        type: "frame",
        x: 0,
        y: 0,
        width: 44,
        height: 44,
        children: [],
      },
    },
  );
  actions.endPropertyEdit(true);
  actions.undo();
  assert.equal(editor.scene.children[0].type, "frame");
  assert.equal(editor.scene.children[0].width, 44);
  assert.equal(batches.length, 1);
});

test("remote text closes an open native input so its old draft cannot overwrite the new string", (t) => {
  const { editor, view, actions, batches, remote } = boardEditor(t);
  remote({
    op: "create",
    parentId: null,
    node: {
      id: "caption",
      type: "text",
      x: 200,
      y: 50,
      width: 100,
      height: 24,
      sizing: "fixed",
      text: "Original",
      fontSize: 16,
      fill: emptyBoardScene().background,
    },
  });
  view.surface.dispatchEvent(
    Object.assign(new Event("dblclick"), {
      clientX: 220,
      clientY: 60,
      button: 0,
    }),
  );
  assert.equal(view.state.editingTextId, "caption");
  remote({ op: "set", id: "caption", values: { text: "Later text" } });
  assert.equal(view.state.editingTextId, undefined);
  actions.previewText("Original!");
  actions.endTextEdit(true);
  assert.equal(editor.scene.children[1].text, "Later text");
  assert.equal(batches.length, 0);
});
