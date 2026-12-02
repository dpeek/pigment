import type { Color } from '../core/color.ts';
import type { Paint } from '../core/paint.ts';
import type { RectNode, SceneNode } from '../scene.ts';
import { DEFAULT_DROP_SHADOW } from '../scene.ts';
import { MAX_PROPERTY_VALUE } from './properties.ts';

export const APPEARANCE_TARGETS = ['fill', 'stroke', 'shadow'] as const;
export type AppearanceTarget = typeof APPEARANCE_TARGETS[number];
type PaintTarget = Exclude<AppearanceTarget, 'shadow'>;
export type ShadowDimension = 'offsetX' | 'offsetY' | 'blur';
export type AppearanceChange =
  | { kind: 'enabled'; target: AppearanceTarget; enabled: boolean }
  | { kind: 'color'; target: AppearanceTarget; stop: 0 | 1; color: Color }
  | { kind: 'paintMode'; target: PaintTarget; mode: Paint['type'] }
  | { kind: 'opacity'; target: AppearanceTarget; opacity: number }
  | { kind: 'strokeWidth'; width: number }
  | { kind: 'shadowDimension'; property: ShadowDimension; value: number };

function defaultColor(target: AppearanceTarget): Color {
  if (target === 'shadow') return { ...DEFAULT_DROP_SHADOW.color };
  return target === 'fill' ? { r: 22 / 255, g: 135 / 255, b: 1, a: 1 }
    : { r: 1, g: 1, b: 1, a: 1 };
}

/** Return the retained paint, including while the target is disabled. */
export function getPaint(node: SceneNode, target: AppearanceTarget): Paint | undefined {
  if (node.type === 'frame') return undefined;
  if (node.type !== 'rect') return target === 'fill' ? node.fill : undefined;
  if (target === 'shadow') return node.dropShadow && { type: 'solid', color: node.dropShadow.color };
  return target === 'fill' ? node.fill : node.stroke?.paint;
}

export function isPaintEnabled(node: SceneNode, target: AppearanceTarget): boolean {
  if (node.type === 'frame') return false;
  if (node.type !== 'rect') return target === 'fill' && node.fillEnabled !== false;
  if (target === 'shadow') return !!node.dropShadow && node.dropShadow.enabled !== false;
  return getPaint(node, target) !== undefined
    && (target === 'fill' ? node.fillEnabled : node.strokeEnabled) !== false;
}

export function getPaintColor(node: SceneNode, target: AppearanceTarget, stop: 0 | 1 = 0): Color {
  const paint = getPaint(node, target);
  return paint && paint.type !== 'linear-gradient' ? paint.color
    : paint?.type === 'linear-gradient' ? paint.colors[stop] : defaultColor(target);
}

/** The brightest alpha stop is the paint's opacity; stop ratios are retained. */
export function getPaintOpacity(node: SceneNode, target: AppearanceTarget): number {
  const paint = getPaint(node, target);
  if (!paint) return defaultColor(target).a * 100;
  return (paint.type !== 'linear-gradient' ? paint.color.a : Math.max(paint.colors[0].a, paint.colors[1].a)) * 100;
}

function validColor(color: Color): boolean {
  return !!color && [color.r, color.g, color.b, color.a]
    .every((value) => Number.isFinite(value) && value >= 0 && value <= 1);
}

/** Shared validation keeps rejected previews from replacing a valid draft. */
export function isValidAppearanceChange(change: AppearanceChange): boolean {
  if (!change) return false;
  if (change.kind === 'strokeWidth') return Number.isFinite(change.width) && change.width >= 0 && change.width <= MAX_PROPERTY_VALUE;
  if (change.kind === 'shadowDimension') {
    return ['offsetX', 'offsetY', 'blur'].includes(change.property) && Number.isFinite(change.value)
      && change.value >= (change.property === 'blur' ? 0 : -MAX_PROPERTY_VALUE) && change.value <= MAX_PROPERTY_VALUE;
  }
  if (!APPEARANCE_TARGETS.includes(change.target)) return false;
  switch (change.kind) {
    case 'enabled': return typeof change.enabled === 'boolean';
    case 'color': return (change.stop === 0 || change.stop === 1 && change.target !== 'shadow') && validColor(change.color);
    case 'paintMode': return ['fill', 'stroke'].includes(change.target) && ['solid', 'linear-gradient', 'liquid-glass'].includes(change.mode);
    case 'opacity': return Number.isFinite(change.opacity) && change.opacity >= 0 && change.opacity <= 100;
    default: return false;
  }
}

function sameColor(a: Color, b: Color): boolean {
  return a.r === b.r && a.g === b.g && a.b === b.b && a.a === b.a;
}

function replacePaint(node: RectNode, target: PaintTarget, paint: Paint): RectNode {
  return target === 'fill' ? { ...node, fill: paint }
    : { ...node, stroke: { ...node.stroke!, paint } };
}

/** Immutable appearance changes preserve geometry and inactive paint settings. */
export function setAppearance(node: RectNode, change: AppearanceChange): RectNode;
export function setAppearance(node: SceneNode, change: AppearanceChange): SceneNode;
export function setAppearance(node: SceneNode, change: AppearanceChange): SceneNode {
  if (node.type === 'frame' || !isValidAppearanceChange(change)) return node;
  if (node.type !== 'rect') {
    if (!('target' in change) || change.target !== 'fill') return node;
    if (change.kind === 'enabled') return { ...node, fillEnabled: change.enabled };
    if (node.fillEnabled === false) return node;
    const previous = node.fill.color;
    const color = change.kind === 'opacity' ? { ...previous, a: change.opacity / 100 }
      : change.kind === 'color' && change.stop === 0 ? change.color : previous;
    return sameColor(previous, color) ? node : { ...node, fill: { type: 'solid', color: { ...color } } };
  }
  if (change.kind === 'enabled') {
    if (isPaintEnabled(node, change.target) === change.enabled) return node;
    if (change.target === 'shadow') return {
      ...node, dropShadow: { ...(node.dropShadow ?? structuredClone(DEFAULT_DROP_SHADOW)), enabled: change.enabled },
    };
    if (change.target === 'fill') return {
      ...node, fillEnabled: change.enabled,
      fill: node.fill ?? { type: 'solid', color: defaultColor('fill') },
    };
    return {
      ...node, strokeEnabled: change.enabled,
      stroke: node.stroke ?? { width: 2, paint: { type: 'solid', color: defaultColor('stroke') } },
    };
  }
  if (change.kind === 'strokeWidth') {
    if (!isPaintEnabled(node, 'stroke') || node.stroke!.width === change.width) return node;
    return { ...node, stroke: { ...node.stroke!, width: change.width } };
  }
  if (change.kind === 'shadowDimension') {
    const shadow = node.dropShadow;
    if (!shadow || shadow.enabled === false || shadow[change.property] === change.value) return node;
    return { ...node, dropShadow: { ...shadow, [change.property]: change.value } };
  }
  if (!isPaintEnabled(node, change.target)) return node;
  if (change.target === 'shadow') {
    const shadow = node.dropShadow!;
    const color = change.kind === 'color' ? change.color : { ...shadow.color, a: change.opacity / 100 };
    return sameColor(shadow.color, color) ? node : { ...node, dropShadow: { ...shadow, color: { ...color } } };
  }
  const paint = getPaint(node, change.target)!;
  if (change.kind === 'paintMode') {
    if (paint.type === change.mode) return node;
    const alternate = change.target === 'fill' ? node.fillAlternate : node.strokeAlternate;
    const color = paint.type !== 'linear-gradient' ? paint.color : paint.colors[0];
    const replacement: Paint = alternate?.type === change.mode ? alternate
      : change.mode === 'solid' || change.mode === 'liquid-glass' ? { type: change.mode, color: { ...color } }
        : {
          type: 'linear-gradient', start: { x: 0, y: node.height / 2 }, end: { x: node.width, y: node.height / 2 },
          colors: [{ ...color }, { ...color, a: 0 }],
        };
    const changed = replacePaint(node, change.target, replacement);
    return change.target === 'fill' ? { ...changed, fillAlternate: paint } : { ...changed, strokeAlternate: paint };
  }
  if (change.kind === 'color') {
    if (paint.type !== 'linear-gradient') {
      if (change.stop !== 0 || sameColor(paint.color, change.color)) return node;
      return replacePaint(node, change.target, { ...paint, color: { ...change.color } });
    }
    if (sameColor(paint.colors[change.stop], change.color)) return node;
    const colors: [Color, Color] = [...paint.colors];
    colors[change.stop] = { ...change.color };
    return replacePaint(node, change.target, { ...paint, colors });
  }
  const alpha = change.opacity / 100;
  if (paint.type !== 'linear-gradient') {
    if (paint.color.a === alpha) return node;
    return replacePaint(node, change.target, { ...paint, color: { ...paint.color, a: alpha } });
  }
  const maximum = Math.max(paint.colors[0].a, paint.colors[1].a);
  if (maximum === alpha) return node;
  const opacity = (color: Color): Color => ({ ...color, a: maximum === 0 ? alpha : color.a / maximum * alpha });
  return replacePaint(node, change.target, { ...paint, colors: [opacity(paint.colors[0]), opacity(paint.colors[1])] });
}
