import type { GlyphParagraph } from "./core/glyph-paragraph.ts";
import {
  textRange,
  type TextCommand,
  type TextEditingModel,
} from "./core/text-editing.ts";
import type { TextCaret, TextSelection } from "./core/text-selection.ts";

function keyCommand(
  event: KeyboardEvent,
  mac: boolean,
): TextCommand | undefined {
  const { key, shiftKey: extend, altKey, ctrlKey, metaKey } = event;
  if (mac ? ctrlKey || (metaKey && altKey) : metaKey || altKey) return;
  const shortcut = mac ? metaKey : ctrlKey;
  const word = mac ? altKey : ctrlKey;
  if (shortcut && key.toLowerCase() === "z")
    return { type: extend ? "redo" : "undo" };
  if (!mac && shortcut && !extend && key.toLowerCase() === "y")
    return { type: "redo" };
  if (shortcut && !extend && key.toLowerCase() === "a")
    return { type: "selectAll" };
  switch (key) {
    case "ArrowLeft":
    case "ArrowRight":
      return {
        type: "move",
        direction: key === "ArrowLeft" ? "backward" : "forward",
        unit: mac && shortcut ? "lineBoundary" : word ? "word" : "grapheme",
        extend,
      };
    case "ArrowUp":
    case "ArrowDown":
    case "PageUp":
    case "PageDown":
      if (word) return;
      return {
        type: "move",
        direction: key.endsWith("Up") ? "backward" : "forward",
        unit: shortcut ? "document" : "line",
        extend,
      };
    case "Home":
    case "End":
      if (mac && altKey) return;
      return {
        type: "move",
        direction: key === "Home" ? "backward" : "forward",
        unit: shortcut ? "document" : "lineBoundary",
        extend,
      };
    case "Backspace":
    case "Delete":
      if (!mac && extend && !shortcut && key === "Delete") return;
      return {
        type: "delete",
        direction: key === "Backspace" ? "backward" : "forward",
        unit: mac && shortcut ? "lineBoundary" : word ? "word" : "grapheme",
      };
  }
}

function inputCommand(type: string): TextCommand | undefined {
  switch (type) {
    case "insertLineBreak":
    case "insertParagraph":
      return { type: "lineBreak" };
    case "historyUndo":
      return { type: "undo" };
    case "historyRedo":
      return { type: "redo" };
    case "deleteContentBackward":
    case "deleteContentForward":
      return {
        type: "delete",
        unit: "grapheme",
        direction: inputDirection(type),
      };
    case "deleteWordBackward":
    case "deleteWordForward":
      return { type: "delete", unit: "word", direction: inputDirection(type) };
    case "deleteSoftLineBackward":
    case "deleteSoftLineForward":
      return {
        type: "delete",
        unit: "lineBoundary",
        direction: inputDirection(type),
      };
    case "deleteHardLineBackward":
    case "deleteHardLineForward":
      return {
        type: "delete",
        unit: "paragraphBoundary",
        direction: inputDirection(type),
      };
  }
}

function inputDirection(type: string) {
  return type.endsWith("Backward") ? "backward" : "forward";
}

function compositionInput(type: string) {
  return (
    type === "insertCompositionText" ||
    type === "insertFromComposition" ||
    type === "deleteByComposition" ||
    type === "deleteCompositionText"
  );
}

type AdapterOptions = {
  mac: boolean;
  isFocused: () => boolean;
  onChange: () => void;
  paragraph?: () => GlyphParagraph | undefined;
  pageLines?: (paragraph: GlyphParagraph) => number;
};

export function bindTextInput(
  field: HTMLTextAreaElement,
  model: TextEditingModel,
  options: AdapterOptions,
  signal: AbortSignal,
) {
  let composing = false;
  let preedit: { data: string | null; value: string } | undefined;
  let echo: ((event: InputEvent) => boolean) | undefined;
  let pendingNativeInput: InputEvent | undefined;

  function expectEcho(matches: (event: InputEvent) => boolean) {
    // The ensuing native edit event can echo a command already handled here.
    echo = matches;
    setTimeout(() => {
      if (echo === matches) echo = undefined;
    }, 0);
  }

  function isEcho(input: InputEvent) {
    return echo?.(input) || (!composing && compositionInput(input.inputType));
  }

  function sync() {
    if (composing || pendingNativeInput) return;
    if (field.value !== model.text) field.value = model.text;
    const { anchor, focus } = model.selection;
    const { start, end } = textRange(model.selection);
    const direction = anchor.offset <= focus.offset ? "forward" : "backward";
    if (
      field.selectionStart !== start ||
      field.selectionEnd !== end ||
      (start !== end && field.selectionDirection !== direction)
    ) {
      field.setSelectionRange(start, end, direction);
    }
  }

  function publish() {
    sync();
    options.onChange();
  }

  function fieldSelection(): TextSelection {
    const reverse = field.selectionDirection === "backward";
    const a = reverse ? field.selectionEnd : field.selectionStart;
    const f = reverse ? field.selectionStart : field.selectionEnd;
    const caret = (offset: number, previous: TextCaret): TextCaret =>
      previous.offset === offset
        ? previous
        : { offset, affinity: "downstream" };
    return {
      anchor: caret(a, model.selection.anchor),
      focus: caret(f, model.selection.focus),
    };
  }

  function adoptSelection() {
    if (
      composing ||
      pendingNativeInput ||
      !options.isFocused() ||
      field.value !== model.text
    )
      return false;
    const { anchor, focus } = fieldSelection();
    if (
      anchor.offset === model.selection.anchor.offset &&
      focus.offset === model.selection.focus.offset
    )
      return false;
    const changed = model.setSelection({ anchor, focus });
    sync();
    return changed;
  }

  function replace(data: string) {
    model.replace(data.replace(/\r\n?/g, "\n"));
  }

  function run(command: TextCommand, page = false) {
    const layoutUnit =
      (command.type === "move" &&
        (command.unit === "line" || command.unit === "grapheme")) ||
      ((command.type === "move" || command.type === "delete") &&
        command.unit === "lineBoundary");
    const paragraph = layoutUnit ? options.paragraph?.() : undefined;
    if (layoutUnit && !paragraph) return false;
    if (page && command.type === "move" && paragraph)
      command = { ...command, lines: options.pageLines?.(paragraph) ?? 1 };
    model.run(command, paragraph);
    return true;
  }

  function fieldEdit() {
    const before = model.text,
      after = field.value;
    let { start, end } = textRange(model.selection);
    const suffix = before.slice(end);
    if (
      after.length < start + suffix.length ||
      !after.startsWith(before.slice(0, start)) ||
      !after.endsWith(suffix)
    ) {
      start = 0;
      while (
        start < before.length &&
        start < after.length &&
        before[start] === after[start]
      )
        start++;
      end = before.length;
      let tail = after.length;
      while (
        end > start &&
        tail > start &&
        before[end - 1] === after[tail - 1]
      ) {
        end--;
        tail--;
      }
    }
    return {
      start,
      end,
      value: after.slice(start, after.length - (before.length - end)),
    };
  }

  function reconcileInput() {
    const selection = fieldSelection();
    if (model.text === field.value) model.setSelection(selection);
    else {
      const { start, end, value } = fieldEdit();
      model.replace(value, { start, end }, selection);
    }
  }

  for (const type of ["select", "selectionchange", "focus"])
    field.addEventListener(
      type,
      () => {
        if (composing && options.isFocused()) options.onChange();
        else if (adoptSelection()) publish();
      },
      { signal },
    );

  field.addEventListener(
    "keydown",
    (event) => {
      echo = undefined;
      if (
        event.defaultPrevented ||
        composing ||
        event.isComposing ||
        event.keyCode === 229
      )
        return;
      const command = keyCommand(event, options.mac);
      if (!command) return;
      adoptSelection();
      if (!run(command, event.key.startsWith("Page"))) return;
      event.preventDefault();
      if (command.type === "delete")
        expectEcho(
          ({ inputType }) =>
            inputType.startsWith("delete") &&
            inputType.endsWith(
              command.direction === "backward" ? "Backward" : "Forward",
            ),
        );
      if (command.type === "undo" || command.type === "redo") {
        expectEcho(
          ({ inputType }) =>
            inputType ===
            (command.type === "undo" ? "historyUndo" : "historyRedo"),
        );
      }
      publish();
    },
    { signal },
  );

  field.addEventListener(
    "beforeinput",
    (event) => {
      if (event.defaultPrevented) return;
      const input = event as InputEvent;
      const { inputType, data } = input;
      const duplicate = isEcho(input);
      if (!duplicate && (composing || input.isComposing)) return;
      if (!duplicate) {
        adoptSelection();
        const command = inputCommand(inputType);
        if (command) {
          if (!run(command)) return;
        } else if (
          (inputType === "insertText" || inputType === "insertFromPaste") &&
          input.cancelable &&
          data !== null
        ) {
          replace(data);
        } else if (inputType === "deleteByCut" || inputType === "deleteByDrag")
          replace("");
        else return;
      }
      if (input.cancelable) input.preventDefault();
      else {
        pendingNativeInput = input;
        setTimeout(() => {
          if (pendingNativeInput !== input) return;
          pendingNativeInput = undefined;
          sync();
        }, 0);
      }
      publish();
    },
    { signal },
  );

  field.addEventListener(
    "input",
    (event) => {
      const input = event as InputEvent;
      if (pendingNativeInput || isEcho(input)) {
        pendingNativeInput = undefined;
      } else {
        if (composing) {
          preedit = { data: input.data, value: field.value };
          options.onChange();
          return;
        }
        if (input.isComposing) return;
        const command = inputCommand(input.inputType);
        if (!command || !run(command)) reconcileInput();
      }
      publish();
    },
    { signal },
  );

  field.addEventListener(
    "compositionstart",
    () => {
      adoptSelection();
      echo = undefined;
      composing = true;
      publish();
    },
    { signal },
  );
  field.addEventListener(
    "compositionend",
    ({ data }) => {
      if (!composing) return;
      composing = false;
      if (data) {
        // Some IMEs replace surrounding text. Use their completed native edit if it has arrived.
        if (
          preedit?.data === data &&
          preedit.value === field.value &&
          field.value !== model.text
        )
          reconcileInput();
        else replace(data);
      }
      preedit = undefined;
      if (data)
        expectEcho(
          (input) => input.inputType === "insertText" && input.data === data,
        );
      publish();
    },
    { signal },
  );

  for (const type of ["copy", "cut"] as const)
    field.addEventListener(
      type,
      (event) => {
        if (event.defaultPrevented || composing || !event.clipboardData) return;
        const changed = adoptSelection();
        const { start, end } = textRange(model.selection);
        if (start === end) return;
        event.clipboardData.setData("text/plain", model.text.slice(start, end));
        event.preventDefault();
        if (type === "cut") {
          replace("");
          expectEcho(({ inputType }) => inputType === "deleteByCut");
        }
        if (changed || type === "cut") publish();
      },
      { signal },
    );
  field.addEventListener(
    "paste",
    (event) => {
      if (
        event.defaultPrevented ||
        composing ||
        !event.clipboardData?.types.includes("text/plain")
      )
        return;
      adoptSelection();
      event.preventDefault();
      replace(event.clipboardData.getData("text/plain"));
      expectEcho(({ inputType }) => inputType === "insertFromPaste");
      publish();
    },
    { signal },
  );

  sync();
  return {
    sync,
    get composing() {
      return composing;
    },
    get composition() {
      if (!composing) return;
      const text = field.value;
      const selection = fieldSelection();
      if (text === model.text) return { text, selection, range: undefined };
      const { start, value } = fieldEdit();
      const range: TextSelection = {
        anchor: { offset: start, affinity: "downstream" },
        focus: { offset: start + value.length, affinity: "upstream" },
      };
      return { text, selection, range };
    },
  };
}
