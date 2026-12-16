import { IDENTITY, type Affine2D, type Rect } from "./core/geometry";
import type { Color } from "./core/color";
import type { Paint, RectFill, SolidPaint } from "./core/paint";
import type { Stroke } from "./core/stroke";
import type { IconId } from "./icons/index.ts";
import type { FontFamilyId } from "./font.ts";
import type {
  SELECT_COMPONENT_VERSION,
  SelectComponentProps,
} from "./select-component.ts";
import type {
  CHECKBOX_COMPONENT_VERSION,
  CheckboxComponentProps,
} from "./checkbox-component.ts";
import type {
  TEXT_INPUT_COMPONENT_VERSION,
  TextInputComponentProps,
} from "./text-input-component.ts";
import type {
  BUTTON_COMPONENT_VERSION,
  ButtonComponentProps,
} from "./button-component.ts";
import type {
  FIELD_COMPONENT_VERSION,
  FieldComponentProps,
} from "./field-component.ts";

/** Offsets and blur are measured in the casting shape's local pixels. */
export type DropShadow = {
  offsetX: number;
  offsetY: number;
  blur: number;
  color: Color;
  enabled?: boolean;
};

export const DEFAULT_DROP_SHADOW = {
  offsetX: 0,
  offsetY: 4,
  blur: 12,
  color: { r: 0, g: 0, b: 0, a: 0.32 },
} as const satisfies DropShadow;

/** Geometry is in local CSS pixels; the optional transform maps it into its parent. */
type NodeBounds = Rect & {
  id: string;
  /** Optional display name; IDs remain stable independently of layer labels. */
  name?: string;
  /** Omitted means identity. Transforms act about the local origin. */
  transform?: Affine2D;
};

export type LinearTransform = Pick<Affine2D, "a" | "b" | "c" | "d">;
export type NodePlacement = {
  x: number;
  y: number;
  transform?: LinearTransform;
};
type Localized<T> = T extends NodePlacement
  ? Omit<T, keyof NodePlacement> & { x: 0; y: 0; transform?: Affine2D }
  : never;

/** Turn parent-relative placement into a transform around zero-based local geometry. */
export function localizeGeometry<T extends NodePlacement>({
  x,
  y,
  transform,
  ...fields
}: T): Localized<T> {
  const { a, b, c, d } = transform ?? IDENTITY;
  return {
    ...fields,
    x: 0 as const,
    y: 0 as const,
    ...(x !== 0 || y !== 0 || a !== 1 || b !== 0 || c !== 0 || d !== 1
      ? { transform: { a, b, c, d, tx: x, ty: y } }
      : {}),
  } as Localized<T>;
}

type BoxBounds = NodeBounds & {
  /** In a parent stack, use a share of the remaining space along its main axis. */
  layoutFill?: boolean;
};

type BoxAppearance = {
  /** Local CSS pixels; defaults to 0 and clamps to half the shorter side. */
  cornerRadius?: number;
  /** Omit for an outline without a fill. */
  fill?: RectFill;
  /** Last inactive paint; switching back restores its settings. */
  fillAlternate?: RectFill;
  /** False hides the fill while retaining its paint for later re-enabling. */
  fillEnabled?: boolean;
  /** Inset border, painted over the fill and any frame children. */
  stroke?: Stroke;
  /** Inactive stroke paint mode; independent of fill and the stroke width. */
  strokeAlternate?: Paint;
  /** False hides the stroke while retaining its width and paint. */
  strokeEnabled?: boolean;
  /** A disabled shadow retains its settings. An omitted shadow casts nothing. */
  dropShadow?: DropShadow;
};

export type RectNode = BoxBounds & BoxAppearance & { type: "rect" };

export const TEXT_SIZING_MODES = [
  "auto-width",
  "auto-height",
  "fixed",
] as const;
export type TextSizing = (typeof TEXT_SIZING_MODES)[number];

/** Width controls wrapping in auto-height and fixed boxes. Height never clips glyphs. */
export type TextNode = NodeBounds & {
  type: "text";
  text: string;
  /** Omitted family and weight resolve to Katagami Sans Regular. */
  fontFamily?: FontFamilyId;
  fontWeight?: number;
  fontSize: number;
  /** Baseline spacing in local CSS pixels. Omit for automatic spacing at 120% of the font size. */
  lineHeight?: number;
  /** Older point-text layers default to auto-width. */
  sizing?: TextSizing;
  fill: SolidPaint;
  fillEnabled?: boolean;
};

/** A square view of shared catalogue artwork, tinted independently per instance. */
export type IconNode = NodeBounds & {
  type: "icon";
  iconId: IconId;
  fill: SolidPaint;
  fillEnabled?: boolean;
};

export const STACK_DIRECTIONS = ["row", "column"] as const;
export const FRAME_LAYOUT_MODES = ["free", ...STACK_DIRECTIONS] as const;
export type FrameLayoutMode = (typeof FRAME_LAYOUT_MODES)[number];
export const STACK_ALIGNMENTS = ["start", "center", "end", "stretch"] as const;
export const STACK_MAIN_SIZES = ["fixed", "hug"] as const;
export type StackMainSize = (typeof STACK_MAIN_SIZES)[number];
export type FrameLayout = {
  direction: (typeof STACK_DIRECTIONS)[number];
  /** Omitted means a fixed size on the stack axis. */
  mainSize?: StackMainSize;
  align?: (typeof STACK_ALIGNMENTS)[number];
  gap?: number;
  paddingX?: number;
  paddingY?: number;
};

/** The frame's bounds and its children share the top-left origin. */
export type FrameNode = BoxBounds &
  BoxAppearance & {
    type: "frame";
    x: 0;
    y: 0;
    /** Arranges children in scene order. Omit for free positioning. */
    layout?: FrameLayout;
    /** Clip descendants to the frame outline. Defaults to false. */
    clipContent?: boolean;
    /** Painter's order within this frame. */
    children: SceneNode[];
  };

export type BoxNode = RectNode | FrameNode;
export type SelectComponentNode = NodeBounds & {
  type: "component";
  component: "select";
  version: typeof SELECT_COMPONENT_VERSION;
  props: SelectComponentProps;
};
export type CheckboxComponentNode = NodeBounds & {
  type: "component";
  component: "checkbox";
  version: typeof CHECKBOX_COMPONENT_VERSION;
  props: CheckboxComponentProps;
};
export type TextInputComponentNode = NodeBounds & {
  type: "component";
  component: "text-input";
  version: typeof TEXT_INPUT_COMPONENT_VERSION;
  props: TextInputComponentProps;
};
export type ButtonComponentNode = NodeBounds & {
  type: "component";
  component: "button";
  version: typeof BUTTON_COMPONENT_VERSION;
  props: ButtonComponentProps;
};
export type FieldComponentNode = NodeBounds & {
  type: "component";
  component: "field";
  version: typeof FIELD_COMPONENT_VERSION;
  props: FieldComponentProps;
};
export type ComponentNode =
  | SelectComponentNode
  | CheckboxComponentNode
  | TextInputComponentNode
  | ButtonComponentNode
  | FieldComponentNode;
export type SceneNode = BoxNode | TextNode | IconNode | ComponentNode;

export function isBoxNode(node: SceneNode | undefined): node is BoxNode {
  return node?.type === "rect" || node?.type === "frame";
}

export function frameHugDimension(
  node: SceneNode,
): "width" | "height" | undefined {
  if (node.type === "frame" && node.layout?.mainSize === "hug") {
    return node.layout.direction === "row" ? "width" : "height";
  }
}

export type Scene = {
  /** Shared artboard details, separate from the artwork and its exported pixels. */
  title?: string;
  description?: string;
  /** Drawn as a viewport-sized rectangle before the children. */
  background: Paint;
  /** Last inactive canvas paint, retained when switching paint modes. */
  backgroundAlternate?: Paint;
  /** Painter's order: later children draw over earlier children. */
  children: SceneNode[];
};
