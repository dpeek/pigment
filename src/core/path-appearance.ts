import { isValidVectorGraphic } from "./path.ts";
import type { PathShape, PathStroke, VectorGraphic } from "./path.ts";

export type PathAppearanceChange =
  | { type: "fill"; enabled: boolean }
  | { type: "stroke"; enabled: boolean }
  | { type: "stroke-width"; value: number };

const defaultStroke = (): PathStroke => ({
  width: 2,
  cap: "round",
  join: "round",
});

/** Change selected shapes together while retaining disabled appearance for later use. */
export function applyPathAppearance(
  graphic: VectorGraphic,
  shapeIndices: readonly number[],
  change: PathAppearanceChange,
): VectorGraphic {
  if (!isValidVectorGraphic(graphic)) return graphic;
  if (
    change.type === "stroke-width" &&
    (!Number.isFinite(change.value) ||
      change.value < 0.1 ||
      change.value > 1000)
  )
    return graphic;
  const selected = new Set(
    shapeIndices.filter(
      (index) =>
        Number.isInteger(index) && index >= 0 && index < graphic.shapes.length,
    ),
  );
  if (!selected.size) return graphic;
  let changed = false;
  const shapes = graphic.shapes.map((shape, index): PathShape => {
    if (!selected.has(index)) return shape;
    let next = shape;
    if (change.type === "fill") {
      if (change.enabled && !shape.fill) {
        const { disabledFill, ...rest } = shape;
        next = { ...rest, fill: disabledFill ?? "nonzero" };
      } else if (!change.enabled && shape.fill) {
        const { fill, ...rest } = shape;
        next = { ...rest, disabledFill: fill };
      }
    } else if (change.type === "stroke") {
      if (change.enabled && !shape.stroke) {
        const { disabledStroke, ...rest } = shape;
        next = { ...rest, stroke: disabledStroke ?? defaultStroke() };
      } else if (!change.enabled && shape.stroke) {
        const { stroke, ...rest } = shape;
        next = { ...rest, disabledStroke: stroke };
      }
    } else if (change.type === "stroke-width") {
      const stroke = shape.stroke ?? shape.disabledStroke ?? defaultStroke();
      if (stroke.width !== change.value) {
        const nextStroke = { ...stroke, width: change.value };
        next = shape.stroke
          ? { ...shape, stroke: nextStroke }
          : { ...shape, disabledStroke: nextStroke };
      }
    }
    changed ||= next !== shape;
    return next;
  });
  return changed ? { ...graphic, shapes } : graphic;
}
