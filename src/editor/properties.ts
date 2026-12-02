import type { RectNode } from '../scene.ts';
import { getNodeMetrics, getRectCorners, resizeNodeGeometry, setNodeRotation, translateNode } from './geometry.ts';

export const RECT_PROPERTIES = Object.freeze(['x', 'y', 'width', 'height', 'rotation', 'cornerRadius'] as const);
export type RectProperty = typeof RECT_PROPERTIES[number];
export const MAX_PROPERTY_VALUE = 1_000_000;

export function propertyMinimum(property: RectProperty): number {
  if (property === 'x' || property === 'y' || property === 'rotation') return -MAX_PROPERTY_VALUE;
  return property === 'cornerRadius' ? 0 : 0.01;
}

/** Position is the transformed top-left; all properties are independent of camera zoom. */
export function getRectProperty(node: RectNode, property: RectProperty): number {
  if (property === 'x' || property === 'y') return getRectCorners(node).nw[property];
  if (property === 'rotation') return getNodeMetrics(node).rotation;
  return node[property] ?? 0;
}

function validPropertyValue(value: number, property: RectProperty): boolean {
  return Number.isFinite(value) && value >= propertyMinimum(property) && value <= MAX_PROPERTY_VALUE;
}

/** Keep incomplete or invalid text drafts separate from numeric document state. */
export function parsePropertyValue(text: string, property: RectProperty): number | null {
  return parseNumericValue(text, propertyMinimum(property), MAX_PROPERTY_VALUE);
}

export function parseNumericValue(text: string, minimum: number, maximum: number): number | null {
  const draft = text.trim();
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(draft)) return null;
  const value = Number(draft);
  return Number.isFinite(value) && value >= minimum && value <= maximum ? value === 0 ? 0 : value : null;
}

/** Position edits translate in scene space; size retains the origin and rotation the center. */
export function setRectProperty(node: RectNode, property: RectProperty, value: number): RectNode {
  if (!validPropertyValue(value, property) || value === getRectProperty(node, property)) return node;
  if (property === 'x' || property === 'y') {
    const delta = value - getRectProperty(node, property);
    return translateNode(node, { x: property === 'x' ? delta : 0, y: property === 'y' ? delta : 0 });
  }
  if (property === 'rotation') return setNodeRotation(node, value);
  if (property === 'cornerRadius') return { ...node, cornerRadius: value };
  return resizeNodeGeometry(node, property === 'width' ? value : node.width, property === 'height' ? value : node.height);
}
