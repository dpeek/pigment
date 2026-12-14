import type { Point } from "./geometry.ts";
import type { PathPointRef } from "./path-edit.ts";
import { isValidVectorGraphic } from "./path.ts";
import type {
  Path,
  PathCommand,
  PathHandleMode,
  VectorGraphic,
} from "./path.ts";

type Anchor = {
  index: number;
  point: Readonly<Point>;
  handleMode?: PathHandleMode;
};
const equal = (a: Readonly<Point>, b: Readonly<Point>) =>
  a.x === b.x && a.y === b.y;
const mode = (anchor: Anchor) =>
  anchor.handleMode === undefined ? {} : { handleMode: anchor.handleMode };

/** Reconnect a deleted run using only handles belonging to its surviving ends. */
function bridge(
  from: Anchor,
  to: Anchor,
  outgoing: PathCommand,
  incoming: PathCommand,
  includeMode: boolean,
): PathCommand {
  const metadata = includeMode ? mode(to) : {};
  if (outgoing.type !== "cubic" && incoming.type !== "cubic")
    return { type: "line", to: to.point, ...metadata };
  return {
    type: "cubic",
    control1: outgoing.type === "cubic" ? outgoing.control1 : from.point,
    control2: incoming.type === "cubic" ? incoming.control2 : to.point,
    to: to.point,
    ...metadata,
  };
}

function deleteContour(
  path: Path,
  start: number,
  end: number,
  selected: ReadonlySet<number>,
): PathCommand[] {
  const original = path.slice(start, end);
  const closing =
    original.at(-1)?.type === "close" ? original.at(-1) : undefined;
  const commands = closing ? original.slice(0, -1) : original;
  const anchors: Anchor[] = commands.flatMap((command, offset) =>
    command.type === "close"
      ? []
      : [
          {
            index: start + offset,
            point: command.to,
            handleMode: command.handleMode,
          },
        ],
  );
  // A final explicit endpoint at the contour start is the same editable anchor.
  const seam =
    closing &&
    anchors.length > 1 &&
    equal(anchors[0]!.point, anchors.at(-1)!.point)
      ? anchors.pop()
      : undefined;
  const survivors = anchors
    .map((_, index) => index)
    .filter(
      (index) =>
        !selected.has(anchors[index]!.index) &&
        !(index === 0 && seam && selected.has(seam.index)),
    );
  if (survivors.length === anchors.length) return original;
  if (!survivors.length) return [];
  const first = anchors[survivors[0]!]!;
  const move: PathCommand =
    first.index === start
      ? path[start]!
      : { type: "move", to: first.point, ...mode(first) };
  if (survivors.length === 1) return [move];

  // Edges[i] leaves anchors[i], including the closing edge of a closed contour.
  const edges = commands.slice(1);
  if (closing && !seam) edges.push(closing);
  const result: PathCommand[] = [move];
  const connect = (
    fromIndex: number,
    toIndex: number,
    includeMode = true,
  ): PathCommand => {
    const outgoing = edges[fromIndex]!;
    if (toIndex === (fromIndex + 1) % anchors.length) return outgoing;
    const incoming = edges[(toIndex - 1 + anchors.length) % anchors.length]!;
    return bridge(
      anchors[fromIndex]!,
      anchors[toIndex]!,
      outgoing,
      incoming,
      includeMode,
    );
  };
  for (let i = 1; i < survivors.length; i++)
    result.push(connect(survivors[i - 1]!, survivors[i]!));
  if (closing) {
    const edge = connect(survivors.at(-1)!, survivors[0]!, false);
    if (edge.type !== "close") result.push(edge);
    result.push(closing);
  }
  return result;
}

/**
 * Delete anchors simultaneously, preserving independent contours and the handles
 * attached to surviving anchors. Removing anchors can change the curve's shape.
 * Controls and stale references are ignored; explicit closed seams share an anchor.
 */
export function deletePathAnchors(
  graphic: VectorGraphic,
  refs: readonly PathPointRef[],
): VectorGraphic {
  if (!refs.length || !isValidVectorGraphic(graphic)) return graphic;
  const selections = new Map<number, Set<number>>();
  for (const ref of refs) {
    if (
      ref.part !== "to" ||
      !Number.isInteger(ref.shapeIndex) ||
      !Number.isInteger(ref.commandIndex)
    )
      continue;
    const command = graphic.shapes[ref.shapeIndex]?.path[ref.commandIndex];
    if (!command || command.type === "close") continue;
    let selected = selections.get(ref.shapeIndex);
    if (!selected) {
      selected = new Set();
      selections.set(ref.shapeIndex, selected);
    }
    selected.add(ref.commandIndex);
  }
  if (!selections.size) return graphic;
  let changed = false;
  const shapes = graphic.shapes.map((shape, shapeIndex) => {
    const selected = selections.get(shapeIndex);
    if (!selected) return shape;
    const path: PathCommand[] = [];
    let start = 0;
    for (let index = 1; index <= shape.path.length; index++) {
      if (index === shape.path.length || shape.path[index]!.type === "move") {
        path.push(...deleteContour(shape.path, start, index, selected));
        start = index;
      }
    }
    if (
      path.length === shape.path.length &&
      path.every((command, index) => command === shape.path[index])
    )
      return shape;
    changed = true;
    return { ...shape, path };
  });
  if (!changed) return graphic;
  const result = { ...graphic, shapes };
  return isValidVectorGraphic(result) ? result : graphic;
}
