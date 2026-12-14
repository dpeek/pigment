import type { Point, Rect } from "../core/geometry.ts";
import type { SceneNode } from "../scene.ts";
import { translateNode } from "./geometry.ts";
import { getSelectionBounds } from "./selection.ts";

export type ArrangementAction =
  | "align-left"
  | "align-center-x"
  | "align-right"
  | "align-top"
  | "align-center-y"
  | "align-bottom"
  | "distribute-x"
  | "distribute-y";

const EPSILON = 1e-9;

function validBounds(bounds: Rect | undefined): bounds is Rect {
  return (
    !!bounds &&
    bounds.width > 0 &&
    bounds.height > 0 &&
    [
      bounds.x,
      bounds.y,
      bounds.width,
      bounds.height,
      bounds.x + bounds.width,
      bounds.y + bounds.height,
    ].every(Number.isFinite)
  );
}

/** Arrange world-space bounds by translation only, retaining the original painter order. */
export function arrangeNodes(
  nodes: readonly SceneNode[],
  action: ArrangementAction,
): SceneNode[] {
  const unchanged = () => [...nodes];
  const distribution = action === "distribute-x" || action === "distribute-y";
  if (nodes.length < (distribution ? 3 : 2)) return unchanged();
  const bounds = nodes.map((node) => getSelectionBounds([node]));
  if (!bounds.every(validBounds)) return unchanged();
  const axis =
    action === "align-left" ||
    action === "align-center-x" ||
    action === "align-right" ||
    action === "distribute-x"
      ? "x"
      : "y";
  const size = axis === "x" ? "width" : "height";
  const offsets = nodes.map(() => 0);

  if (distribution) {
    const ordered = bounds
      .map((bounds, index) => ({ bounds, index }))
      .sort((a, b) => a.bounds[axis] - b.bounds[axis] || a.index - b.index);
    const first = ordered[0].bounds;
    const last = ordered[ordered.length - 1].bounds;
    const span = last[axis] + last[size] - first[axis];
    const gap =
      (span - ordered.reduce((sum, item) => sum + item.bounds[size], 0)) /
      (nodes.length - 1);
    if (!Number.isFinite(gap)) return unchanged();
    let position = first[axis];
    const positions = ordered.map((item, index) => {
      const target = index === ordered.length - 1 ? last[axis] : position;
      if (index > 0 && index < ordered.length - 1)
        offsets[item.index] = target - item.bounds[axis];
      position = target + item.bounds[size] + gap;
      return { position: target, index: item.index };
    });
    // A very large overlap can make equal gaps reverse item order. Keep those
    // arrangements unchanged instead of making repeated distribution reshuffle them.
    const reordered = [...positions].sort(
      (a, b) => a.position - b.position || a.index - b.index,
    );
    if (reordered.some((item, index) => item.index !== positions[index].index))
      return unchanged();
  } else {
    const selection = getSelectionBounds(nodes);
    if (!validBounds(selection)) return unchanged();
    const factor =
      action === "align-center-x" || action === "align-center-y"
        ? 0.5
        : action === "align-right" || action === "align-bottom"
          ? 1
          : 0;
    const target = selection[axis] + selection[size] * factor;
    bounds.forEach((bounds, index) => {
      offsets[index] = target - bounds[axis] - bounds[size] * factor;
    });
  }

  if (!offsets.every(Number.isFinite)) return unchanged();
  const result = nodes.map((node, index) => {
    if (Math.abs(offsets[index]) <= EPSILON) return node;
    const delta: Point = { x: 0, y: 0 };
    delta[axis] = offsets[index];
    return translateNode(node, delta);
  });
  return result.every((node) => validBounds(getSelectionBounds([node])))
    ? result
    : unchanged();
}
