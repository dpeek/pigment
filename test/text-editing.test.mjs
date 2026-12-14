import assert from "node:assert/strict";
import test from "node:test";
import { TextEditingModel } from "../src/core/text-editing.ts";
import { bindTextInput } from "../src/text-input-adapter.ts";

const caret = (offset, affinity = "downstream") => ({ offset, affinity });
const range = (anchor, focus = anchor) => ({
  anchor: caret(anchor),
  focus: caret(focus),
});
const offsets = ({ selection: { anchor, focus } }) => [
  anchor.offset,
  focus.offset,
];

test("source word movement and Shift-extension preserve the anchor across punctuation and line breaks", () => {
  const model = new TextEditingModel("one, two\ncan't");
  const move = (direction, extend = false) =>
    model.run({ type: "move", unit: "word", direction, extend });
  move("forward");
  assert.deepEqual(offsets(model), [3, 3]);
  move("forward", true);
  assert.deepEqual(offsets(model), [3, 8]);
  move("forward", true);
  assert.deepEqual(offsets(model), [3, 14]);
  move("backward", true);
  assert.deepEqual(offsets(model), [3, 9]);
  move("backward", true);
  move("backward", true);
  assert.deepEqual(offsets(model), [3, 0]);
  assert.deepEqual(model.selection.anchor, caret(3, "upstream"));
});

test("source deletion uses graphemes and words without a layout", () => {
  const model = new TextEditingModel("one cafe\u0301\r\ntwo!");
  const remove = (direction, unit = "grapheme") =>
    model.run({ type: "delete", direction, unit });
  model.setSelection(range(8));
  assert.deepEqual(offsets(model), [9, 9]);
  remove("backward");
  assert.equal(model.text, "one caf\r\ntwo!");
  model.run({ type: "undo" });
  model.setSelection(range(7));
  remove("forward");
  assert.equal(model.text, "one caf\r\ntwo!");
  remove("forward");
  assert.equal(model.text, "one caftwo!");
  model.setSelection(range(3));
  remove("forward", "word");
  assert.equal(model.text, "one!");
  remove("backward", "word");
  assert.equal(model.text, "!");
});

test("undo and redo restore edit snapshots including directional selection and affinity", () => {
  const model = new TextEditingModel("alpha beta");
  const initial = { anchor: caret(10, "upstream"), focus: caret(6) };
  model.setSelection(initial);
  model.replace("x");
  assert.equal(model.text, "alpha x");
  model.run({ type: "selectAll" });
  model.run({ type: "undo" });
  assert.equal(model.text, "alpha beta");
  assert.deepEqual(model.selection, initial);
  model.run({ type: "redo" });
  assert.equal(model.text, "alpha x");
  assert.deepEqual(model.selection, range(7));
  model.run({ type: "undo" });
  model.run({ type: "lineBreak" });
  model.run({ type: "redo" });
  assert.equal(model.text, "alpha \n");
  model.run({
    type: "move",
    unit: "document",
    direction: "backward",
    extend: true,
  });
  assert.deepEqual(model.selection, range(7, 0));
  model.run({ type: "selectAll" });
  assert.deepEqual(offsets(model), [0, 7]);
});

class TextField extends EventTarget {
  #value = "";
  selectionStart = 0;
  selectionEnd = 0;
  selectionDirection = "none";

  get value() {
    return this.#value;
  }
  set value(value) {
    this.#value = value;
    this.setSelectionRange(value.length, value.length);
  }

  setSelectionRange(start, end, direction = "none") {
    this.selectionStart = start;
    this.selectionEnd = end;
    this.selectionDirection = direction;
  }

  send(type, properties = {}, cancelable = true) {
    const event = Object.assign(new Event(type, { cancelable }), properties);
    this.dispatchEvent(event);
    return event.defaultPrevented;
  }
}

function bound(text, selection, mac = true) {
  const model = new TextEditingModel(text);
  model.setSelection(selection);
  const field = new TextField();
  const adapter = bindTextInput(
    field,
    model,
    { mac, isFocused: () => true, onChange() {} },
    new AbortController().signal,
  );
  return { model, field, adapter };
}

test("the adapter maps Option and Control to headless word selection", () => {
  for (const mac of [true, false]) {
    const { field, model } = bound("one, two", range(8), mac);
    assert.equal(
      field.send("keydown", {
        key: "ArrowLeft",
        shiftKey: true,
        [mac ? "altKey" : "ctrlKey"]: true,
      }),
      true,
    );
    assert.deepEqual(offsets(model), [8, 5]);
    assert.deepEqual(
      [field.selectionStart, field.selectionEnd, field.selectionDirection],
      [5, 8, "backward"],
    );
    assert.equal(
      field.send("keydown", {
        key: "ArrowLeft",
        [mac ? "altKey" : "ctrlKey"]: true,
      }),
      true,
    );
    assert.deepEqual(offsets(model), [0, 0]);
  }
});

test("keydown and beforeinput deletion or undo are applied once even if native input follows", () => {
  const { field, model } = bound("abc", range(3));
  assert.equal(field.send("keydown", { key: "Backspace" }), true);
  assert.equal(
    field.send("beforeinput", { inputType: "deleteContentBackward" }),
    true,
  );
  assert.equal(model.text, "ab");
  assert.equal(field.send("keydown", { key: "Backspace" }), true);
  assert.equal(
    field.send("beforeinput", { inputType: "deleteContentBackward" }, false),
    false,
  );
  field.value = "";
  field.send("input", { inputType: "deleteContentBackward" });
  assert.equal(field.value, "a");
  assert.equal(model.text, "a");
  assert.equal(field.send("keydown", { key: "z", metaKey: true }), true);
  assert.equal(field.send("beforeinput", { inputType: "historyUndo" }), true);
  assert.equal(model.text, "ab");
  assert.equal(field.send("beforeinput", { inputType: "historyRedo" }), true);
  assert.equal(model.text, "a");
  assert.equal(
    field.send("beforeinput", { inputType: "insertLineBreak" }),
    true,
  );
  assert.equal(model.text, "a\n");
});

test("composition exposes renderable preedit, commits once, and cancels without changing history", () => {
  const { field, model, adapter } = bound("a word z", range(6, 2));
  const original = model.selection;
  function preedit() {
    field.send("compositionstart");
    assert.equal(adapter.composing, true);
    assert.equal(
      field.send("beforeinput", {
        inputType: "insertCompositionText",
        data: "n",
        isComposing: true,
      }),
      false,
    );
    field.value = "a n z";
    field.setSelectionRange(3, 3);
    field.send("input", {
      inputType: "insertCompositionText",
      isComposing: true,
    });
    adapter.sync();
    assert.equal(field.value, "a n z");
    assert.equal(model.text, "a word z");
    assert.deepEqual(adapter.composition, {
      text: "a n z",
      selection: range(3),
      range: { anchor: caret(2), focus: caret(3, "upstream") },
    });
  }
  preedit();
  field.send("compositionend", { data: "" });
  assert.equal(adapter.composing, false);
  assert.equal(adapter.composition, undefined);
  assert.equal(field.value, "a word z");
  assert.deepEqual(model.selection, original);
  assert.deepEqual(
    [field.selectionStart, field.selectionEnd, field.selectionDirection],
    [2, 6, "backward"],
  );
  model.run({ type: "undo" });
  assert.deepEqual(model.selection, original);

  preedit();
  field.send("compositionend", { data: "日本" });
  assert.equal(
    field.send("beforeinput", { inputType: "insertText", data: "日本" }),
    true,
  );
  assert.equal(model.text, "a 日本 z");
  assert.equal(field.value, model.text);
  field.send("keydown", { key: "z", metaKey: true });
  assert.equal(field.value, "a word z");
  assert.deepEqual(model.selection, original);
  field.send("keydown", { key: "z", metaKey: true, shiftKey: true });
  assert.equal(field.value, "a 日本 z");
});

test("IME replacement can cover surrounding text and a trailing native event cannot add a second edit", async () => {
  const { field, model } = bound("a word z", range(6));
  field.send("compositionstart");
  field.value = "a 日本 z";
  field.setSelectionRange(4, 4);
  field.send("input", {
    inputType: "insertCompositionText",
    data: "日本",
    isComposing: true,
  });
  field.send("compositionend", { data: "日本" });
  assert.equal(model.text, "a 日本 z");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(
    field.send(
      "beforeinput",
      { inputType: "insertFromComposition", data: "日本" },
      false,
    ),
    false,
  );
  field.value = "a 日本日本 z";
  field.send("input", { inputType: "insertFromComposition", data: "日本" });
  assert.equal(field.value, "a 日本 z");
  field.send("beforeinput", { inputType: "historyUndo" });
  assert.equal(model.text, "a word z");
  assert.deepEqual(model.selection, range(6));
});

test("typing, paste, cut, and browser replacements use the same directional undo history", () => {
  const { field, model } = bound("a word z", range(6, 2));
  assert.equal(
    field.send("beforeinput", { inputType: "insertText", data: "x" }),
    true,
  );
  assert.equal(model.text, "a x z");
  field.send("beforeinput", { inputType: "historyUndo" });
  assert.deepEqual(model.selection, range(6, 2));
  const clipboard = new Map([["text/plain", "pasted\r\ntext"]]);
  const clipboardData = {
    types: ["text/plain"],
    getData: (type) => clipboard.get(type),
    setData: clipboard.set.bind(clipboard),
  };
  assert.equal(field.send("paste", { clipboardData }), true);
  assert.equal(
    field.send("beforeinput", {
      inputType: "insertFromPaste",
      data: clipboard.get("text/plain"),
    }),
    true,
  );
  assert.equal(model.text, "a pasted\ntext z");
  field.send("beforeinput", { inputType: "historyUndo" });
  assert.equal(field.send("cut", { clipboardData }), true);
  assert.equal(field.send("beforeinput", { inputType: "deleteByCut" }), true);
  assert.equal(clipboard.get("text/plain"), "word");
  assert.equal(model.text, "a  z");
  field.send("beforeinput", { inputType: "historyUndo" });
  assert.deepEqual(model.selection, range(6, 2));

  assert.equal(
    field.send(
      "beforeinput",
      { inputType: "insertReplacementText", data: "wr" },
      false,
    ),
    false,
  );
  field.value = "a wr z";
  field.setSelectionRange(4, 4);
  field.send("input", { inputType: "insertReplacementText" });
  assert.deepEqual(offsets(model), [4, 4]);
  assert.equal(model.text, "a wr z");
  field.send("beforeinput", { inputType: "historyUndo" });
  assert.equal(model.text, "a word z");
  assert.deepEqual(model.selection, range(6, 2));
});
