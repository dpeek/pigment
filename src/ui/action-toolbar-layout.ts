import type { Point, Rect } from "../core/geometry.ts";
import {
  box,
  column,
  findLayout,
  layout,
  measureLayout,
  row,
} from "../core/layout.ts";
import { resolveIconButtonSize } from "./button-size.ts";
import { uiMetrics } from "./metrics.ts";

type RoundedRect = Rect & { cornerRadius: number };
export type ToolbarOrientation = "horizontal" | "vertical";
export type ToolbarPanelOrientations = readonly [
  ToolbarOrientation,
  ToolbarOrientation,
];
export type ActionToolbarButton<Action extends string> = RoundedRect & {
  action: Action;
  orientation: ToolbarOrientation;
  /** Contiguous interaction cells; the rounded visual bounds stay separate. */
  hitBounds: Rect;
};
export type ActionToolbarLayout<Action extends string> = {
  panel: RoundedRect;
  /** Present when every panel has the same orientation. */
  orientation?: ToolbarOrientation;
  /** Left and right group orientations, including groups with no visible actions. */
  panelOrientations?: ToolbarPanelOrientations;
  /** Separate surfaces share one interaction controller without blocking the gap. */
  panels?: readonly RoundedRect[];
  buttons: ActionToolbarButton<Action>[];
  iconSize: number;
};
export type SplitActionToolbarLayout<Action extends string> =
  ActionToolbarLayout<Action> & {
    panels: readonly [RoundedRect, RoundedRect];
    panelOrientations: ToolbarPanelOrientations;
  };
export type ActionToolbarGroup<Action extends string> = {
  actions: readonly Action[];
  gapBefore: number;
};
export type ToolbarCorner =
  "top-left" | "top-right" | "bottom-left" | "bottom-right";
export type ActionToolbarFrameOptions<Action extends string> = {
  edge?: "top" | "bottom";
  orientation?: ToolbarOrientation | ToolbarPanelOrientations;
  widths?: Partial<Record<Action, number>>;
  maxScale?: number;
};

function toolbarContent<Action extends string>(
  groups: readonly ActionToolbarGroup<Action>[],
  buttonSize: number,
  scale: number,
  padding: number,
  widths: Partial<Record<Action, number>>,
  orientation: ToolbarOrientation = "horizontal",
) {
  const stack = orientation === "vertical" ? column : row;
  const gapEdge = orientation === "vertical" ? "top" : "left";
  return stack(
    groups.map((group) =>
      stack(
        group.actions.map((action) =>
          box(action, {
            width: (widths[action] ?? buttonSize) * scale,
            height: buttonSize * scale,
          }),
        ),
        {
          align: "center",
          gap: uiMetrics.toolbarGap * scale,
          padding: { [gapEdge]: group.gapBefore * scale },
        },
      ),
    ),
    { align: "center", padding },
  );
}

/** Shared floating toolbar geometry, including group spacing and nested corner radii. */
export function layoutActionToolbar<Action extends string>(
  width: number,
  height: number,
  groups: readonly ActionToolbarGroup<Action>[],
  widths: Partial<Record<Action, number>> = {},
): ActionToolbarLayout<Action> {
  return layoutActionToolbarInBounds(
    {
      x: 0,
      y: 0,
      width: Number.isFinite(width) ? Math.max(0, width) : 0,
      height: Number.isFinite(height) ? Math.max(0, height) : 0,
    },
    groups,
    widths,
  );
}

function usableFrame(frame: Rect): Rect {
  return {
    x: Number.isFinite(frame.x) ? frame.x : 0,
    y: Number.isFinite(frame.y) ? frame.y : 0,
    width: Number.isFinite(frame.width) ? Math.max(0, frame.width) : 0,
    height: Number.isFinite(frame.height) ? Math.max(0, frame.height) : 0,
  };
}

function scaleLimit(maxScale: number): number {
  return Number.isFinite(maxScale) ? Math.max(0, Math.min(1, maxScale)) : 1;
}

function cornerPanel(
  frame: Rect,
  width: number,
  height: number,
  corner: ToolbarCorner,
): RoundedRect {
  return {
    x: frame.x + (corner.endsWith("right") ? frame.width - width : 0),
    y: frame.y + (corner.startsWith("bottom") ? frame.height - height : 0),
    width,
    height,
    cornerRadius: Math.min(uiMetrics.toolbarRadius, width / 2, height / 2),
  };
}

/** Place a toolbar directly on an already-inset frame, without adding another margin. */
export function layoutActionToolbarAtCorner<Action extends string>(
  bounds: Rect,
  groups: readonly ActionToolbarGroup<Action>[],
  corner: ToolbarCorner,
  widths: Partial<Record<Action, number>> = {},
  maxScale = 1,
  orientation: ToolbarOrientation = "horizontal",
): ActionToolbarLayout<Action> {
  const frame = usableFrame(bounds);
  const visible = groups.filter((group) => group.actions.length > 0);
  if (!visible.length)
    return {
      panel: cornerPanel(frame, 0, 0, corner),
      orientation,
      panels: [],
      buttons: [],
      iconSize: 0,
    };
  const { buttonSize, iconSize } = resolveIconButtonSize();
  const natural = measureLayout(
    toolbarContent(
      visible,
      buttonSize,
      1,
      uiMetrics.toolbarPadding,
      widths,
      orientation,
    ),
  );
  const scale =
    natural.width > 0
      ? Math.min(
          scaleLimit(maxScale),
          frame.width / natural.width,
          frame.height / natural.height,
        )
      : 0;
  const panel = cornerPanel(
    frame,
    natural.width * scale,
    natural.height * scale,
    corner,
  );
  return resolveToolbarLayout(
    visible,
    widths,
    buttonSize,
    iconSize,
    scale,
    uiMetrics.toolbarPadding * scale,
    panel,
    orientation,
  );
}

/** Opposite corners share one scale and leave the space between their hit regions open. */
export function layoutSplitActionToolbarInFrame<Action extends string>(
  bounds: Rect,
  left: readonly ActionToolbarGroup<Action>[],
  right: readonly ActionToolbarGroup<Action>[],
  options: ActionToolbarFrameOptions<Action> = {},
): SplitActionToolbarLayout<Action> {
  const frame = usableFrame(bounds),
    edge = options.edge ?? "bottom",
    widths = options.widths ?? {};
  const requested = options.orientation ?? "horizontal";
  const panelOrientations: ToolbarPanelOrientations =
    typeof requested === "string" ? [requested, requested] : requested;
  const { buttonSize, iconSize } = resolveIconButtonSize();
  const groups = [
    left.filter((group) => group.actions.length > 0),
    right.filter((group) => group.actions.length > 0),
  ] as const;
  const sizes = groups.map((group, index) =>
    group.length
      ? measureLayout(
          toolbarContent(
            group,
            buttonSize,
            1,
            uiMetrics.toolbarPadding,
            widths,
            panelOrientations[index],
          ),
        )
      : { width: 0, height: 0 },
  );
  const naturalWidth =
    sizes[0]!.width +
    sizes[1]!.width +
    (groups[0].length && groups[1].length ? 16 : 0);
  const naturalHeight = Math.max(sizes[0]!.height, sizes[1]!.height);
  const scale =
    naturalWidth > 0 && naturalHeight > 0
      ? Math.min(
          scaleLimit(options.maxScale ?? 1),
          frame.width / naturalWidth,
          frame.height / naturalHeight,
        )
      : 0;
  const parts = groups.map((group, index) => {
    const size = sizes[index]!;
    const panel = cornerPanel(
      frame,
      size.width * scale,
      size.height * scale,
      `${edge}-${index === 0 ? "left" : "right"}`,
    );
    return resolveToolbarLayout(
      group,
      widths,
      buttonSize,
      iconSize,
      scale,
      uiMetrics.toolbarPadding * scale,
      panel,
      panelOrientations[index],
    );
  });
  const panels = [parts[0]!.panel, parts[1]!.panel] as const;
  const occupied = panels.filter(
    (panel) => panel.width > 0 && panel.height > 0,
  );
  let panel = occupied[0] ?? cornerPanel(frame, 0, 0, `${edge}-left`);
  if (occupied.length === 2) {
    const right = occupied[1]!;
    panel = {
      ...panel,
      y: Math.min(panel.y, right.y),
      width: right.x + right.width - panel.x,
      height: Math.max(panel.height, right.height),
    };
  }
  const orientation =
    panelOrientations[0] === panelOrientations[1]
      ? panelOrientations[0]
      : undefined;
  return {
    panel,
    panels,
    orientation,
    panelOrientations,
    buttons: parts.flatMap((part) => part.buttons),
    iconSize: iconSize * scale,
  };
}

export function layoutActionToolbarInBounds<Action extends string>(
  content: Rect,
  groups: readonly ActionToolbarGroup<Action>[],
  widths: Partial<Record<Action, number>> = {},
): ActionToolbarLayout<Action> {
  const compact = content.width <= 420;
  const margin = Math.min(content.width / 2, compact ? 8 : 16);
  const { buttonSize, iconSize } = resolveIconButtonSize();
  const natural = measureLayout(
    toolbarContent(groups, buttonSize, 1, 0, widths),
  );
  const heightScale = Math.min(
    1,
    content.height / (buttonSize + 2 * uiMetrics.toolbarPadding),
  );
  const panelWidth = Math.min(
    (natural.width + uiMetrics.toolbarPadding * 2) * heightScale,
    Math.max(0, content.width - margin * 2),
  );
  const padding = Math.min(
    uiMetrics.toolbarPadding * heightScale,
    panelWidth / 2,
  );
  const available = Math.max(0, panelWidth - padding * 2);
  const scale =
    natural.width > 0 ? Math.min(heightScale, available / natural.width) : 0;
  const tree = toolbarContent(groups, buttonSize, scale, padding, widths);
  const panelHeight = measureLayout(tree).height;
  const panel = {
    x: content.x + (content.width - panelWidth) / 2,
    y: content.y + Math.max(0, content.height - margin - panelHeight),
    width: panelWidth,
    height: panelHeight,
    cornerRadius: Math.min(
      uiMetrics.toolbarRadius,
      panelWidth / 2,
      (buttonSize * scale) / 2 + padding,
    ),
  };
  return resolveToolbarLayout(
    groups,
    widths,
    buttonSize,
    iconSize,
    scale,
    padding,
    panel,
  );
}

/** Two bottom-corner surfaces shrink together when their combined width is constrained. */
export function layoutSplitActionToolbarInBounds<Action extends string>(
  content: Rect,
  left: readonly ActionToolbarGroup<Action>[],
  right: readonly ActionToolbarGroup<Action>[],
): SplitActionToolbarLayout<Action> {
  const margin = Math.min(content.width / 2, content.width <= 420 ? 8 : 16);
  const { buttonSize, iconSize } = resolveIconButtonSize();
  const groups = [left, right] as const;
  const widths = groups.map(
    (group) =>
      measureLayout(
        toolbarContent(group, buttonSize, 1, uiMetrics.toolbarPadding, {}),
      ).width,
  );
  const naturalHeight = buttonSize + 2 * uiMetrics.toolbarPadding;
  const scale = Math.min(
    1,
    content.height / naturalHeight,
    Math.max(0, content.width - 2 * margin) / (widths[0]! + widths[1]! + 16),
  );
  const padding = uiMetrics.toolbarPadding * scale;
  const height = naturalHeight * scale;
  const y = content.y + Math.max(0, content.height - margin - height);
  const parts = groups.map((group, index) => {
    const width = widths[index]! * scale;
    const panel = {
      x:
        index === 0
          ? content.x + margin
          : content.x + content.width - margin - width,
      y,
      width,
      height,
      cornerRadius: Math.min(
        uiMetrics.toolbarRadius,
        width / 2,
        (buttonSize * scale) / 2 + padding,
      ),
    };
    return resolveToolbarLayout(
      group,
      {},
      buttonSize,
      iconSize,
      scale,
      padding,
      panel,
    );
  });
  const panels = [parts[0]!.panel, parts[1]!.panel] as const;
  return {
    panel: {
      ...panels[0],
      width: Math.max(0, panels[1].x + panels[1].width - panels[0].x),
    },
    panels,
    orientation: "horizontal",
    panelOrientations: ["horizontal", "horizontal"],
    buttons: parts.flatMap((part) => part.buttons),
    iconSize: iconSize * scale,
  };
}

function resolveToolbarLayout<Action extends string>(
  groups: readonly ActionToolbarGroup<Action>[],
  widths: Partial<Record<Action, number>>,
  buttonSize: number,
  iconSize: number,
  scale: number,
  padding: number,
  panel: RoundedRect,
  orientation: ToolbarOrientation = "horizontal",
): ActionToolbarLayout<Action> {
  const tree = toolbarContent(
    groups,
    buttonSize,
    scale,
    padding,
    widths,
    orientation,
  );
  const buttonRadius = Math.max(0, panel.cornerRadius - padding);
  const resolved = layout(tree, panel);
  const buttons = groups
    .flatMap((group) => group.actions)
    .map((action) => {
      const bounds = findLayout(resolved, action).bounds;
      return {
        action,
        orientation,
        ...bounds,
        cornerRadius: Math.min(
          buttonRadius,
          bounds.width / 2,
          bounds.height / 2,
        ),
      };
    });
  const vertical = orientation === "vertical";
  const axis = vertical ? "y" : "x",
    length = vertical ? "height" : "width";
  return {
    panel,
    orientation,
    buttons: buttons.map((button, index) => {
      const previous = buttons[index - 1],
        next = buttons[index + 1];
      const start = previous
        ? (previous[axis] + previous[length] + button[axis]) / 2
        : panel[axis];
      const end = next
        ? (button[axis] + button[length] + next[axis]) / 2
        : panel[axis] + panel[length];
      const hitBounds: Rect = {
        x: panel.x,
        y: panel.y,
        width: panel.width,
        height: panel.height,
      };
      hitBounds[axis] = start;
      hitBounds[length] = Math.max(0, end - start);
      return { ...button, hitBounds };
    }),
    iconSize: iconSize * scale,
  };
}

export function containsPoint(rect: Rect, point: Point): boolean {
  return (
    point.x >= rect.x &&
    point.x < rect.x + rect.width &&
    point.y >= rect.y &&
    point.y < rect.y + rect.height
  );
}

export function pickActionToolbarButton<
  Button extends ActionToolbarButton<string>,
>(current: { buttons: readonly Button[] }, point: Point): Button | undefined {
  return current.buttons.find(
    (button) =>
      button.width > 0 &&
      button.height > 0 &&
      containsPoint(button.hitBounds, point),
  );
}
