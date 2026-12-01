import type { Color } from '../core/color.ts';
import type { Paint } from '../core/paint.ts';
import type { RectNode } from '../scene.ts';

export type PaintTarget = 'fill' | 'stroke';
export type AppearanceChange =
  | { kind: 'enabled'; target: PaintTarget; enabled: boolean }
  | { kind: 'color'; target: PaintTarget; stop: 0 | 1; color: Color }
  | { kind: 'paintMode'; target: PaintTarget; mode: Paint['type'] }
  | { kind: 'opacity'; target: PaintTarget; opacity: number }
  | { kind: 'strokeWidth'; width: number };

function defaultColor(target: PaintTarget): Color {
  return target === 'fill' ? { r: 22 / 255, g: 135 / 255, b: 1, a: 1 }
    : { r: 1, g: 1, b: 1, a: 1 };
}

/** Return the retained paint, including while the target is disabled. */
export function getPaint(node: RectNode, target: PaintTarget): Paint | undefined {
  return target === 'fill' ? node.fill : node.stroke?.paint;
}

export function isPaintEnabled(node: RectNode, target: PaintTarget): boolean {
  return getPaint(node, target) !== undefined
    && (target === 'fill' ? node.fillEnabled : node.strokeEnabled) !== false;
}

export function getPaintColor(node: RectNode, target: PaintTarget, stop: 0 | 1 = 0): Color {
  const paint = getPaint(node, target);
  return paint?.type === 'solid' ? paint.color
    : paint?.type === 'linear-gradient' ? paint.colors[stop] : defaultColor(target);
}

/** The brightest alpha stop is the paint's opacity; stop ratios are retained. */
export function getPaintOpacity(node: RectNode, target: PaintTarget): number {
  const paint = getPaint(node, target);
  if (!paint) return 100;
  return (paint.type === 'solid' ? paint.color.a : Math.max(paint.colors[0].a, paint.colors[1].a)) * 100;
}

function validColor(color: Color): boolean {
  return !!color && [color.r, color.g, color.b, color.a]
    .every((value) => Number.isFinite(value) && value >= 0 && value <= 1);
}

/** Shared validation keeps rejected previews from replacing a valid draft. */
export function isValidAppearanceChange(change: AppearanceChange): boolean {
  if (!change) return false;
  if (change.kind === 'strokeWidth') return Number.isFinite(change.width) && change.width >= 0 && change.width <= 1_000_000;
  if (change.target !== 'fill' && change.target !== 'stroke') return false;
  switch (change.kind) {
    case 'enabled': return typeof change.enabled === 'boolean';
    case 'color': return (change.stop === 0 || change.stop === 1) && validColor(change.color);
    case 'paintMode': return change.mode === 'solid' || change.mode === 'linear-gradient';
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
export function setAppearance(node: RectNode, change: AppearanceChange): RectNode {
  if (!isValidAppearanceChange(change)) return node;
  if (change.kind === 'enabled') {
    if (isPaintEnabled(node, change.target) === change.enabled) return node;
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
  if (!isPaintEnabled(node, change.target)) return node;
  const paint = getPaint(node, change.target)!;
  if (change.kind === 'paintMode') {
    if (paint.type === change.mode) return node;
    const alternate = change.target === 'fill' ? node.fillAlternate : node.strokeAlternate;
    const color = paint.type === 'solid' ? paint.color : paint.colors[0];
    const replacement: Paint = alternate?.type === change.mode ? alternate
      : change.mode === 'solid' ? { type: 'solid', color: { ...color } }
        : {
          type: 'linear-gradient', start: { x: 0, y: node.height / 2 }, end: { x: node.width, y: node.height / 2 },
          colors: [{ ...color }, { ...color, a: 0 }],
        };
    const changed = replacePaint(node, change.target, replacement);
    return change.target === 'fill' ? { ...changed, fillAlternate: paint } : { ...changed, strokeAlternate: paint };
  }
  if (change.kind === 'color') {
    if (paint.type === 'solid') {
      if (change.stop !== 0 || sameColor(paint.color, change.color)) return node;
      return replacePaint(node, change.target, { ...paint, color: { ...change.color } });
    }
    if (sameColor(paint.colors[change.stop], change.color)) return node;
    const colors: [Color, Color] = [...paint.colors];
    colors[change.stop] = { ...change.color };
    return replacePaint(node, change.target, { ...paint, colors });
  }
  const alpha = change.opacity / 100;
  if (paint.type === 'solid') {
    if (paint.color.a === alpha) return node;
    return replacePaint(node, change.target, { ...paint, color: { ...paint.color, a: alpha } });
  }
  const maximum = Math.max(paint.colors[0].a, paint.colors[1].a);
  if (maximum === alpha) return node;
  const opacity = (color: Color): Color => ({ ...color, a: maximum === 0 ? alpha : color.a / maximum * alpha });
  return replacePaint(node, change.target, { ...paint, colors: [opacity(paint.colors[0]), opacity(paint.colors[1])] });
}
