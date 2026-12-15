import type { Color } from "../core/color.ts";
import type { Rect } from "../core/geometry.ts";
import {
  gradientStops,
  isGradient,
  isGradientType,
  editGlassPaint,
  IMAGE_CENTER,
  isValidGlassPaintChange,
} from "../core/paint.ts";
import type {
  GradientChange,
  GradientPaint,
  GlassPaintChange,
  Paint,
  RectFill,
} from "../core/paint.ts";
import type {
  BoxNode,
  FrameNode,
  RectNode,
  Scene,
  SceneNode,
} from "../scene.ts";
import type {
  ImagePlacementChange,
  PaintPickerChange,
} from "../ui/color-picker.ts";
import { DEFAULT_DROP_SHADOW, isBoxNode } from "../scene.ts";
import { MAX_PROPERTY_VALUE } from "./properties.ts";

export const APPEARANCE_TARGETS = ["fill", "stroke", "shadow"] as const;
export type AppearanceTarget = (typeof APPEARANCE_TARGETS)[number];
type PaintTarget = Exclude<AppearanceTarget, "shadow">;
export type ShadowDimension = "offsetX" | "offsetY" | "blur";
export type AppearanceChange =
  | { kind: "enabled"; target: AppearanceTarget; enabled: boolean }
  | { kind: "color"; target: AppearanceTarget; stop: number; color: Color }
  | { kind: "paintMode"; target: PaintTarget; mode: Paint["type"] }
  | (GradientChange & { target: PaintTarget })
  | (GlassPaintChange & { target: PaintTarget })
  | { kind: "imageSource"; target: "fill"; assetId: string }
  | (ImagePlacementChange & { target: "fill" })
  | { kind: "opacity"; target: AppearanceTarget; opacity: number }
  | { kind: "strokeWidth"; width: number }
  | { kind: "shadowDimension"; property: ShadowDimension; value: number };

function defaultColor(target: AppearanceTarget): Color {
  if (target === "shadow") return { ...DEFAULT_DROP_SHADOW.color };
  return target === "fill"
    ? { r: 22 / 255, g: 135 / 255, b: 1, a: 1 }
    : { r: 1, g: 1, b: 1, a: 1 };
}

/** Return the retained paint, including while the target is disabled. */
export function getPaint(
  node: SceneNode,
  target: AppearanceTarget,
): RectFill | undefined {
  if (node.type === "component") return;
  if (!isBoxNode(node)) return target === "fill" ? node.fill : undefined;
  if (target === "shadow")
    return node.dropShadow && { type: "solid", color: node.dropShadow.color };
  return target === "fill" ? node.fill : node.stroke?.paint;
}

export function isPaintEnabled(
  node: SceneNode,
  target: AppearanceTarget,
): boolean {
  if (node.type === "component") return false;
  if (!isBoxNode(node)) return target === "fill" && node.fillEnabled !== false;
  if (target === "shadow")
    return !!node.dropShadow && node.dropShadow.enabled !== false;
  return (
    getPaint(node, target) !== undefined &&
    (target === "fill" ? node.fillEnabled : node.strokeEnabled) !== false
  );
}

export function getPaintColor(
  node: SceneNode,
  target: AppearanceTarget,
  stop = 0,
): Color {
  const paint = getPaint(node, target);
  if (!paint || paint.type === "image") return defaultColor(target);
  return isGradient(paint)
    ? (gradientStops(paint)[stop]?.color ?? defaultColor(target))
    : paint.color;
}

function gradientOpacity(paint: GradientPaint): number {
  return gradientStops(paint).reduce(
    (max, stop) => Math.max(max, stop.color.a),
    0,
  );
}

/** The brightest alpha stop is the paint's opacity; stop ratios are retained. */
export function getPaintOpacity(
  node: SceneNode,
  target: AppearanceTarget,
): number {
  const paint = getPaint(node, target);
  if (!paint) return defaultColor(target).a * 100;
  if (paint.type === "image") return (paint.opacity ?? 1) * 100;
  return (!isGradient(paint) ? paint.color.a : gradientOpacity(paint)) * 100;
}

function validColor(color: Color): boolean {
  return (
    !!color &&
    [color.r, color.g, color.b, color.a].every(
      (value) => Number.isFinite(value) && value >= 0 && value <= 1,
    )
  );
}

function validPaintChange(change: PaintPickerChange): boolean {
  if (change?.kind === "gradientInterpolation")
    return change.interpolation === "oklab" || change.interpolation === "srgb";
  if (change?.kind === "gradientAxis")
    return [
      change.start,
      change.end,
      ...(change.secondary === undefined ? [] : [change.secondary]),
    ].every(
      (point) => point && Number.isFinite(point.x) && Number.isFinite(point.y),
    );
  if (change?.kind === "gradientStops")
    return (
      Array.isArray(change.stops) &&
      change.stops.length >= 2 &&
      change.stops.every(
        (stop, i) =>
          Number.isFinite(stop?.offset) &&
          stop.offset >= 0 &&
          stop.offset <= 1 &&
          (i === 0 || stop.offset >= change.stops[i - 1].offset) &&
          validColor(stop.color),
      )
    );
  if (change?.kind === "paintMode")
    return (
      isGradientType(change.mode) ||
      change.mode === "solid" ||
      change.mode === "liquid-glass"
    );
  return (
    change?.kind === "color" &&
    Number.isSafeInteger(change.stop) &&
    change.stop >= 0 &&
    validColor(change.color)
  );
}

/** Shared validation keeps rejected previews from replacing a valid draft. */
export function isValidAppearanceChange(change: AppearanceChange): boolean {
  if (!change) return false;
  if (change.kind === "strokeWidth")
    return (
      Number.isFinite(change.width) &&
      change.width >= 0 &&
      change.width <= MAX_PROPERTY_VALUE
    );
  if (change.kind === "shadowDimension") {
    return (
      ["offsetX", "offsetY", "blur"].includes(change.property) &&
      Number.isFinite(change.value) &&
      change.value >= (change.property === "blur" ? 0 : -MAX_PROPERTY_VALUE) &&
      change.value <= MAX_PROPERTY_VALUE
    );
  }
  if (!APPEARANCE_TARGETS.includes(change.target)) return false;
  switch (change.kind) {
    case "enabled":
      return typeof change.enabled === "boolean";
    case "color":
      return (
        validPaintChange(change) &&
        (change.target !== "shadow" || change.stop === 0)
      );
    case "gradientInterpolation":
    case "gradientStops":
    case "gradientAxis":
    case "paintMode":
      return (
        validPaintChange(change) && ["fill", "stroke"].includes(change.target)
      );
    case "glassSetting":
      return (
        ["fill", "stroke"].includes(change.target) &&
        isValidGlassPaintChange(change)
      );
    case "imageSource":
      return (
        change.target === "fill" &&
        typeof change.assetId === "string" &&
        change.assetId.trim().length > 0
      );
    case "imageFit":
      return (
        change.target === "fill" &&
        (change.fit === "cover" || change.fit === "contain")
      );
    case "imagePosition":
      return (
        change.target === "fill" &&
        !!change.position &&
        [change.position.x, change.position.y].every(
          (v) => Number.isFinite(v) && v >= 0 && v <= 1,
        )
      );
    case "opacity":
      return (
        Number.isFinite(change.opacity) &&
        change.opacity >= 0 &&
        change.opacity <= 100
      );
    default:
      return false;
  }
}

function sameColor(a: Color, b: Color): boolean {
  return a.r === b.r && a.g === b.g && a.b === b.b && a.a === b.a;
}

function replacePaint(
  node: BoxNode,
  target: PaintTarget,
  paint: Paint,
): BoxNode {
  return target === "fill"
    ? { ...node, fill: paint }
    : { ...node, stroke: { ...node.stroke!, paint } };
}

/** A linear segment spans the diameter. Centered modes share the same
 * coordinate system, so changing the shape never discards edited stops. */
function switchGradient(
  paint: GradientPaint,
  type: GradientPaint["type"],
  size: Pick<Rect, "width" | "height">,
  alternate?: RectFill,
): GradientPaint {
  const { start, end } = paint;
  const stops = gradientStops(paint);
  const ramp = paint.interpolation
    ? { stops, interpolation: paint.interpolation }
    : { stops };
  if (type === "linear-gradient") {
    return {
      type,
      start: { x: 2 * start.x - end.x, y: 2 * start.y - end.y },
      end,
      ...ramp,
    };
  }
  if (paint.type !== "linear-gradient") return { ...paint, type };
  const center = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
  if (
    isGradient(alternate) &&
    alternate.type !== "linear-gradient" &&
    alternate.start.x === center.x &&
    alternate.start.y === center.y &&
    alternate.end.x === end.x &&
    alternate.end.y === end.y
  )
    return {
      type,
      start: center,
      end,
      ...(alternate.secondary ? { secondary: alternate.secondary } : {}),
      ...ramp,
    };
  const gradient = { type, start: center, end, ...ramp };
  if (type === "angular-gradient") return gradient;
  const aspect = size.width > 0 ? size.height / size.width : 1;
  return {
    ...gradient,
    secondary: {
      x: center.x - (end.y - center.y) * aspect,
      y: center.y + (end.x - center.x) * aspect,
    },
  };
}

function editPaint(
  paint: Paint,
  change: PaintPickerChange,
  alternate: RectFill | undefined,
  size: Pick<Rect, "width" | "height">,
): Paint {
  if (change.kind === "gradientInterpolation") {
    if (
      !isGradient(paint) ||
      (paint.interpolation ?? "srgb") === change.interpolation
    )
      return paint;
    const next = { ...paint };
    if (change.interpolation === "srgb") delete next.interpolation;
    else next.interpolation = change.interpolation;
    return next;
  }
  if (change.kind === "gradientAxis" || change.kind === "gradientStops") {
    if (!isGradient(paint)) return paint;
    if (change.kind === "gradientAxis") {
      const { start, end, secondary } = change;
      if (paint.type !== "linear-gradient" && secondary)
        return { ...paint, start, end, secondary };
      if (
        start.x === paint.start.x &&
        start.y === paint.start.y &&
        end.x === paint.end.x &&
        end.y === paint.end.y
      )
        return paint;
      return { ...paint, start, end };
    }
    if (paint.type !== "linear-gradient")
      return { ...paint, stops: change.stops };
    return {
      type: paint.type,
      start: paint.start,
      end: paint.end,
      stops: change.stops,
      ...(paint.interpolation ? { interpolation: paint.interpolation } : {}),
    };
  }
  if (change.kind === "glassSetting") {
    return paint.type === "liquid-glass"
      ? editGlassPaint(paint, change, Math.min(size.width, size.height))
      : paint;
  }
  if (change.kind === "paintMode") {
    if (paint.type === change.mode) return paint;
    if (isGradient(paint) && isGradientType(change.mode))
      return switchGradient(paint, change.mode, size, alternate);
    if (alternate?.type === change.mode) return alternate;
    const color = isGradient(paint)
      ? gradientStops(paint)[0].color
      : paint.color;
    if (!isGradientType(change.mode))
      return { type: change.mode, color: { ...color } };
    if (change.mode === "angular-gradient") {
      const start = { x: size.width / 2, y: size.height / 2 };
      return {
        type: change.mode,
        start,
        end: {
          x: start.x + Math.min(size.width, size.height) * 0.4,
          y: start.y,
        },
        stops: [
          { offset: 0, color: { ...color } },
          { offset: 1, color: { ...color, a: 0 } },
        ],
      };
    }
    const line: GradientPaint = {
      type: "linear-gradient",
      start: { x: 0, y: size.height / 2 },
      end: { x: size.width, y: size.height / 2 },
      colors: [{ ...color }, { ...color, a: 0 }],
    };
    return change.mode === "linear-gradient"
      ? line
      : switchGradient(line, change.mode, size);
  }
  if (!isGradient(paint)) {
    if (change.stop !== 0 || sameColor(paint.color, change.color)) return paint;
    return { ...paint, color: { ...change.color } };
  }
  const previous = gradientStops(paint)[change.stop];
  if (!previous || sameColor(previous.color, change.color)) return paint;
  if (paint.stops)
    return {
      ...paint,
      stops: paint.stops.map((s, i) =>
        i === change.stop ? { ...s, color: { ...change.color } } : s,
      ),
    };

  const colors: [Color, Color] = [...paint.colors];
  colors[change.stop] = { ...change.color };
  return { ...paint, colors };
}

export function setBackgroundPaint(
  scene: Scene,
  change: PaintPickerChange,
  viewport: Pick<Rect, "width" | "height">,
): Scene {
  if (!validPaintChange(change)) return scene;
  const background = editPaint(
    scene.background,
    change,
    scene.backgroundAlternate,
    viewport,
  );
  if (background === scene.background) return scene;
  return change.kind === "paintMode"
    ? { ...scene, background, backgroundAlternate: scene.background }
    : { ...scene, background };
}

/** Immutable appearance changes preserve geometry and inactive paint settings. */
export function setAppearance(
  node: RectNode,
  change: AppearanceChange,
): RectNode;
export function setAppearance(
  node: FrameNode,
  change: AppearanceChange,
): FrameNode;
export function setAppearance(
  node: SceneNode,
  change: AppearanceChange,
): SceneNode;
export function setAppearance(
  node: SceneNode,
  change: AppearanceChange,
): SceneNode {
  if (node.type === "component" || !isValidAppearanceChange(change))
    return node;
  if (!isBoxNode(node)) {
    if (!("target" in change) || change.target !== "fill") return node;
    if (change.kind === "enabled")
      return { ...node, fillEnabled: change.enabled };
    if (node.fillEnabled === false) return node;
    const previous = node.fill.color;
    const color =
      change.kind === "opacity"
        ? { ...previous, a: change.opacity / 100 }
        : change.kind === "color" && change.stop === 0
          ? change.color
          : previous;
    return sameColor(previous, color)
      ? node
      : { ...node, fill: { type: "solid", color: { ...color } } };
  }
  if (change.kind === "enabled") {
    if (isPaintEnabled(node, change.target) === change.enabled) return node;
    if (change.target === "shadow")
      return {
        ...node,
        dropShadow: {
          ...(node.dropShadow ?? structuredClone(DEFAULT_DROP_SHADOW)),
          enabled: change.enabled,
        },
      };
    if (change.target === "fill")
      return {
        ...node,
        fillEnabled: change.enabled,
        fill: node.fill ?? { type: "solid", color: defaultColor("fill") },
      };
    return {
      ...node,
      strokeEnabled: change.enabled,
      stroke: node.stroke ?? {
        width: 2,
        paint: { type: "solid", color: defaultColor("stroke") },
      },
    };
  }
  if (change.kind === "strokeWidth") {
    if (!isPaintEnabled(node, "stroke") || node.stroke!.width === change.width)
      return node;
    return { ...node, stroke: { ...node.stroke!, width: change.width } };
  }
  if (change.kind === "shadowDimension") {
    const shadow = node.dropShadow;
    if (
      !shadow ||
      shadow.enabled === false ||
      shadow[change.property] === change.value
    )
      return node;
    return {
      ...node,
      dropShadow: { ...shadow, [change.property]: change.value },
    };
  }
  if (!isPaintEnabled(node, change.target)) return node;
  if (change.target === "shadow") {
    const shadow = node.dropShadow!;
    const color =
      change.kind === "color"
        ? change.color
        : { ...shadow.color, a: change.opacity / 100 };
    return sameColor(shadow.color, color)
      ? node
      : { ...node, dropShadow: { ...shadow, color: { ...color } } };
  }
  const paint = getPaint(node, change.target)!;
  if (change.kind === "imageSource") {
    if (paint.type === "image") {
      return paint.assetId === change.assetId
        ? node
        : { ...node, fill: { ...paint, assetId: change.assetId } };
    }
    return {
      ...node,
      fill: {
        type: "image",
        assetId: change.assetId,
        opacity: getPaintOpacity(node, "fill") / 100,
      },
      fillAlternate: paint,
    };
  }
  if (change.kind === "imageFit") {
    if (paint.type !== "image" || change.fit === (paint.fit ?? "cover"))
      return node;
    const fill = { ...paint };
    if (change.fit === "cover") delete fill.fit;
    else fill.fit = change.fit;
    return { ...node, fill };
  }
  if (change.kind === "imagePosition") {
    if (paint.type !== "image") return node;
    const { x, y } = change.position;
    const current = paint.position ?? IMAGE_CENTER;
    if (x === current.x && y === current.y) return node;
    const fill = { ...paint };
    if (x === IMAGE_CENTER.x && y === IMAGE_CENTER.y) delete fill.position;
    else fill.position = { x, y };
    return { ...node, fill };
  }
  if (paint.type === "image") {
    if (change.kind === "opacity") {
      const opacity = change.opacity / 100;
      return opacity === (paint.opacity ?? 1)
        ? node
        : { ...node, fill: { ...paint, opacity } };
    }
    if (change.kind !== "paintMode") return node;
    const color = { ...defaultColor("fill"), a: paint.opacity ?? 1 };
    const fill =
      node.fillAlternate?.type === change.mode
        ? node.fillAlternate
        : editPaint({ type: "solid", color }, change, undefined, node);
    return { ...node, fill, fillAlternate: paint };
  }
  if (
    change.kind === "gradientInterpolation" ||
    change.kind === "gradientAxis" ||
    change.kind === "gradientStops" ||
    change.kind === "paintMode" ||
    change.kind === "color" ||
    change.kind === "glassSetting"
  ) {
    const alternate =
      change.target === "fill" ? node.fillAlternate : node.strokeAlternate;
    const replacement = editPaint(paint, change, alternate, node);
    if (replacement === paint) return node;
    const changed = replacePaint(node, change.target, replacement);
    if (change.kind !== "paintMode") return changed;
    return change.target === "fill"
      ? { ...changed, fillAlternate: paint }
      : { ...changed, strokeAlternate: paint };
  }
  const alpha = change.opacity / 100;
  if (!isGradient(paint)) {
    if (paint.color.a === alpha) return node;
    return replacePaint(node, change.target, {
      ...paint,
      color: { ...paint.color, a: alpha },
    });
  }
  const maximum = gradientOpacity(paint);
  if (maximum === alpha) return node;
  const opacity = (color: Color): Color => ({
    ...color,
    a: maximum === 0 ? alpha : (color.a / maximum) * alpha,
  });
  if (paint.stops)
    return replacePaint(node, change.target, {
      ...paint,
      stops: paint.stops.map((stop) => ({
        ...stop,
        color: opacity(stop.color),
      })),
    });
  return replacePaint(node, change.target, {
    ...paint,
    colors: [opacity(paint.colors[0]), opacity(paint.colors[1])],
  });
}
