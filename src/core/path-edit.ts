import type { Point } from "./geometry.ts";
import { isValidVectorGraphic } from "./path.ts";
import type { Path, VectorGraphic } from "./path.ts";

export type PathPointRef = Readonly<{
  shapeIndex: number;
  commandIndex: number;
  part: "to" | "control1" | "control2";
}>;

export type PathEditorPoint = {
  ref: PathPointRef;
  point: Point;
  kind: "anchor" | "control";
  /** Controls are attached by path topology, even when unrelated anchors coincide. */
  anchor?: Point;
  anchorRef?: PathPointRef;
};

export function samePathPoint(
  a: PathPointRef | undefined,
  b: PathPointRef | undefined,
): boolean {
  return (
    a === b ||
    (!!a &&
      !!b &&
      a.shapeIndex === b.shapeIndex &&
      a.commandIndex === b.commandIndex &&
      a.part === b.part)
  );
}

function key(ref: PathPointRef): string {
  return `${ref.shapeIndex}:${ref.commandIndex}:${ref.part}`;
}
function equalPosition(a: Readonly<Point>, b: Readonly<Point>): boolean {
  return a.x === b.x && a.y === b.y;
}

/** An explicit return to the start before close is one editable seam anchor. */
function closedSeams(path: Path): Map<number, number> {
  const seams = new Map<number, number>();
  let start = -1;
  let end = -1;
  path.forEach((command, index) => {
    if (command.type === "move") start = end = index;
    else if (command.type !== "close") end = index;
    else {
      const first = path[start];
      const last = path[end];
      if (
        start !== end &&
        first?.type === "move" &&
        last &&
        last.type !== "close" &&
        equalPosition(first.to, last.to)
      )
        seams.set(end, start);
      start = end = -1;
    }
  });
  return seams;
}

function topology(graphic: VectorGraphic): {
  points: PathEditorPoint[];
  aliases: Map<string, PathPointRef>;
} {
  const points: PathEditorPoint[] = [];
  const aliases = new Map<string, PathPointRef>();
  if (!isValidVectorGraphic(graphic)) return { points, aliases };
  graphic.shapes.forEach(({ path }, shapeIndex) => {
    const seams = closedSeams(path);
    const anchorRef = (commandIndex: number): PathPointRef => ({
      shapeIndex,
      commandIndex: seams.get(commandIndex) ?? commandIndex,
      part: "to",
    });
    for (const [end, start] of seams) {
      aliases.set(
        key({ shapeIndex, commandIndex: end, part: "to" }),
        anchorRef(start),
      );
    }
    let previous = -1;
    path.forEach((command, commandIndex) => {
      if (command.type === "close") {
        previous = -1;
        return;
      }
      const ref = anchorRef(commandIndex);
      if (!seams.has(commandIndex))
        points.push({ ref, point: { ...command.to }, kind: "anchor" });
      if (command.type === "cubic") {
        for (const [part, index] of [
          ["control1", previous],
          ["control2", commandIndex],
        ] as const) {
          const attached = anchorRef(index);
          const anchor = path[attached.commandIndex];
          if (anchor && anchor.type !== "close")
            points.push({
              ref: { shapeIndex, commandIndex, part },
              point: { ...command[part] },
              kind: "control",
              anchor: { ...anchor.to },
              anchorRef: attached,
            });
        }
      }
      previous = commandIndex;
    });
  });
  return { points, aliases };
}

/** All anchors and cubic controls; explicitly closed duplicate endpoints share one anchor. */
export function pathEditorPoints(graphic: VectorGraphic): PathEditorPoint[] {
  return topology(graphic).points;
}

/** The selected anchor and its handles, or the anchor attached to a selected handle. */
export function relatedPathPoints(
  graphic: VectorGraphic,
  selectedRef: PathPointRef | undefined,
): PathEditorPoint[] {
  if (!selectedRef) return [];
  const { points, aliases } = topology(graphic);
  const selected = points.find((point) =>
    samePathPoint(point.ref, aliases.get(key(selectedRef)) ?? selectedRef),
  );
  if (!selected) return [];
  const anchor = selected.kind === "anchor" ? selected.ref : selected.anchorRef;
  return points.filter(
    (point) =>
      samePathPoint(point.ref, anchor) ||
      (point.kind === "control" && samePathPoint(point.anchorRef, anchor)),
  );
}

function applyPointUpdates(
  graphic: VectorGraphic,
  updates: ReadonlyMap<string, Point>,
): VectorGraphic {
  if (!updates.size) return graphic;
  let changed = false;
  const shapes = graphic.shapes.map((shape, shapeIndex) => {
    let shapeChanged = false;
    const path = shape.path.map((command, commandIndex) => {
      if (command.type === "close") return command;
      const updated = (part: PathPointRef["part"]) =>
        updates.get(key({ shapeIndex, commandIndex, part }));
      const to = updated("to") ?? command.to;
      if (command.type !== "cubic") {
        if (to === command.to) return command;
        shapeChanged = true;
        return { ...command, to };
      }
      const control1 = updated("control1") ?? command.control1;
      const control2 = updated("control2") ?? command.control2;
      if (
        to === command.to &&
        control1 === command.control1 &&
        control2 === command.control2
      )
        return command;
      shapeChanged = true;
      return { ...command, to, control1, control2 };
    });
    if (!shapeChanged) return shape;
    changed = true;
    return { ...shape, path };
  });
  return changed ? { ...graphic, shapes } : graphic;
}

/**
 * Translate a selection together. Anchors carry their handles; a handle selected
 * alongside its anchor still moves only once. Seam aliases and duplicate refs
 * are deduplicated, stale refs are ignored, and an overflowing edit is rejected.
 */
export function translatePathPoints(
  graphic: VectorGraphic,
  refs: readonly PathPointRef[],
  delta: Point,
): VectorGraphic {
  if (
    ![delta.x, delta.y].every(Number.isFinite) ||
    (delta.x === 0 && delta.y === 0) ||
    !refs.length
  )
    return graphic;
  const { points, aliases } = topology(graphic);
  const selected = new Set(
    refs.map((ref) => key(aliases.get(key(ref)) ?? ref)),
  );
  const updates = new Map<string, Point>();
  for (const point of points) {
    if (
      !selected.has(key(point.ref)) &&
      !(point.anchorRef && selected.has(key(point.anchorRef)))
    )
      continue;
    const next = { x: point.point.x + delta.x, y: point.point.y + delta.y };
    if (![next.x, next.y].every(Number.isFinite)) return graphic;
    if (!equalPosition(point.point, next)) updates.set(key(point.ref), next);
  }
  for (const [alias, original] of aliases) {
    const next = updates.get(key(original));
    if (next) updates.set(alias, next);
  }
  return applyPointUpdates(graphic, updates);
}

/**
 * Move one point without mutating its snapshot. Anchors carry attached handles;
 * controls move freely. Invalid/stale references and nonfinite edits are ignored.
 */
export function movePathPoint(
  graphic: VectorGraphic,
  ref: PathPointRef,
  point: Point,
): VectorGraphic {
  if (![point.x, point.y].every(Number.isFinite)) return graphic;
  const { points, aliases } = topology(graphic);
  const canonical = aliases.get(key(ref)) ?? ref;
  const selected = points.find((candidate) =>
    samePathPoint(candidate.ref, canonical),
  );
  if (!selected || equalPosition(selected.point, point)) return graphic;
  const updates = new Map<string, Point>([[key(canonical), { ...point }]]);
  if (selected.kind === "anchor") {
    const dx = point.x - selected.point.x;
    const dy = point.y - selected.point.y;
    if (![dx, dy].every(Number.isFinite)) return graphic;
    for (const [alias, original] of aliases) {
      if (samePathPoint(original, canonical)) updates.set(alias, { ...point });
    }
    for (const control of points) {
      if (
        control.kind !== "control" ||
        !samePathPoint(control.anchorRef, canonical)
      )
        continue;
      const next = { x: control.point.x + dx, y: control.point.y + dy };
      if (![next.x, next.y].every(Number.isFinite)) return graphic;
      updates.set(key(control.ref), next);
    }
  }
  return applyPointUpdates(graphic, updates);
}

/** Nearest point within a radius in the caller's coordinate space; ties keep input order. */
export function hitPathPoint(
  points: readonly PathEditorPoint[],
  pointer: Point,
  radius: number,
): PathEditorPoint | undefined {
  if (![pointer.x, pointer.y, radius].every(Number.isFinite) || radius < 0)
    return undefined;
  let nearest: PathEditorPoint | undefined;
  let distance = radius;
  for (const point of points) {
    const next = Math.hypot(
      pointer.x - point.point.x,
      pointer.y - point.point.y,
    );
    if (next <= radius && (!nearest || next < distance)) {
      nearest = point;
      distance = next;
    }
  }
  return nearest;
}
