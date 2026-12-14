import type { Path, PathShape, VectorGraphic } from "../src/core/path";
import {
  close,
  cubic,
  line,
  move,
  circle,
  roundedRect,
} from "../src/icons/path-helpers";
import { iconCatalog } from "../src/icons";

export type SlugFixture = {
  name: string;
  graphic: VectorGraphic;
  note: string;
};
const viewBox = { x: 0, y: 0, width: 24, height: 24 };
const graphic = (...shapes: PathShape[]): VectorGraphic => ({
  viewBox,
  shapes,
});
const box = (x: number, y: number, size: number, reverse = false): Path =>
  reverse
    ? [
        move(x, y),
        line(x, y + size),
        line(x + size, y + size),
        line(x + size, y),
        close(),
      ]
    : [
        move(x, y),
        line(x + size, y),
        line(x + size, y + size),
        line(x, y + size),
        close(),
      ];

export const compoundGraphic = graphic(
  { path: box(2, 2, 14), fill: "nonzero" },
  {
    path: box(8, 8, 14),
    fill: "nonzero",
    stroke: { width: 1, cap: "round", join: "round" },
  },
);

export const clippedGraphic = graphic(
  {
    path: [move(-8, 12), line(32, 12)],
    stroke: { width: 8, cap: "round", join: "round" },
  },
  {
    path: [move(12, -8), line(12, 32)],
    stroke: { width: 8, cap: "round", join: "round" },
  },
);

export const slugFixtures: SlugFixture[] = [
  {
    name: "Even-odd hole",
    note: "Same-winding nested contours; the centre must remain empty.",
    graphic: graphic({
      path: [...box(2, 2, 20), ...box(7, 7, 10)],
      fill: "evenodd",
    }),
  },
  {
    name: "Nonzero hole",
    note: "Opposite-winding nested contours; the centre must remain empty.",
    graphic: graphic({
      path: [...box(2, 2, 20), ...box(7, 7, 10, true)],
      fill: "nonzero",
    }),
  },
  {
    name: "Cubic curves",
    note: "Inflection, tight curvature and an implicitly closed fill.",
    graphic: graphic({
      path: [
        move(2, 19),
        cubic(-3, -6, 26, 31, 21, 3),
        cubic(6, 1, 23, 24, 2, 19),
      ],
      fill: "nonzero",
    }),
  },
  {
    name: "Compound opacity",
    note: "Overlapping paths and fill/stroke receive the tint once.",
    graphic: compoundGraphic,
  },
  {
    name: "Caps",
    note: "Butt, round, then square; endpoints should differ.",
    graphic: graphic(
      ...(["butt", "round", "square"] as const).map((cap, i): PathShape => ({
        path: [move(5, 5 + i * 7), line(19, 5 + i * 7)],
        stroke: { width: 3, cap, join: "round" },
      })),
    ),
  },
  {
    name: "Joins",
    note: "Miter, bevel, then round; sharp turns exercise the outline builder.",
    graphic: graphic(
      ...(["miter", "bevel", "round"] as const).map((join, i): PathShape => ({
        path: [move(2 + i * 8, 20), line(5 + i * 8, 4), line(8 + i * 8, 20)],
        stroke: { width: 1.8, cap: "butt", join, miterLimit: 3 },
      })),
    ),
  },
  {
    name: "Thin diagonals",
    note: "Subpixel strokes and almost horizontal/vertical lines.",
    graphic: graphic(
      ...[0.12, 0.3, 0.7].map((width, i): PathShape => ({
        path: [move(2, 4 + i * 6), line(22, 5 + i * 6)],
        stroke: { width, cap: "round", join: "round" },
      })),
    ),
  },
  {
    name: "Tiny / degenerate",
    note: "Short real segments survive; zero-length and move-only paths are harmless.",
    graphic: graphic(
      {
        path: [
          move(3, 3),
          line(3.03, 3),
          line(21, 4),
          line(20, 20),
          line(3, 20),
          close(),
        ],
        fill: "nonzero",
      },
      { path: [move(12, 12)], fill: "nonzero" },
      {
        path: [move(4, 21), line(4, 21), line(20, 21)],
        stroke: { width: 0.4, cap: "round", join: "round" },
      },
    ),
  },
  {
    name: "Viewport clip",
    note: "Artwork extends outside its viewport; rotate to check local clipping.",
    graphic: clippedGraphic,
  },
  {
    name: "Circle + outline",
    note: "Cubic circle and a filled, stroked rounded rectangle.",
    graphic: graphic(
      {
        path: roundedRect(2, 2, 20, 20, 4),
        stroke: { width: 0.8, cap: "round", join: "round" },
      },
      { path: circle(12, 12, 6), fill: "nonzero" },
    ),
  },
  {
    name: "Catalogue: pen",
    note: "An actual editable catalogue icon.",
    graphic: iconCatalog.pen.graphic,
  },
  {
    name: "Catalogue: components",
    note: "An actual editable catalogue icon.",
    graphic: iconCatalog.components.graphic,
  },
];

/** Geometry changes without mutating the catalogue or the comparison fixtures. */
export function editedGraphic(amount: number): VectorGraphic {
  return graphic({
    path: [move(2, 20), cubic(2, 1 + amount, 22, 1 - amount, 22, 20), close()],
    fill: "nonzero",
    stroke: { width: 0.7, cap: "round", join: "round" },
  });
}

/** Fixed-size benchmark corpus: each member is unique and contains only stroked curves. */
export function strokeBenchmarkGraphic(index: number): VectorGraphic {
  const phase = index / 99;
  return graphic({
    path: [
      move(3, 17),
      cubic(1 + phase * 2, 1, 21 - phase * 3, 1 + phase * 4, 21, 16),
      cubic(20, 23 - phase * 2, 8 + phase * 3, 23, 7, 12),
    ],
    stroke: { width: 1.4 + phase * 0.3, cap: "round", join: "round" },
  });
}

const reflectedStroke: Path = [
  move(4, 20),
  cubic(-1, 2, 13, 0, 20, 15),
  line(13, 19),
  line(20, 6),
];
const reflect = (path: Path): Path =>
  path.map((command) =>
    command.type === "close"
      ? command
      : command.type === "cubic"
        ? {
            ...command,
            to: { x: 24 - command.to.x, y: command.to.y },
            control1: { x: 24 - command.control1.x, y: command.control1.y },
            control2: { x: 24 - command.control2.x, y: command.control2.y },
          }
        : { ...command, to: { x: 24 - command.to.x, y: command.to.y } },
  );

/** Additional regression corpus; kept out of the twelve-tile visual overview. */
export const slugStrokeFixtures: SlugFixture[] = [
  {
    name: "Stroke: self crossing",
    note: "One contour crosses itself; its overlap remains a filled stroke union.",
    graphic: graphic({
      path: [move(3, 3), line(21, 21), line(3, 21), line(21, 3)],
      stroke: { width: 3, cap: "round", join: "round" },
    }),
  },
  {
    name: "Stroke: retrace and reversal",
    note: "Oppositely directed retraced segments must not cancel.",
    graphic: graphic({
      path: [
        move(3, 6),
        line(21, 6),
        line(3, 6),
        line(3, 18),
        line(21, 18),
        line(3, 18),
      ],
      stroke: { width: 2.8, cap: "round", join: "round" },
    }),
  },
  {
    name: "Stroke: wide tight loop",
    note: "The stroke is wider than the loop diameter; the centre must be filled.",
    graphic: graphic({
      path: circle(12, 12, 3),
      stroke: { width: 9, cap: "round", join: "round" },
    }),
  },
  ...[false, true].map((reversed): SlugFixture => ({
    name: `Stroke: collapsed inner offset${reversed ? " reversed" : ""}`,
    note: "A radius-1 circle with width-4 stroke has no inner hole, in either winding direction.",
    graphic: graphic({
      path: reversed ? reflect(circle(12, 12, 1)) : circle(12, 12, 1),
      stroke: { width: 4, cap: "round", join: "round" },
    }),
  })),
  {
    name: "Stroke: wide cubic cusp",
    note: "A thick stroke around a tight cubic turn exercises inner-outline collapse.",
    graphic: graphic({
      path: [move(4, 19), cubic(22, -3, 2, -3, 20, 19)],
      stroke: { width: 5, cap: "round", join: "round" },
    }),
  },
  {
    name: "Stroke: reflected winding",
    note: "Reflection reverses the source contour winding.",
    graphic: graphic({
      path: reflect(reflectedStroke),
      stroke: { width: 3.3, cap: "round", join: "miter", miterLimit: 2 },
    }),
  },
  ...[-1, 1].map((side): SlugFixture => ({
    name: `Stroke: miter just ${side < 0 ? "below" : "above"} limit`,
    note: "A right-angle join changes from bevel to miter across sqrt(2).",
    graphic: graphic({
      path: [move(3, 18), line(12, 9), line(21, 18)],
      stroke: {
        width: 4,
        cap: "butt",
        join: "miter",
        miterLimit: Math.SQRT2 * (1 + side * 0.0001),
      },
    }),
  })),
];
