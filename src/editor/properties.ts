import {
  DEFAULT_TEXT_FAMILY,
  fontWeightRange,
  normalizeFontWeight,
  resolveFontFamily,
} from "../font.ts";
import type { FontFamilyId } from "../font.ts";
import {
  frameHugDimension,
  isBoxNode,
  type FrameNode,
  type RectNode,
  type SceneNode,
} from "../scene.ts";
import type { StackChildGeometry } from "../frame-layout.ts";
import { getTextLineHeight, sizeTextNode } from "../text-layout.ts";
import {
  getNodeMetrics,
  getRectCorners,
  resizeNodeGeometry,
  setNodeRotation,
  translateNode,
} from "./geometry.ts";

export const GEOMETRY_PROPERTIES = [
  "x",
  "y",
  "width",
  "height",
  "rotation",
] as const;
export const RECT_PROPERTIES = Object.freeze([
  ...GEOMETRY_PROPERTIES,
  "cornerRadius",
] as const);
export type RectProperty = (typeof RECT_PROPERTIES)[number];
export const TEXT_STYLE_PROPERTIES = [
  "fontWeight",
  "fontSize",
  "lineHeight",
] as const;
export type TextStyleProperty = (typeof TEXT_STYLE_PROPERTIES)[number];
export const TEXT_PROPERTIES = [
  ...GEOMETRY_PROPERTIES,
  ...TEXT_STYLE_PROPERTIES,
] as const;
export const FRAME_LAYOUT_PROPERTIES = ["gap", "paddingX", "paddingY"] as const;
type FrameLayoutProperty = (typeof FRAME_LAYOUT_PROPERTIES)[number];
export type NodeProperty =
  RectProperty | (typeof TEXT_PROPERTIES)[number] | FrameLayoutProperty;
export type PropertyValue = number | "auto";
export const MAX_PROPERTY_VALUE = 1_000_000;

export function isFrameLayoutProperty(
  property: NodeProperty,
): property is FrameLayoutProperty {
  return (
    property === "gap" || property === "paddingX" || property === "paddingY"
  );
}

export function isNodePropertyLocked(
  node: SceneNode,
  property: NodeProperty,
  stack?: StackChildGeometry,
): boolean {
  if (node.type === "component" && property === "height") return true;
  if (property === frameHugDimension(node)) return true;
  return (
    !!stack &&
    (property === "x" ||
      property === "y" ||
      property === stack.fillDimension ||
      property === stack.stretchDimension)
  );
}

export function propertyMinimum(
  property: NodeProperty,
  family: FontFamilyId = DEFAULT_TEXT_FAMILY,
): number {
  if (property === "fontWeight")
    return fontWeightRange(resolveFontFamily(family)).minimum;
  if (property === "x" || property === "y" || property === "rotation")
    return -MAX_PROPERTY_VALUE;
  return property === "cornerRadius" ||
    property === "lineHeight" ||
    isFrameLayoutProperty(property)
    ? 0
    : 0.01;
}

export function propertyMaximum(
  property: NodeProperty,
  family: FontFamilyId = DEFAULT_TEXT_FAMILY,
): number {
  return property === "fontWeight"
    ? fontWeightRange(resolveFontFamily(family)).maximum
    : MAX_PROPERTY_VALUE;
}

/** Position is the transformed top-left; all properties are independent of camera zoom. */
export function getNodeProperty(
  node: SceneNode,
  property: NodeProperty,
): number {
  if (property === "x" || property === "y")
    return getRectCorners(node).nw[property];
  if (property === "rotation") return getNodeMetrics(node).rotation;
  if (property === "fontSize") return node.type === "text" ? node.fontSize : 0;
  if (property === "fontWeight")
    return node.type === "text"
      ? normalizeFontWeight(resolveFontFamily(node.fontFamily), node.fontWeight)
      : 0;
  if (property === "lineHeight")
    return node.type === "text" ? getTextLineHeight(node) : 0;
  if (property === "cornerRadius")
    return isBoxNode(node) ? (node.cornerRadius ?? 0) : 0;
  if (isFrameLayoutProperty(property))
    return node.type === "frame" ? (node.layout?.[property] ?? 0) : 0;
  return node[property];
}

/** Keep incomplete or invalid text drafts separate from numeric document state. */
export function parsePropertyValue(
  text: string,
  property: NodeProperty,
  family?: FontFamilyId,
): PropertyValue | null {
  if (property === "lineHeight") {
    const draft = text.trim().toLowerCase();
    if (draft === "" || draft === "auto") return "auto";
    text = draft.replace(/px$/, "");
  }
  return parseNumericValue(
    text,
    propertyMinimum(property, family),
    propertyMaximum(property, family),
  );
}

export function parseNumericValue(
  text: string,
  minimum: number,
  maximum: number,
): number | null {
  const draft = text.trim();
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(draft))
    return null;
  const value = Number(draft);
  return Number.isFinite(value) && value >= minimum && value <= maximum
    ? value === 0
      ? 0
      : value
    : null;
}

export function isValidPropertyValue(
  property: NodeProperty,
  value: PropertyValue,
  family?: FontFamilyId,
): boolean {
  if (value === "auto") return property === "lineHeight";
  return (
    Number.isFinite(value) &&
    value >= propertyMinimum(property, family) &&
    value <= propertyMaximum(property, family)
  );
}

/** Position edits translate in scene space; size retains the origin and rotation the center. */
export function setNodeProperty(
  node: RectNode,
  property: RectProperty,
  value: number,
): RectNode;
export function setNodeProperty(
  node: FrameNode,
  property: RectProperty,
  value: number,
): FrameNode;
export function setNodeProperty(
  node: SceneNode,
  property: NodeProperty,
  value: PropertyValue,
): SceneNode;
export function setNodeProperty(
  node: SceneNode,
  property: NodeProperty,
  value: PropertyValue,
): SceneNode {
  if (
    !isValidPropertyValue(
      property,
      value,
      node.type === "text" ? node.fontFamily : undefined,
    )
  )
    return node;
  if (property === "lineHeight") {
    if (node.type !== "text" || (node.lineHeight ?? "auto") === value)
      return node;
    const text = { ...node };
    if (value === "auto") delete text.lineHeight;
    else text.lineHeight = value;
    return sizeTextNode(text);
  }
  if (value === "auto" || value === getNodeProperty(node, property))
    return node;
  if (isFrameLayoutProperty(property)) {
    return node.type === "frame" && node.layout
      ? { ...node, layout: { ...node.layout, [property]: value } }
      : node;
  }
  if (property === "x" || property === "y") {
    const delta = value - getNodeProperty(node, property);
    return translateNode(node, {
      x: property === "x" ? delta : 0,
      y: property === "y" ? delta : 0,
    });
  }
  if (property === "rotation") return setNodeRotation(node, value);
  if (property === "fontSize" || property === "fontWeight")
    return node.type === "text"
      ? sizeTextNode({ ...node, [property]: value })
      : node;
  if (property === "cornerRadius")
    return isBoxNode(node) ? { ...node, cornerRadius: value } : node;
  return resizeNodeGeometry(
    node,
    property === "width" ? value : node.width,
    property === "height" ? value : node.height,
  );
}

export {
  getNodeProperty as getRectProperty,
  setNodeProperty as setRectProperty,
};
