import type { Point, Rect } from "./geometry.ts";
import { isValidVectorGraphic } from "./path.ts";
import type { Path, PathCommand, VectorGraphic } from "./path.ts";

/** A pen drag defines the outgoing handle; its incoming handle is reflected. */
export type PenAnchor = { point: Point; outgoing?: Point };

type PreparedAnchor = PenAnchor & { incoming?: Point };
const finitePoint = (point: Point | undefined): point is Point =>
  !!point && Number.isFinite(point.x) && Number.isFinite(point.y);

function prepare(anchors: readonly PenAnchor[]): PreparedAnchor[] | undefined {
  const prepared: PreparedAnchor[] = [];
  for (const anchor of anchors) {
    if (
      !anchor ||
      !finitePoint(anchor.point) ||
      (anchor.outgoing !== undefined && !finitePoint(anchor.outgoing))
    )
      return undefined;
    const point = { ...anchor.point };
    if (!anchor.outgoing) {
      prepared.push({ point });
      continue;
    }
    const outgoing = { ...anchor.outgoing };
    // Avoid overflowing 2 * point when the reflected coordinate is representable.
    const incoming = {
      x: point.x + (point.x - outgoing.x),
      y: point.y + (point.y - outgoing.y),
    };
    if (!finitePoint(incoming)) return undefined;
    prepared.push({ point, outgoing, incoming });
  }
  return prepared;
}

function segment(
  from: PreparedAnchor,
  to: PreparedAnchor,
  seam = false,
): PathCommand {
  const mode = to.outgoing && !seam ? { handleMode: "mirrored" as const } : {};
  return from.outgoing || to.incoming
    ? {
        type: "cubic",
        control1: from.outgoing ?? from.point,
        control2: to.incoming ?? to.point,
        to: to.point,
        ...mode,
      }
    : { type: "line", to: to.point, ...mode };
}

/**
 * Build one contour from clicks and handle drags without mutating the draft.
 * Empty/single-anchor drafts stay empty/move-only, even when closed is requested.
 * Any nonfinite anchor or overflowing reflected handle rejects the whole draft.
 */
export function penPath(anchors: readonly PenAnchor[], closed = false): Path {
  const prepared = prepare(anchors);
  const first = prepared?.[0];
  if (!prepared || !first) return [];
  const path: PathCommand[] = [
    {
      type: "move",
      to: first.point,
      ...(first.outgoing ? { handleMode: "mirrored" as const } : {}),
    },
  ];
  for (let i = 1; i < prepared.length; i++)
    path.push(segment(prepared[i - 1]!, prepared[i]!));
  if (closed && prepared.length > 1) {
    const last = prepared.at(-1)!;
    if (last.outgoing || first.incoming) path.push(segment(last, first, true));
    path.push({ type: "close" });
  }
  return path;
}

/** A draft has the catalog's standard round 2-unit stroke and no fill.
 * Invalid viewBoxes yield an empty 24-unit graphic rather than invalid renderer data.
 */
export function penGraphic(
  viewBox: Rect,
  anchors: readonly PenAnchor[],
  closed = false,
): VectorGraphic {
  const validViewBox = isValidVectorGraphic({ viewBox, shapes: [] });
  return {
    viewBox: validViewBox
      ? { ...viewBox }
      : { x: 0, y: 0, width: 24, height: 24 },
    shapes: [
      {
        path: validViewBox ? penPath(anchors, closed) : [],
        stroke: { width: 2, cap: "round", join: "round" },
      },
    ],
  };
}
