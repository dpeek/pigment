import type { Point, Rect } from "../core/geometry.ts";
import type { IconNode, RectNode, SceneNode, TextNode } from "../scene.ts";
import { sizeTextNode } from "../text-layout.ts";
import { translateNode } from "./geometry.ts";

/** Ignore clicks and tiny drags when finishing a new rectangle. */
export const MIN_DRAW_SIZE = 8;

/** Draw in any direction, keeping the press point as one corner. */
export function getDrawBounds(start: Point, end: Point, square = false): Rect {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const side = Math.max(Math.abs(dx), Math.abs(dy));
  const width = square ? side : Math.abs(dx);
  const height = square ? side : Math.abs(dy);
  return {
    x: dx < 0 ? start.x - width : start.x,
    y: dy < 0 ? start.y - height : start.y,
    width,
    height,
  };
}

export function createRectNode(id: string, bounds: Rect): RectNode {
  return {
    type: "rect",
    id,
    ...bounds,
    cornerRadius: 12,
    fill: { type: "solid", color: { r: 0.4, g: 0.75, b: 1, a: 1 } },
  };
}

export function createTextNode(id: string, point: Point): TextNode {
  return sizeTextNode({
    type: "text",
    id,
    ...point,
    text: "",
    fontSize: 24,
    sizing: "auto-width",
    fill: { type: "solid", color: { r: 1, g: 1, b: 1, a: 1 } },
  });
}

export function createIconNode(id: string, point: Point): IconNode {
  return {
    type: "icon",
    id,
    ...point,
    width: 24,
    height: 24,
    iconId: "check",
    fill: { type: "solid", color: { r: 1, g: 1, b: 1, a: 1 } },
  };
}

/** Give the copy independent paint data and offset it in scene coordinates. */
export function duplicateNode<T extends SceneNode>(node: T, id: string): T {
  return translateNode({ ...structuredClone(node), id }, { x: 20, y: 20 });
}

export { duplicateNode as duplicateRectNode };
