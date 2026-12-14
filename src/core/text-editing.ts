import type { GlyphParagraph } from "./glyph-paragraph.ts";
import { graphemes, words } from "./text-segments.ts";
import {
  moveParagraphSelection,
  type TextCaret,
  type TextSelection,
} from "./text-selection.ts";

type Direction = "backward" | "forward";
type MoveUnit = "grapheme" | "word" | "line" | "lineBoundary" | "document";
type DeleteUnit = "grapheme" | "word" | "lineBoundary" | "paragraphBoundary";
export type TextCommand =
  | {
      type: "move";
      direction: Direction;
      unit: MoveUnit;
      extend?: boolean;
      lines?: number;
    }
  | { type: "delete"; direction: Direction; unit: DeleteUnit }
  | { type: "lineBreak" | "selectAll" | "undo" | "redo" };

type TextRange = { start: number; end: number };
type Snapshot = { text: string; selection: TextSelection };
type Edit = { before: Snapshot; after: Snapshot };

export function textRange({ anchor, focus }: TextSelection): TextRange {
  return {
    start: Math.min(anchor.offset, focus.offset),
    end: Math.max(anchor.offset, focus.offset),
  };
}

function caret(offset: number, direction: Direction = "backward"): TextCaret {
  return {
    offset,
    affinity: direction === "forward" ? "upstream" : "downstream",
  };
}

function collapsed(at: TextCaret): TextSelection {
  return { anchor: at, focus: at };
}

function snapSelection(
  text: string,
  { anchor, focus }: TextSelection,
): TextSelection {
  const segments = graphemes.segment(text);
  function snap(at: TextCaret, up: boolean): TextCaret {
    let offset = Math.max(0, Math.min(text.length, at.offset));
    const segment = segments.containing(offset);
    if (segment && segment.index !== offset)
      offset = segment.index + (up ? segment.segment.length : 0);
    return { offset, affinity: at.affinity };
  }
  return {
    anchor: snap(anchor, anchor.offset >= focus.offset),
    focus: snap(focus, focus.offset >= anchor.offset),
  };
}

function equalCaret(a: TextCaret, b: TextCaret) {
  return a.offset === b.offset && a.affinity === b.affinity;
}

function segmentBoundary(
  text: string,
  offset: number,
  direction: Direction,
  unit: "grapheme" | "word",
) {
  const segments = (unit === "grapheme" ? graphemes : words).segment(text);
  const forward = direction === "forward";
  let next = offset;
  for (
    let segment = segments.containing(next - Number(!forward));
    segment;
    segment = segments.containing(next - Number(!forward))
  ) {
    next = segment.index + (forward ? segment.segment.length : 0);
    if (unit === "grapheme" || segment.isWordLike) break;
  }
  return next;
}

function hardLineBoundary(text: string, offset: number, direction: Direction) {
  if (direction === "backward") {
    return offset === 0
      ? 0
      : Math.max(
          text.lastIndexOf("\r", offset - 1),
          text.lastIndexOf("\n", offset - 1),
        ) + 1;
  }
  const lineBreak = /[\r\n]/g;
  lineBreak.lastIndex = offset;
  return lineBreak.exec(text)?.index ?? text.length;
}

export class TextEditingModel {
  private state: Snapshot;
  private preferredX?: number;
  private readonly past: Edit[] = [];
  private readonly future: Edit[] = [];

  constructor(text = "") {
    this.state = { text, selection: collapsed(caret(0)) };
  }

  get text() {
    return this.state.text;
  }
  get selection() {
    return this.state.selection;
  }

  setSelection(selection: TextSelection) {
    this.preferredX = undefined;
    return this.storeSelection(snapSelection(this.text, selection));
  }

  private storeSelection(selection: TextSelection) {
    if (
      equalCaret(selection.anchor, this.selection.anchor) &&
      equalCaret(selection.focus, this.selection.focus)
    )
      return false;
    this.state = { text: this.text, selection };
    return true;
  }

  replace(
    value: string,
    range = textRange(this.selection),
    selectionAfter?: TextSelection,
  ) {
    const { start, end } = range;
    if (start === end && value === "" && !selectionAfter) return;
    const text = this.text.slice(0, start) + value + this.text.slice(end);
    const selection = snapSelection(
      text,
      selectionAfter ?? collapsed(caret(start + value.length)),
    );
    this.preferredX = undefined;
    if (
      text === this.text &&
      equalCaret(selection.anchor, this.selection.anchor) &&
      equalCaret(selection.focus, this.selection.focus)
    )
      return;
    const before = this.state;
    this.state = { text, selection };
    this.past.push({ before, after: this.state });
    this.future.length = 0;
  }

  run(command: TextCommand, paragraph?: GlyphParagraph) {
    switch (command.type) {
      case "lineBreak":
        this.replace("\n");
        break;
      case "selectAll":
        this.setSelection({
          anchor: caret(0),
          focus: caret(this.text.length, "forward"),
        });
        break;
      case "undo":
        this.restore(this.past, this.future, "before");
        break;
      case "redo":
        this.restore(this.future, this.past, "after");
        break;
      case "move":
        this.move(command, paragraph);
        break;
      case "delete": {
        let { start, end } = textRange(this.selection);
        if (start === end) {
          const target = this.boundary(
            this.selection.focus,
            command.direction,
            command.unit,
            paragraph,
          ).offset;
          if (start === target) return;
          start = Math.min(start, target);
          end = Math.max(end, target);
        }
        this.replace("", { start, end });
        break;
      }
    }
  }

  private restore(from: Edit[], to: Edit[], side: keyof Edit) {
    const edit = from.pop();
    if (!edit) return;
    to.push(edit);
    this.state = edit[side];
    this.preferredX = undefined;
  }

  private boundary(
    at: TextCaret,
    direction: Direction,
    unit: Exclude<MoveUnit, "line"> | "paragraphBoundary",
    paragraph?: GlyphParagraph,
  ): TextCaret {
    const forward = direction === "forward";
    if (unit === "document")
      return caret(forward ? this.text.length : 0, direction);
    if (unit === "lineBoundary" && paragraph) {
      return moveParagraphSelection(
        paragraph,
        collapsed(at),
        forward ? "end" : "start",
        false,
      ).selection.focus;
    }
    const offset =
      unit === "lineBoundary" || unit === "paragraphBoundary"
        ? hardLineBoundary(this.text, at.offset, direction)
        : segmentBoundary(this.text, at.offset, direction, unit);
    return offset === at.offset ? at : caret(offset, direction);
  }

  private move(
    {
      direction,
      unit,
      extend = false,
      lines = 1,
    }: Extract<TextCommand, { type: "move" }>,
    paragraph?: GlyphParagraph,
  ) {
    const { anchor, focus } = this.selection;
    const forward = direction === "forward";
    this.preferredX = unit === "line" ? this.preferredX : undefined;
    if (unit === "line") {
      if (!paragraph) return;
      let next = this.selection;
      for (let i = 0; i < lines; i++) {
        const moved = moveParagraphSelection(
          paragraph,
          next,
          forward ? "down" : "up",
          extend,
          this.preferredX,
        );
        next = moved.selection;
        this.preferredX = moved.preferredX;
      }
      this.storeSelection(next);
      return;
    }
    let next: TextCaret;
    if (unit === "grapheme" && paragraph) {
      next = moveParagraphSelection(
        paragraph,
        this.selection,
        forward ? "right" : "left",
        extend,
      ).selection.focus;
    } else if (
      !extend &&
      unit === "grapheme" &&
      anchor.offset !== focus.offset
    ) {
      next = anchor.offset > focus.offset === forward ? anchor : focus;
    } else {
      next = this.boundary(focus, direction, unit, paragraph);
    }
    this.storeSelection({ anchor: extend ? anchor : next, focus: next });
  }
}
