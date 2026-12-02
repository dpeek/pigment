import type { RectNode, SceneNode } from '../scene.ts';
import { getTextLineHeight, sizeTextNode } from '../text-layout.ts';
import { getNodeMetrics, getRectCorners, resizeNodeGeometry, setNodeRotation, translateNode } from './geometry.ts';

export const GEOMETRY_PROPERTIES = ['x', 'y', 'width', 'height', 'rotation'] as const;
export const RECT_PROPERTIES = Object.freeze([...GEOMETRY_PROPERTIES, 'cornerRadius'] as const);
export type RectProperty = typeof RECT_PROPERTIES[number];
export const TEXT_PROPERTIES = [...GEOMETRY_PROPERTIES, 'fontSize', 'lineHeight'] as const;
export type NodeProperty = RectProperty | typeof TEXT_PROPERTIES[number];
export type PropertyValue = number | 'auto';
export const MAX_PROPERTY_VALUE = 1_000_000;

export function propertyMinimum(property: NodeProperty): number {
  if (property === 'x' || property === 'y' || property === 'rotation') return -MAX_PROPERTY_VALUE;
  return property === 'cornerRadius' || property === 'lineHeight' ? 0 : 0.01;
}

/** Position is the transformed top-left; all properties are independent of camera zoom. */
export function getNodeProperty(node: SceneNode, property: NodeProperty): number {
  if (property === 'x' || property === 'y') return getRectCorners(node).nw[property];
  if (property === 'rotation') return getNodeMetrics(node).rotation;
  if (property === 'fontSize') return node.type === 'text' ? node.fontSize : 0;
  if (property === 'lineHeight') return node.type === 'text' ? getTextLineHeight(node) : 0;
  if (property === 'cornerRadius') return node.type === 'rect' ? node.cornerRadius ?? 0 : 0;
  return node[property];
}

/** Keep incomplete or invalid text drafts separate from numeric document state. */
export function parsePropertyValue(text: string, property: NodeProperty): PropertyValue | null {
  if (property === 'lineHeight') {
    const draft = text.trim().toLowerCase();
    if (draft === '' || draft === 'auto') return 'auto';
    text = draft.replace(/px$/, '');
  }
  return parseNumericValue(text, propertyMinimum(property), MAX_PROPERTY_VALUE);
}

export function parseNumericValue(text: string, minimum: number, maximum: number): number | null {
  const draft = text.trim();
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(draft)) return null;
  const value = Number(draft);
  return Number.isFinite(value) && value >= minimum && value <= maximum ? value === 0 ? 0 : value : null;
}

export function isValidPropertyValue(property: NodeProperty, value: PropertyValue): boolean {
  if (value === 'auto') return property === 'lineHeight';
  return Number.isFinite(value) && value >= propertyMinimum(property) && value <= MAX_PROPERTY_VALUE;
}

/** Position edits translate in scene space; size retains the origin and rotation the center. */
export function setNodeProperty(node: RectNode, property: RectProperty, value: number): RectNode;
export function setNodeProperty(node: SceneNode, property: NodeProperty, value: PropertyValue): SceneNode;
export function setNodeProperty(node: SceneNode, property: NodeProperty, value: PropertyValue): SceneNode {
  if (!isValidPropertyValue(property, value)) return node;
  if (property === 'lineHeight') {
    if (node.type !== 'text' || (node.lineHeight ?? 'auto') === value) return node;
    const text = { ...node };
    if (value === 'auto') delete text.lineHeight;
    else text.lineHeight = value;
    return sizeTextNode(text);
  }
  if (value === 'auto' || value === getNodeProperty(node, property)) return node;
  if (property === 'x' || property === 'y') {
    const delta = value - getNodeProperty(node, property);
    return translateNode(node, { x: property === 'x' ? delta : 0, y: property === 'y' ? delta : 0 });
  }
  if (property === 'rotation') return setNodeRotation(node, value);
  if (property === 'fontSize') return node.type === 'text' ? sizeTextNode({ ...node, fontSize: value }) : node;
  if (property === 'cornerRadius') return node.type === 'rect' ? { ...node, cornerRadius: value } : node;
  return resizeNodeGeometry(node, property === 'width' ? value : node.width, property === 'height' ? value : node.height);
}

export { getNodeProperty as getRectProperty, setNodeProperty as setRectProperty };
