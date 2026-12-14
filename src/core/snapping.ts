import type { Point, Rect } from "./geometry.ts";

/** Capture distance and orthogonal search reach are measured in CSS pixels. */
export const SNAP_DISTANCE = 6;
export const SNAP_REACH = 160;

export type SnapGuide = {
  axis: "x" | "y";
  position: number;
  start: number;
  end: number;
};

type Candidate = {
  correction: number;
  position: number;
  movingAnchor: number;
  gap: number;
  target: Rect;
};

function validBounds(rect: Rect): boolean {
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    [
      rect.x,
      rect.y,
      rect.width,
      rect.height,
      rect.x + rect.width,
      rect.y + rect.height,
    ].every(Number.isFinite)
  );
}

function anchors(rect: Rect, axis: "x" | "y"): number[] {
  const size = axis === "x" ? rect.width : rect.height;
  return [rect[axis], rect[axis] + size / 2, rect[axis] + size];
}

function interval(rect: Rect, axis: "x" | "y"): [number, number] {
  return [rect[axis], rect[axis] + (axis === "x" ? rect.width : rect.height)];
}

function candidates(
  moving: Rect,
  targets: readonly Rect[],
  axis: "x" | "y",
  distance: number,
  reach: number,
): Candidate[] {
  const orthogonal = axis === "x" ? "y" : "x";
  const [start, end] = interval(moving, orthogonal);
  const movingAnchors = anchors(moving, axis);
  const result: Candidate[] = [];
  for (const target of targets) {
    if (!validBounds(target)) continue;
    const [targetStart, targetEnd] = interval(target, orthogonal);
    const gap = Math.max(0, targetStart - end, start - targetEnd);
    if (gap > reach) continue;
    for (const position of anchors(target, axis)) {
      movingAnchors.forEach((anchor, movingAnchor) => {
        const correction = position - anchor;
        if (Number.isFinite(correction) && Math.abs(correction) <= distance) {
          result.push({ correction, position, movingAnchor, gap, target });
        }
      });
    }
  }
  // Prefer the smallest correction, then the nearer shape. Numeric tie-breaks
  // keep selection independent of painter order when two targets compete.
  return result.sort(
    (a, b) =>
      Math.abs(a.correction) - Math.abs(b.correction) ||
      a.gap - b.gap ||
      a.position - b.position ||
      a.movingAnchor - b.movingAnchor ||
      a.target[orthogonal] - b.target[orthogonal] ||
      interval(a.target, orthogonal)[1] - interval(b.target, orthogonal)[1],
  );
}

/** Snap translated bounds to nearby edges or centers without changing their size. */
export function snapTranslation(
  bounds: Rect,
  delta: Point,
  targets: readonly Rect[],
  zoom: number,
): { delta: Point; guides: SnapGuide[] } {
  const unchanged = () => ({ delta, guides: [] });
  if (
    !validBounds(bounds) ||
    ![delta.x, delta.y, zoom].every(Number.isFinite) ||
    zoom <= 0
  )
    return unchanged();
  const moving = { ...bounds, x: bounds.x + delta.x, y: bounds.y + delta.y };
  if (!validBounds(moving)) return unchanged();
  const distance = SNAP_DISTANCE / zoom;
  const reach = SNAP_REACH / zoom;
  if (![distance, reach].every(Number.isFinite)) return unchanged();
  const x = candidates(moving, targets, "x", distance, reach);
  const y = candidates(moving, targets, "y", distance, reach);
  if (!x.length && !y.length) return unchanged();
  const adjusted = {
    x: delta.x + (x[0]?.correction ?? 0),
    y: delta.y + (y[0]?.correction ?? 0),
  };
  const final = {
    ...bounds,
    x: bounds.x + adjusted.x,
    y: bounds.y + adjusted.y,
  };
  if (!validBounds(final) || ![adjusted.x, adjusted.y].every(Number.isFinite))
    return unchanged();

  const guides: SnapGuide[] = [];
  for (const [axis, matches] of [
    ["x", x],
    ["y", y],
  ] as const) {
    if (!matches.length) continue;
    const orthogonal = axis === "x" ? "y" : "x";
    const [start, end] = interval(final, orthogonal);
    const winner = matches[0];
    const guide = { axis, position: winner.position, start, end };
    for (const match of matches) {
      // Show only the winning line on each axis, extending it across targets
      // that share that exact alignment rather than every nearby candidate.
      if (
        match.position !== winner.position ||
        Math.abs(match.correction - winner.correction) > 1e-9
      )
        continue;
      const [targetStart, targetEnd] = interval(match.target, orthogonal);
      guide.start = Math.min(guide.start, targetStart);
      guide.end = Math.max(guide.end, targetEnd);
    }
    guides.push(guide);
  }
  return { delta: adjusted, guides };
}
