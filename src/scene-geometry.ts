import { IDENTITY, compose, translation, type Point } from "./core/geometry.ts";
import type { LinearGradientPaint } from "./core/paint.ts";
import type { BoxNode, ComponentNode, SceneNode } from "./scene.ts";

export function translateNode<T extends SceneNode>(node: T, delta: Point): T {
  return {
    ...node,
    transform: compose(
      translation(delta.x, delta.y),
      node.transform ?? IDENTITY,
    ),
  };
}

function resizeGradient(
  paint: LinearGradientPaint,
  sx: number,
  sy: number,
): LinearGradientPaint {
  return {
    ...paint,
    start: { x: paint.start.x * sx, y: paint.start.y * sy },
    end: { x: paint.end.x * sx, y: paint.end.y * sy },
  };
}

/** Resize layout-managed bounds while keeping the origin and paint proportions. */
export function resizeBoxOrComponent<T extends BoxNode | ComponentNode>(
  node: T,
  width: number,
  height: number,
): T {
  if (
    ![node.width, node.height, width, height].every(
      (value) => Number.isFinite(value) && value > 0,
    )
  )
    return node;
  if (node.type === "component")
    return width === node.width ? node : { ...node, width };
  if (width === node.width && height === node.height) return node;
  const sx = width / node.width;
  const sy = height / node.height;
  if (!Number.isFinite(sx) || !Number.isFinite(sy)) return node;
  const resized: BoxNode = { ...node, width, height };
  if (node.fill?.type === "linear-gradient")
    resized.fill = resizeGradient(node.fill, sx, sy);
  if (node.stroke?.paint.type === "linear-gradient") {
    resized.stroke = {
      ...node.stroke,
      paint: resizeGradient(node.stroke.paint, sx, sy),
    };
  }
  if (node.fillAlternate?.type === "linear-gradient")
    resized.fillAlternate = resizeGradient(node.fillAlternate, sx, sy);
  if (node.strokeAlternate?.type === "linear-gradient")
    resized.strokeAlternate = resizeGradient(node.strokeAlternate, sx, sy);
  return resized as T;
}
