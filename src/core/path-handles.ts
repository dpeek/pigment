import type { Point } from "./geometry.ts";
import {
  movePathPoint,
  relatedPathPoints,
  samePathPoint,
} from "./path-edit.ts";
import type { PathEditorPoint, PathPointRef } from "./path-edit.ts";
import type { PathHandleMode, VectorGraphic } from "./path.ts";

type HandlePair = { anchor: PathEditorPoint; controls: PathEditorPoint[] };
const key = (ref: PathPointRef) =>
  `${ref.shapeIndex}:${ref.commandIndex}:${ref.part}`;
const samePosition = (a: Point, b: Point) => a.x === b.x && a.y === b.y;
const finite = (point: Point) =>
  Number.isFinite(point.x) && Number.isFinite(point.y);

function pair(
  graphic: VectorGraphic,
  ref: PathPointRef,
): HandlePair | undefined {
  const related = relatedPathPoints(graphic, ref);
  const anchor = related.find((point) => point.kind === "anchor");
  const controls = related.filter((point) => point.kind === "control");
  return anchor && controls.length === 2 ? { anchor, controls } : undefined;
}

/** Resolve anchors, selected handles, and seam aliases to unique two-handle anchors. */
export function editableHandleAnchors(
  graphic: VectorGraphic,
  refs: readonly PathPointRef[],
): PathPointRef[] {
  const anchors = new Map<string, PathPointRef>();
  for (const ref of refs) {
    const handles = pair(graphic, ref);
    if (handles) anchors.set(key(handles.anchor.ref), handles.anchor.ref);
  }
  return [...anchors.values()];
}

/** The canonical anchor stores the mode, including when queried through a handle. */
export function pathHandleMode(
  graphic: VectorGraphic,
  ref: PathPointRef,
): PathHandleMode {
  const anchor = relatedPathPoints(graphic, ref).find(
    (point) => point.kind === "anchor",
  );
  const command =
    anchor &&
    graphic.shapes[anchor.ref.shapeIndex]?.path[anchor.ref.commandIndex];
  return command && command.type !== "close"
    ? (command.handleMode ?? "free")
    : "free";
}

function oppositePosition(
  anchor: Point,
  reference: Point,
  opposite: Point,
  mode: PathHandleMode,
): Point | undefined {
  if (mode === "free") return opposite;
  const dx = reference.x - anchor.x,
    dy = reference.y - anchor.y;
  if (![dx, dy].every(Number.isFinite)) return undefined;
  if (mode === "mirrored") {
    const result = { x: anchor.x - dx, y: anchor.y - dy };
    return finite(result) ? result : undefined;
  }
  const referenceLength = Math.hypot(dx, dy);
  const oppositeLength = Math.hypot(
    opposite.x - anchor.x,
    opposite.y - anchor.y,
  );
  if (![referenceLength, oppositeLength].every(Number.isFinite))
    return undefined;
  // A collapsed handle has no direction. Keep the other side until it is extended.
  if (referenceLength === 0) return opposite;
  const result = {
    x: anchor.x - (dx / referenceLength) * oppositeLength,
    y: anchor.y - (dy / referenceLength) * oppositeLength,
  };
  return finite(result) ? result : undefined;
}

function withMode(
  graphic: VectorGraphic,
  ref: PathPointRef,
  mode: PathHandleMode,
): VectorGraphic {
  const shape = graphic.shapes[ref.shapeIndex]!;
  const command = shape.path[ref.commandIndex]!;
  if (command.type === "close" || (command.handleMode ?? "free") === mode)
    return graphic;
  const path = shape.path.map((candidate, index) =>
    index === ref.commandIndex ? { ...command, handleMode: mode } : candidate,
  );
  return {
    ...graphic,
    shapes: graphic.shapes.map((candidate, index) =>
      index === ref.shapeIndex ? { ...shape, path } : candidate,
    ),
  };
}

/**
 * Link eligible handles while retaining the chosen handle (outgoing by default).
 * If that handle is collapsed, use the nonzero side as the reference instead.
 * Free mode changes only the constraint. Any overflowing edit is rejected whole.
 */
export function setPathHandleMode(
  graphic: VectorGraphic,
  refs: readonly PathPointRef[],
  mode: PathHandleMode,
): VectorGraphic {
  if (!["free", "aligned", "mirrored"].includes(mode)) return graphic;
  let result = graphic;
  for (const anchorRef of editableHandleAnchors(graphic, refs)) {
    if (pathHandleMode(result, anchorRef) === mode) continue;
    const handles = pair(result, anchorRef)!;
    let reference =
      handles.controls.find((control) =>
        refs.some((ref) => samePathPoint(control.ref, ref)),
      ) ??
      handles.controls.find((control) => control.ref.part === "control1") ??
      handles.controls[0]!;
    let opposite = handles.controls.find((control) => control !== reference)!;
    if (
      samePosition(reference.point, handles.anchor.point) &&
      !samePosition(opposite.point, handles.anchor.point)
    ) {
      [reference, opposite] = [opposite, reference];
    }
    const position = oppositePosition(
      handles.anchor.point,
      reference.point,
      opposite.point,
      mode,
    );
    if (!position) return graphic;
    result = movePathPoint(result, opposite.ref, position);
    result = withMode(result, anchorRef, mode);
  }
  return result;
}

/** Move one handle, enforcing its anchor's constraint without changing that constraint. */
export function movePathHandle(
  graphic: VectorGraphic,
  ref: PathPointRef,
  point: Point,
): VectorGraphic {
  if (ref.part === "to" || !finite(point)) return graphic;
  const handles = pair(graphic, ref);
  if (!handles) return movePathPoint(graphic, ref, point);
  const selected = handles.controls.find((control) =>
    samePathPoint(control.ref, ref),
  );
  if (!selected || samePosition(selected.point, point)) return graphic;
  const opposite = handles.controls.find((control) => control !== selected)!;
  const position = oppositePosition(
    handles.anchor.point,
    point,
    opposite.point,
    pathHandleMode(graphic, ref),
  );
  if (!position) return graphic;
  return movePathPoint(
    movePathPoint(graphic, ref, point),
    opposite.ref,
    position,
  );
}
