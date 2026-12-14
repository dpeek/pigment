import { fontForRole } from "./typography.ts";
import type { Rect } from "../core/geometry.ts";
import type { Motion, ScalarTransition } from "../core/motion.ts";
import { appContentBounds } from "../app-layout.ts";
import type { UiOverlay } from "../ui.ts";
import { fitLabel, measureText } from "./text.ts";
import { measureFontBox } from "../text-metrics.ts";
import { surfaceRect, UI_MUTED_COLOR, UI_TEXT_COLOR } from "./panel.ts";

type Side = "top" | "bottom" | "left" | "right";
type Size = { width: number; height: number };

export type TooltipTarget = {
  id: string;
  anchor: Rect;
  label: string;
  shortcut?: string;
  hint?: string;
  side?: Side;
  hovered: boolean;
  focused: boolean;
};

const OPEN_DELAY = 400;
const CLOSE_DELAY = 150;
const MOVE_DURATION = 140;
const HINT_LINE_HEIGHT = 16;
const GAP = 8;
const EDGE_MARGIN = 8;
const TEXT_PADDING = 12;
const VERTICAL_PADDING = 8;
const SHORTCUT_GAP = 6;
const SIDES: Record<Side, Side[]> = {
  top: ["top", "bottom", "right", "left"],
  bottom: ["bottom", "top", "right", "left"],
  right: ["right", "left", "bottom", "top"],
  left: ["left", "right", "bottom", "top"],
};

function insetViewport(viewport: Rect): Rect {
  const insetX = Math.min(EDGE_MARGIN, viewport.width / 2),
    insetY = Math.min(EDGE_MARGIN, viewport.height / 2);
  return {
    x: viewport.x + insetX,
    y: viewport.y + insetY,
    width: viewport.width - insetX * 2,
    height: viewport.height - insetY * 2,
  };
}

/** Keep the surface inside the viewport, preferring a side that clears its anchor. */
export function placeTooltip(
  viewport: Rect,
  anchor: Rect,
  size: Size,
  preferred: Side = "top",
): Rect {
  const area = insetViewport(viewport);
  const left = area.x,
    top = area.y;
  const right = left + area.width,
    bottom = top + area.height;
  const width = Math.min(Math.ceil(size.width), right - left),
    height = Math.min(Math.ceil(size.height), bottom - top);
  const centerX = anchor.x + (anchor.width - width) / 2,
    centerY = anchor.y + (anchor.height - height) / 2;
  const clampX = (x: number) => Math.max(left, Math.min(x, right - width));
  const clampY = (y: number) => Math.max(top, Math.min(y, bottom - height));
  const origins = {
    top: { x: clampX(centerX), y: anchor.y - GAP - height },
    bottom: { x: clampX(centerX), y: anchor.y + anchor.height + GAP },
    right: { x: anchor.x + anchor.width + GAP, y: clampY(centerY) },
    left: { x: anchor.x - GAP - width, y: clampY(centerY) },
  };
  let best = origins[preferred],
    leastOverflow = Infinity;
  for (const side of SIDES[preferred]) {
    const point = origins[side];
    const overflow =
      Math.abs(point.x - clampX(point.x)) + Math.abs(point.y - clampY(point.y));
    if (overflow < leastOverflow) {
      best = point;
      leastOverflow = overflow;
    }
    if (overflow === 0) break;
  }
  return { x: clampX(best.x), y: clampY(best.y), width, height };
}

/** An open tooltip follows the next hovered control, including across short gaps. */
export function createTooltipController(
  events: Window,
  signal: AbortSignal,
  motion?: Motion,
) {
  let input: "pointer" | "keyboard" | undefined = "keyboard";
  let pressed = false;
  let pending: string | undefined,
    visible: string | undefined,
    dismissed: string | undefined;
  let showAt = 0,
    hideAt: number | undefined;
  let position: { x: ScalarTransition; y: ScalarTransition } | undefined;
  function reset(): void {
    pending = visible = dismissed = undefined;
    hideAt = undefined;
    position?.x.destroy();
    position?.y.destroy();
    position = undefined;
  }
  signal.addEventListener("abort", reset, { once: true });
  const capture = { capture: true, signal };
  for (const type of [
    "pointermove",
    "pointerdown",
    "pointerup",
    "pointercancel",
  ] as const) {
    events.addEventListener(
      type,
      (event) => {
        if (!event.isPrimary) return;
        input =
          event.pointerType === "touch" || type === "pointercancel"
            ? undefined
            : "pointer";
        pressed = input === "pointer" && event.buttons !== 0;
        if (pressed || !input) reset();
      },
      capture,
    );
  }
  events.addEventListener(
    "wheel",
    () => {
      input = "pointer";
    },
    { ...capture, passive: true },
  );
  events.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape") {
        const id = visible ?? pending ?? dismissed;
        reset();
        dismissed = id;
      } else input = "keyboard";
    },
    capture,
  );
  events.addEventListener(
    "focusin",
    (event) => {
      if (
        event.target instanceof Element &&
        event.target.matches(":focus-visible")
      )
        input = "keyboard";
    },
    capture,
  );
  events.addEventListener(
    "blur",
    () => {
      reset();
      pressed = false;
      input = undefined;
    },
    { signal },
  );

  function resolve(
    targets: readonly TooltipTarget[],
    now = performance.now(),
  ): TooltipTarget | undefined {
    if (pressed || !input) return;
    if (hideAt !== undefined && now >= hideAt) reset();
    // Targets arrive in paint order. The topmost eligible control owns the tooltip.
    let target: TooltipTarget | undefined;
    for (const item of targets)
      if (input === "keyboard" ? item.focused : item.hovered) target = item;
    if (dismissed && target?.id === dismissed) return;
    dismissed = undefined;
    if (!target) {
      pending = undefined;
      const current = targets.find((item) => item.id === visible);
      if (input === "pointer" && current) {
        hideAt ??= now + CLOSE_DELAY;
        return current;
      }
      reset();
      return;
    }
    hideAt = undefined;
    if (input === "pointer" && !visible) {
      if (pending !== target.id) {
        pending = target.id;
        showAt = now + OPEN_DELAY;
      }
      if (now < showAt) return;
    }
    pending = undefined;
    visible = target.id;
    return target;
  }

  function render(
    target: TooltipTarget,
    width: number,
    height: number,
    measure = measureText,
    measuredCapHeight?: number,
  ): UiOverlay {
    const drawing = renderTooltip(
      target,
      width,
      height,
      measure,
      measuredCapHeight,
    );
    if (!motion) return drawing;
    const panel = drawing.rectangles[0];
    if (!position)
      position = { x: motion.scalar(panel.x), y: motion.scalar(panel.y) };
    else {
      const viewport = insetViewport(appContentBounds(width, height));
      const x = Math.max(
        viewport.x,
        Math.min(position.x.value, viewport.x + viewport.width - panel.width),
      );
      const y = Math.max(
        viewport.y,
        Math.min(position.y.value, viewport.y + viewport.height - panel.height),
      );
      // A wider label or smaller viewport can invalidate the previous position.
      // Retarget from the clamped displayed origin so every moving frame still fits.
      if (x !== position.x.value) position.x.to(x, 0);
      if (y !== position.y.value) position.y.to(y, 0);
      position.x.to(panel.x, MOVE_DURATION);
      position.y.to(panel.y, MOVE_DURATION);
    }
    const dx = position.x.value - panel.x,
      dy = position.y.value - panel.y;
    if (dx === 0 && dy === 0) return drawing;
    return {
      ...drawing,
      rectangles: drawing.rectangles.map((rect) => ({
        ...rect,
        x: rect.x + dx,
        y: rect.y + dy,
      })),
      layers: drawing.layers?.map((layer) => ({
        ...layer,
        clip: layer.clip && {
          ...layer.clip,
          x: layer.clip.x + dx,
          y: layer.clip.y + dy,
        },
        labels: layer.labels.map((label) => ({
          ...label,
          x: label.x + dx,
          y: label.y + dy,
        })),
      })),
    };
  }
  return {
    resolve,
    render,
    reset,
    get nextDeadline(): number | undefined {
      return pending !== undefined ? showAt : hideAt;
    },
  };
}

/** One measured row for the label and shortcut, with an optional second line of help. */
export function renderTooltip(
  target: TooltipTarget,
  viewportWidth: number,
  viewportHeight: number,
  measure = measureText,
  measuredCapHeight?: number,
): UiOverlay {
  const font = fontForRole("body", 12);
  const capHeight = measuredCapHeight ?? measureFontBox(font).capHeight;
  const viewport = appContentBounds(viewportWidth, viewportHeight);
  const availableWidth = Math.max(
    0,
    viewport.width - 2 * (EDGE_MARGIN + TEXT_PADDING),
  );
  const labelWidth = measure(target.label, font);
  let shortcut = target.shortcut;
  const shortcutWidth = shortcut ? measure(shortcut, font) : 0;
  if (
    shortcut &&
    shortcutWidth + SHORTCUT_GAP + Math.min(labelWidth, measure("…", font)) >
      availableWidth
  )
    shortcut = undefined;
  const trailingWidth = shortcut ? SHORTCUT_GAP + shortcutWidth : 0;
  const hintWidth = target.hint ? measure(target.hint, font) : 0;
  const lineSpacing = target.hint ? HINT_LINE_HEIGHT : 0;
  const panel = placeTooltip(
    viewport,
    target.anchor,
    {
      width: Math.max(labelWidth + trailingWidth, hintWidth) + 2 * TEXT_PADDING,
      height: capHeight + lineSpacing + 2 * VERTICAL_PADDING,
    },
    target.side,
  );
  const innerWidth = Math.max(0, panel.width - 2 * TEXT_PADDING);
  const label = fitLabel(
    target.label,
    innerWidth - trailingWidth,
    font,
    measure,
  );
  const x = panel.x + TEXT_PADDING,
    y = panel.y + (panel.height - lineSpacing) / 2;
  const labels = [{ text: label, font, x, y, color: UI_TEXT_COLOR }];
  if (shortcut)
    labels.push({
      text: shortcut,
      font,
      x: x + measure(label, font) + SHORTCUT_GAP,
      y,
      color: UI_MUTED_COLOR,
    });
  if (target.hint)
    labels.push({
      text: fitLabel(target.hint, innerWidth, font, measure),
      font,
      x,
      y: y + lineSpacing,
      color: UI_MUTED_COLOR,
    });
  return {
    rectangles: [
      {
        ...surfaceRect("ui-tooltip", panel, 6, "tooltip"),
        fill: { type: "solid", color: { r: 0, g: 0, b: 0, a: 0.8 } },
      },
    ],
    labels: [],
    icons: [],
    layers: [{ rectangles: [], icons: [], clip: panel, labels }],
  };
}
