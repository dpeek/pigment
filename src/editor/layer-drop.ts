import type { Point } from "../core/geometry.ts";
import type { SceneNode } from "../scene.ts";
import {
  layerRowBounds,
  pickLayerInsertion,
  pickLayerRow,
} from "./layers-layout.ts";
import type { LayersLayout } from "./layers-layout.ts";

export const LAYER_INDENT = 16;

/** Visible rows with indices in the underlying sibling array. Stacks read in layout order. */
export type LayerTreeRow = {
  node: SceneNode;
  depth: number;
  parentId: string | null;
  siblingIndex: number;
  layoutOrder?: boolean;
};
export type LayerDropTarget = {
  parentId: string | null;
  insertionIndex: number;
} & (
  | { kind: "inside"; frameId: string; row: number }
  | { kind: "between"; gap: number; depth: number }
);

function subtreeEnds(rows: readonly LayerTreeRow[]): number[] {
  const ends = rows.map(() => rows.length);
  const ancestors: number[] = [];
  for (let index = 0; index < rows.length; index++) {
    while (
      ancestors.length &&
      rows[ancestors[ancestors.length - 1]].depth >= rows[index].depth
    ) {
      ends[ancestors.pop()!] = index;
    }
    ancestors.push(index);
  }
  return ends;
}

/**
 * Frame centers are nesting targets; frame edges address the entire subtree.
 * At a shared gap, moving left chooses an ancestor boundary without ever
 * splitting that ancestor's subtree into disconnected rows.
 */
export function pickLayerDrop(
  layout: LayersLayout,
  rows: readonly LayerTreeRow[],
  point: Point,
): LayerDropTarget | undefined {
  let gap = pickLayerInsertion(layout, point);
  if (gap === undefined) return undefined;
  const ends = subtreeEnds(rows);
  let depth = Math.max(
    0,
    Math.floor((point.x - layout.scroll.viewport.x) / LAYER_INDENT),
  );
  const index = pickLayerRow(layout, point);
  if (index !== undefined) {
    const row = rows[index];
    if (!row) return undefined;
    depth = Math.min(depth, row.depth);
    if (row.node.type === "frame") {
      const bounds = layerRowBounds(layout, index);
      const portion = (point.y - bounds.y) / bounds.height;
      if (portion >= 0.25 && portion <= 0.75) {
        return {
          kind: "inside",
          parentId: row.node.id,
          frameId: row.node.id,
          insertionIndex: row.node.children.length,
          row: index,
        };
      }
      gap = portion < 0.25 ? index : ends[index];
    }
  }
  const candidates: Extract<LayerDropTarget, { kind: "between" }>[] = [];
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    const row = rows[rowIndex];
    const above = rowIndex === gap;
    if (!above && ends[rowIndex] !== gap) continue;
    const insertionIndex =
      row.siblingIndex + (row.layoutOrder ? Number(!above) : Number(above));
    candidates.push({
      kind: "between",
      parentId: row.parentId,
      insertionIndex,
      gap,
      depth: row.depth,
    });
  }
  if (!candidates.length) return undefined;
  candidates.sort((a, b) => a.depth - b.depth);
  return (
    [...candidates].reverse().find((candidate) => candidate.depth <= depth) ??
    candidates[0]
  );
}
