import type { Point } from "./geometry.ts";
import { relatedPathPoints } from "./path-edit.ts";
import type { PathPointRef } from "./path-edit.ts";
import { isValidVectorGraphic } from "./path.ts";
import type { PathCommand, VectorGraphic } from "./path.ts";

/** The command ending a segment; close commands describe the closing line. */
export type PathSegmentRef = Readonly<{
  shapeIndex: number;
  commandIndex: number;
}>;
export type PathEditorSegment = {
  ref: PathSegmentRef;
  from: Point;
  to: Point;
} & ({ kind: "line" } | { kind: "cubic"; control1: Point; control2: Point });

/** Moves start independent contours, and close contributes its implicit edge. */
export function pathEditorSegments(
  graphic: VectorGraphic,
): PathEditorSegment[] {
  const segments: PathEditorSegment[] = [];
  if (!isValidVectorGraphic(graphic)) return segments;
  graphic.shapes.forEach(({ path }, shapeIndex) => {
    let start: Readonly<Point> | undefined;
    let previous: Readonly<Point> | undefined;
    path.forEach((command, commandIndex) => {
      if (command.type === "move") {
        start = previous = command.to;
        return;
      }
      if (!previous || !start) return;
      const ref = { shapeIndex, commandIndex };
      const from = { ...previous };
      if (command.type === "close") {
        segments.push({ ref, kind: "line", from, to: { ...start } });
        start = previous = undefined;
        return;
      }
      const to = { ...command.to };
      segments.push(
        command.type === "cubic"
          ? {
              ref,
              kind: "cubic",
              from,
              to,
              control1: { ...command.control1 },
              control2: { ...command.control2 },
            }
          : { ref, kind: "line", from, to },
      );
      previous = command.to;
    });
  });
  return segments;
}

const equal = (a: Point, b: Point) => a.x === b.x && a.y === b.y;
// A weighted sum avoids overflowing b - a for large, opposite coordinates.
const mix = (a: Point, b: Point, t: number): Point => ({
  x: a.x * (1 - t) + b.x * t,
  y: a.y * (1 - t) + b.y * t,
});

/** Subdivision keeps tangent directions, but can shorten just one of a mirrored pair. */
function relaxedAnchors(
  graphic: VectorGraphic,
  ref: PathSegmentRef,
  control1: Point,
  control2: Point,
): Set<number> {
  const relaxed = new Set<number>();
  for (const part of ["control1", "control2"] as const) {
    const related = relatedPathPoints(graphic, { ...ref, part });
    const anchor = related.find((point) => point.kind === "anchor");
    const handles = related.filter((point) => point.kind === "control");
    if (!anchor || handles.length !== 2) continue;
    const command =
      graphic.shapes[anchor.ref.shapeIndex]!.path[anchor.ref.commandIndex]!;
    if (command.type === "close" || command.handleMode !== "mirrored") continue;
    const positions = handles.map((handle) =>
      handle.ref.commandIndex === ref.commandIndex
        ? handle.ref.part === "control1"
          ? control1
          : control2
        : handle.point,
    );
    const first = {
      x: positions[0]!.x - anchor.point.x,
      y: positions[0]!.y - anchor.point.y,
    };
    const second = {
      x: positions[1]!.x - anchor.point.x,
      y: positions[1]!.y - anchor.point.y,
    };
    const scale = Math.max(
      Math.hypot(first.x, first.y),
      Math.hypot(second.x, second.y),
    );
    if (Math.hypot(first.x + second.x, first.y + second.y) > scale * 1e-10)
      relaxed.add(anchor.ref.commandIndex);
  }
  return relaxed;
}

/** Insert an anchor without changing the path's geometry, using De Casteljau for cubics. */
export function splitPathSegment(
  graphic: VectorGraphic,
  ref: PathSegmentRef,
  t: number,
):
  | {
      graphic: VectorGraphic;
      inserted: PathPointRef;
    }
  | undefined {
  if (!Number.isFinite(t) || t <= 0 || t >= 1) return undefined;
  const segment = pathEditorSegments(graphic).find(
    ({ ref: candidate }) =>
      candidate.shapeIndex === ref.shapeIndex &&
      candidate.commandIndex === ref.commandIndex,
  );
  if (
    !segment ||
    (equal(segment.from, segment.to) &&
      (segment.kind === "line" ||
        (equal(segment.from, segment.control1) &&
          equal(segment.from, segment.control2))))
  )
    return undefined;

  const shape = graphic.shapes[ref.shapeIndex];
  const command = shape.path[ref.commandIndex];
  let replacements: PathCommand[];
  let relaxed = new Set<number>();
  if (segment.kind === "line") {
    replacements = [
      { type: "line", to: mix(segment.from, segment.to, t) },
      command,
    ];
  } else {
    const a = mix(segment.from, segment.control1, t);
    const b = mix(segment.control1, segment.control2, t);
    const c = mix(segment.control2, segment.to, t);
    const d = mix(a, b, t);
    const e = mix(b, c, t);
    const point = mix(d, e, t);
    relaxed = relaxedAnchors(graphic, ref, a, c);
    replacements = [
      {
        type: "cubic",
        control1: a,
        control2: d,
        to: point,
        handleMode: "aligned",
      },
      {
        ...command,
        type: "cubic",
        control1: e,
        control2: c,
        to: command.type === "cubic" ? command.to : segment.to,
      },
    ];
  }
  const path = [
    ...shape.path.slice(0, ref.commandIndex),
    ...replacements,
    ...shape.path.slice(ref.commandIndex + 1),
  ];
  for (const index of relaxed) {
    const nextIndex = index < ref.commandIndex ? index : index + 1;
    const anchor = path[nextIndex]!;
    if (anchor.type !== "close")
      path[nextIndex] = { ...anchor, handleMode: "aligned" };
  }
  const shapes = graphic.shapes.map((original, index) =>
    index === ref.shapeIndex ? { ...original, path } : original,
  );
  const edited = { ...graphic, shapes };
  if (!isValidVectorGraphic(edited)) return undefined;
  return { graphic: edited, inserted: { ...ref, part: "to" } };
}
