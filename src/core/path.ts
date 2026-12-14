import type { Point, Rect } from "./geometry.ts";

/** Editing constraints belong to an anchor, not to raster coverage. */
export type PathHandleMode = "free" | "aligned" | "mirrored";

/** Editable local-space geometry. Each contour starts with move and may end with close. */
export type PathCommand =
  | Readonly<{
      type: "move" | "line";
      to: Readonly<Point>;
      handleMode?: PathHandleMode;
    }>
  | Readonly<{
      type: "cubic";
      control1: Readonly<Point>;
      control2: Readonly<Point>;
      to: Readonly<Point>;
      handleMode?: PathHandleMode;
    }>
  | Readonly<{ type: "close" }>;

export type Path = readonly PathCommand[];

/** Strokes are centered on the path; unlike rectangle borders, they are not inset. */
export type PathStroke = Readonly<{
  width: number;
  cap: "butt" | "round" | "square";
  join: "miter" | "round" | "bevel";
  /** Defaults to 10, measured as the miter length divided by the stroke width. */
  miterLimit?: number;
}>;

/** Monochrome coverage; the caller supplies the tint independently of geometry. */
export type PathShape = Readonly<{
  path: Path;
  fill?: "nonzero" | "evenodd";
  stroke?: PathStroke;
  /** Retained appearance while a paint is switched off in the editor. */
  disabledFill?: "nonzero" | "evenodd";
  disabledStroke?: PathStroke;
}>;

export type VectorGraphic = Readonly<{
  viewBox: Readonly<Rect>;
  /** Painter's order: each shape fills, then strokes, before the next shape. */
  shapes: readonly PathShape[];
}>;

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function point(value: unknown): value is Readonly<Point> {
  return record(value) && finite(value.x) && finite(value.y);
}

/** Empty/move-only paths are valid while editing; drawing needs an open contour. */
function validPath(value: unknown): value is Path {
  if (!Array.isArray(value)) return false;
  let contour = false;
  for (const command of value) {
    if (!record(command)) return false;
    if (
      command.type !== "close" &&
      command.handleMode !== undefined &&
      !["free", "aligned", "mirrored"].includes(command.handleMode as string)
    )
      return false;
    switch (command.type) {
      case "move":
        if (!point(command.to)) return false;
        contour = true;
        break;
      case "line":
        if (!contour || !point(command.to)) return false;
        break;
      case "cubic":
        if (
          !contour ||
          !point(command.control1) ||
          !point(command.control2) ||
          !point(command.to)
        )
          return false;
        break;
      case "close":
        if (!contour) return false;
        contour = false;
        break;
      default:
        return false;
    }
  }
  return true;
}

/** Validate serialized or edited data before passing it to a rendering backend. */
export function isValidVectorGraphic(value: unknown): value is VectorGraphic {
  if (!record(value) || !record(value.viewBox) || !Array.isArray(value.shapes))
    return false;
  const { x, y, width, height } = value.viewBox;
  if (
    !finite(x) ||
    !finite(y) ||
    !finite(width) ||
    !finite(height) ||
    width <= 0 ||
    height <= 0 ||
    !Number.isFinite(x + width) ||
    !Number.isFinite(y + height)
  )
    return false;
  for (const shape of value.shapes) {
    if (!record(shape) || !validPath(shape.path)) return false;
    if (
      shape.fill !== undefined &&
      shape.fill !== "nonzero" &&
      shape.fill !== "evenodd"
    )
      return false;
    if (
      shape.disabledFill !== undefined &&
      shape.disabledFill !== "nonzero" &&
      shape.disabledFill !== "evenodd"
    )
      return false;
    for (const stroke of [shape.stroke, shape.disabledStroke]) {
      if (stroke === undefined) continue;
      if (
        !record(stroke) ||
        !finite(stroke.width) ||
        stroke.width <= 0 ||
        typeof stroke.cap !== "string" ||
        !["butt", "round", "square"].includes(stroke.cap) ||
        typeof stroke.join !== "string" ||
        !["miter", "round", "bevel"].includes(stroke.join) ||
        (stroke.miterLimit !== undefined &&
          (!finite(stroke.miterLimit) || stroke.miterLimit <= 0))
      )
        return false;
    }
  }
  return true;
}

/** Stable coverage key: edits invalidate derived data; tint and object key order do not. */
export function vectorGraphicKey(graphic: VectorGraphic): string {
  if (!isValidVectorGraphic(graphic))
    throw new RangeError("Invalid vector graphic.");
  const { x, y, width, height } = graphic.viewBox;
  return JSON.stringify([
    "path-v1",
    [x, y, width, height],
    graphic.shapes.map((shape) => [
      shape.path.map((command) =>
        command.type === "close"
          ? ["close"]
          : command.type === "cubic"
            ? [
                "cubic",
                command.control1.x,
                command.control1.y,
                command.control2.x,
                command.control2.y,
                command.to.x,
                command.to.y,
              ]
            : [command.type, command.to.x, command.to.y],
      ),
      shape.fill ?? null,
      shape.stroke
        ? [
            shape.stroke.width,
            shape.stroke.cap,
            shape.stroke.join,
            shape.stroke.miterLimit ?? 10,
          ]
        : null,
    ]),
  ]);
}

/** History includes editing constraints even when changing them leaves coverage unchanged. */
export function vectorGraphicEditKey(graphic: VectorGraphic): string {
  return JSON.stringify([
    vectorGraphicKey(graphic),
    graphic.shapes.map((shape) => [
      shape.path.map((command) =>
        command.type === "close" ? null : (command.handleMode ?? "free"),
      ),
      shape.disabledFill ?? null,
      shape.disabledStroke
        ? [
            shape.disabledStroke.width,
            shape.disabledStroke.cap,
            shape.disabledStroke.join,
            shape.disabledStroke.miterLimit ?? 10,
          ]
        : null,
    ]),
  ]);
}
