import type { Point, Rect } from "../core/geometry.ts";
import { penGraphic } from "../core/path-pen.ts";
import type { PenAnchor } from "../core/path-pen.ts";
import type { RectNode } from "../scene";
import type { UiOverlay } from "../ui";
import { iconPointToScreen } from "./icon-editor-layout.ts";
import { themeColor } from "../theme.ts";

const BLUE = themeColor("accent");
const HANDLE = themeColor("accent");
const WHITE = themeColor("text");
const BOARD = themeColor("field-background");
const finite = (point: Point) =>
  Number.isFinite(point.x) && Number.isFinite(point.y);

function tether(id: string, from: Point, to: Point): RectNode {
  const dx = to.x - from.x,
    dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  const a = length ? dx / length : 1,
    b = length ? dy / length : 0;
  return {
    type: "rect",
    id,
    x: 0,
    y: -0.5,
    width: length,
    height: 1,
    transform: { a, b, c: -b, d: a, tx: from.x, ty: from.y },
    fill: { type: "solid", color: HANDLE },
  };
}

/** Transient draft geometry and pen handles; the caller supplies the editor clip. */
export function renderIconPen(
  anchors: readonly PenAnchor[],
  hover: Point | undefined,
  closing: boolean,
  viewBox: Rect,
  artboard: Rect,
): UiOverlay {
  if (
    !anchors.length ||
    !(
      viewBox.width > 0 &&
      viewBox.height > 0 &&
      artboard.width > 0 &&
      artboard.height > 0
    ) ||
    !Object.values(viewBox).every(Number.isFinite) ||
    !Object.values(artboard).every(Number.isFinite)
  ) {
    return { rectangles: [], icons: [], labels: [] };
  }
  const preview =
    hover && finite(hover) && !closing
      ? [...anchors, { point: { ...hover } }]
      : anchors;
  const graphic = penGraphic(viewBox, preview, closing);
  const tethers: RectNode[] = [];
  const controls: RectNode[] = [];
  const points: RectNode[] = [];
  const screen = (point: Point) => iconPointToScreen(point, viewBox, artboard);
  anchors.forEach((anchor, index) => {
    if (!finite(anchor.point)) return;
    const position = screen(anchor.point);
    if (!finite(position)) return;
    if (anchor.outgoing && finite(anchor.outgoing)) {
      const incoming = {
        x: anchor.point.x + (anchor.point.x - anchor.outgoing.x),
        y: anchor.point.y + (anchor.point.y - anchor.outgoing.y),
      };
      for (const [part, point] of [
        ["outgoing", anchor.outgoing],
        ["incoming", incoming],
      ] as const) {
        if (!finite(point)) continue;
        const control = screen(point);
        if (!finite(control)) continue;
        const id = `icon-pen-${index}-${part}`;
        tethers.push(tether(`${id}-tether`, position, control));
        controls.push({
          type: "rect",
          id,
          x: control.x - 4,
          y: control.y - 4,
          width: 8,
          height: 8,
          cornerRadius: 4,
          fill: { type: "solid", color: BOARD },
          stroke: { width: 1.5, paint: { type: "solid", color: HANDLE } },
        });
      }
    }
    if (index === 0 && closing)
      points.push({
        type: "rect",
        id: "icon-pen-close-target",
        x: position.x - 6,
        y: position.y - 6,
        width: 12,
        height: 12,
        cornerRadius: 6,
        stroke: { width: 1.5, paint: { type: "solid", color: BLUE } },
      });
    points.push({
      type: "rect",
      id: `icon-pen-anchor-${index}`,
      x: position.x - 3.5,
      y: position.y - 3.5,
      width: 7,
      height: 7,
      cornerRadius: 1,
      fill: { type: "solid", color: BLUE },
      stroke: { width: 1.5, paint: { type: "solid", color: WHITE } },
    });
  });
  return {
    rectangles: [],
    labels: [],
    icons: [{ source: { kind: "path", graphic }, ...artboard, color: BLUE }],
    layers: [
      {
        rectangles: [...tethers, ...controls, ...points],
        icons: [],
        labels: [],
      },
    ],
  };
}
