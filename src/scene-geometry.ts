import { IDENTITY, compose, translation, type Point } from "./core/geometry.ts";
import {
  isGradient,
  secondaryPoint,
  type GradientPaint,
} from "./core/paint.ts";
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
  paint: GradientPaint,
  sx: number,
  sy: number,
): GradientPaint {
  const scale = ({ x, y }: Point) => ({ x: x * sx, y: y * sy });
  const axis = { start: scale(paint.start), end: scale(paint.end) };
  if (paint.type === "linear-gradient") return { ...paint, ...axis };
  return { ...paint, ...axis, secondary: scale(secondaryPoint(paint)) };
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
  if (isGradient(node.fill)) resized.fill = resizeGradient(node.fill, sx, sy);
  if (node.stroke && isGradient(node.stroke.paint)) {
    resized.stroke = {
      ...node.stroke,
      paint: resizeGradient(node.stroke.paint, sx, sy),
    };
  }
  if (isGradient(node.fillAlternate))
    resized.fillAlternate = resizeGradient(node.fillAlternate, sx, sy);
  if (isGradient(node.strokeAlternate))
    resized.strokeAlternate = resizeGradient(node.strokeAlternate, sx, sy);
  return resized as T;
}
