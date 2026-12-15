import type { Point, Rect } from "../core/geometry.ts";
import { GLASS_SETTINGS, isGradientType } from "../core/paint.ts";
import type { GlassSetting, ImageFit, RectFill } from "../core/paint.ts";
import {
  box,
  column,
  findLayout,
  layout,
  measureLayout,
  row,
} from "../core/layout.ts";
import { containsFieldPoint } from "./numeric-field-layout.ts";
import { appContentBounds } from "../app-layout.ts";
import { colorTokenIds } from "../theme.ts";
import type { ColorTokenId } from "../theme.ts";

const positionNames = [
  "top-left",
  "top",
  "top-right",
  "left",
  "center",
  "right",
  "bottom-left",
  "bottom",
  "bottom-right",
] as const;
export const imagePositions = positionNames.map((name, index) => ({
  part: `position-${name}` as const,
  label: name.replace("-", " "),
  position: { x: (index % 3) / 2, y: Math.floor(index / 3) / 2 },
}));
export type ImagePlacementPart =
  ImageFit | (typeof imagePositions)[number]["part"];
export const paintModes = [
  "solid",
  "glass",
  "image",
  "linear",
  "radial",
  "angular",
  "diamond",
] as const;
export type ColorPickerPart =
  | (typeof paintModes)[number]
  | "replace"
  | "srgb"
  | "oklab"
  | "gradient"
  | "position"
  | "add"
  | "remove"
  | "start"
  | "end"
  | "sv"
  | "hue"
  | "alpha"
  | "done"
  | "panel"
  | ImagePlacementPart
  | GlassSetting
  | `swatch:${ColorTokenId}`;
export type ColorPickerToolbarBounds = {
  top: number;
  bottomPanels: readonly Rect[];
};
export type ColorPickerLayoutOptions = {
  solidOnly?: boolean;
  allowImage?: boolean;
  imagePlacement?: boolean;
  imageError?: boolean;
  glassControls?: boolean;
  toolbars?: ColorPickerToolbarBounds;
};
export type ColorPickerLayout = {
  panel: Rect;
  header: Rect;
  solid?: Rect;
  linear?: Rect;
  radial?: Rect;
  angular?: Rect;
  diamond?: Rect;
  glass?: Rect;
  image?: Rect;
  error?: Rect;
  glassControls?: { part: GlassSetting; bounds: Rect }[];
  placement?: {
    sizingLabel: Rect;
    alignmentLabel: Rect;
    grid: Rect;
    controls: { part: ImagePlacementPart; bounds: Rect }[];
  };
  srgb?: Rect;
  oklab?: Rect;
  gradient?: Rect;
  position?: Rect;
  add?: Rect;
  remove?: Rect;
  start?: Rect;
  end?: Rect;
  swatches: { token: ColorTokenId; bounds: Rect }[];
  done: Rect;
  footer: Rect;
  scale: number;
} & (
  | {
      preview: Rect;
      replace: Rect;
      sv?: never;
      hue?: never;
      alpha?: never;
      swatchLabel?: never;
    }
  | {
      preview?: never;
      replace?: never;
      sv: Rect;
      hue: Rect;
      alpha: Rect;
      swatchLabel: Rect;
    }
);

function pickerContent(
  mode: RectFill["type"],
  scale: number,
  padding: number,
  doneWidth: number,
  options: ColorPickerLayoutOptions,
  colorAreaHeight = 156,
  swatchGap = 4,
  innerWidth = 220,
) {
  const action = (id: string) => box(id, { width: "fill", height: 28 * scale });
  const showGlassControls = mode === "liquid-glass" && options.glassControls;
  const opticalRows = [];
  if (showGlassControls) {
    for (let index = 0; index < GLASS_SETTINGS.length; index += 2) {
      opticalRows.push(
        row(
          GLASS_SETTINGS.slice(index, index + 2).map((part) =>
            box(part, { width: "fill", height: 32 * scale }),
          ),
          { width: "fill", gap: swatchGap * 3 },
        ),
      );
    }
  }
  return column(
    [
      box("header", { width: "fill", height: 32 * scale }),
      column(
        [
          ...(!options.solidOnly
            ? [
                row(
                  paintModes
                    .filter((mode) => mode !== "image" || options.allowImage)
                    .map(action),
                  { width: "fill", gap: swatchGap },
                ),
              ]
            : []),
          ...(showGlassControls
            ? [column(opticalRows, { width: "fill", gap: 5 * scale })]
            : []),
          ...(!options.solidOnly && isGradientType(mode)
            ? [
                column(
                  [
                    box("gradient", { width: "fill", height: 18 * scale }),
                    row(
                      [
                        action("start"),
                        box("position", {
                          width: Math.min(76, innerWidth * 0.36),
                          height: 28 * scale,
                        }),
                        action("end"),
                        action("remove"),
                        action("add"),
                      ],
                      { width: "fill", gap: swatchGap },
                    ),
                  ],
                  { width: "fill", gap: 8 * scale },
                ),
              ]
            : []),
          ...(mode === "image"
            ? [
                box("preview", {
                  width: "fill",
                  height: "fill",
                  intrinsic: { width: 220, height: colorAreaHeight },
                }),
                options.imagePlacement
                  ? row(
                      [
                        column(
                          [
                            box("sizing-label", {
                              width: "fill",
                              height: 16 * scale,
                            }),
                            row([action("cover"), action("contain")], {
                              width: "fill",
                              gap: swatchGap,
                            }),
                            action("replace"),
                          ],
                          { width: "fill", gap: 6 * scale },
                        ),
                        column(
                          [
                            box("alignment-label", {
                              width: "fill",
                              height: 16 * scale,
                            }),
                            box("alignment-grid", {
                              width: "fill",
                              height: Math.min(72 * scale, innerWidth * 0.4),
                            }),
                          ],
                          {
                            width: Math.min(72 * scale, innerWidth * 0.4),
                            gap: 6 * scale,
                          },
                        ),
                      ],
                      {
                        width: "fill",
                        gap: Math.min(12 * scale, innerWidth * 0.1),
                      },
                    )
                  : action("replace"),
              ]
            : [
                box("sv", {
                  width: "fill",
                  height: "fill",
                  intrinsic: {
                    width: 220,
                    height: showGlassControls
                      ? Math.min(96, colorAreaHeight)
                      : colorAreaHeight,
                  },
                }),
                box("hue", { width: "fill", height: 16 * scale }),
                box("alpha", { width: "fill", height: 16 * scale }),
                column(
                  [
                    box("swatch-label", { width: "fill", height: 16 * scale }),
                    row(
                      colorTokenIds.map((token) =>
                        box(`swatch:${token}`, {
                          width: "fill",
                          height: 20 * scale,
                        }),
                      ),
                      { width: "fill", gap: swatchGap },
                    ),
                  ],
                  { width: "fill", gap: 4 * scale },
                ),
              ]),
          ...(options.imageError
            ? [box("error", { width: "fill", height: 20 * scale })]
            : []),
          row(
            [
              box("summary", { width: "fill", height: "fill" }),
              box("done", { width: doneWidth, height: "fill" }),
            ],
            { id: "footer", width: "fill", height: 28 * scale },
          ),
        ],
        { width: "fill", height: "fill", gap: 10 * scale },
      ),
    ],
    { padding: { left: padding, right: padding, bottom: 8 * scale } },
  );
}

/** Shift beside a tall action column before shortening the popup above it. */
function avoidBottomToolbars(
  anchorX: number,
  width: number,
  minX: number,
  maxX: number,
  bottom: number,
  desiredBottom: number,
  toolbars: readonly Rect[],
) {
  const occupied = toolbars.filter((rect) => rect.width > 0 && rect.height > 0);
  const candidates = [
    anchorX,
    ...occupied.flatMap((rect) => [
      rect.x - width - 8,
      rect.x + rect.width + 8,
    ]),
  ]
    .map((x) => Math.max(minX, Math.min(maxX, x)))
    .sort((a, b) => Math.abs(a - anchorX) - Math.abs(b - anchorX));
  let best = { x: anchorX, bottom: -Infinity };
  for (const x of candidates) {
    const overlaps = occupied.filter(
      (rect) => x < rect.x + rect.width && x + width > rect.x,
    );
    const clearance = Math.min(bottom, ...overlaps.map((rect) => rect.y - 8));
    if (clearance >= desiredBottom) return { x, bottom: clearance };
    if (clearance > best.bottom) best = { x, bottom: clearance };
  }
  return best;
}

/** Place the popup beside its owner, keeping every control above or beside the bottom toolbars. */
export function layoutColorPicker(
  viewportWidth: number,
  viewportHeight: number,
  anchor: Rect,
  mode: RectFill["type"] = "solid",
  options: ColorPickerLayoutOptions = {},
): ColorPickerLayout {
  const viewport = appContentBounds(viewportWidth, viewportHeight);
  const margin = Math.min(viewport.width / 2, viewport.width <= 420 ? 8 : 16);
  const solidOnly = options.solidOnly ?? false;
  const natural = measureLayout(pickerContent(mode, 1, 12, 56, options));
  const minimumHeight = measureLayout(
    pickerContent(mode, 1, 12, 56, options, 50),
  ).height;
  const width = Math.min(
    natural.width,
    Math.max(0, viewport.width - margin * 2),
  );
  const anchorX =
    anchor.x - width - 12 >= viewport.x + margin
      ? anchor.x - width - 12
      : Math.max(
          viewport.x + margin,
          Math.min(
            anchor.x + anchor.width - width,
            viewport.x + viewport.width - margin - width,
          ),
        );
  const top = Math.max(margin, options.toolbars?.top ?? margin);
  const defaultBottom = viewport.height - margin - (options.toolbars ? 0 : 54);
  const { x, bottom } = options.toolbars
    ? avoidBottomToolbars(
        anchorX,
        width,
        viewport.x + margin,
        viewport.x + viewport.width - margin - width,
        defaultBottom,
        Math.min(defaultBottom, Math.max(top, anchor.y) + natural.height),
        options.toolbars.bottomPanels,
      )
    : { x: anchorX, bottom: defaultBottom };
  const availableHeight = Math.max(0, bottom - top);
  const height = Math.min(natural.height, availableHeight);
  const y = Math.max(top, Math.min(anchor.y, bottom - height));
  const panel = { x, y, width, height };
  const scale = Math.min(1, height / minimumHeight);
  const padding = Math.min(12, width / 2);
  const innerWidth = Math.max(0, width - padding * 2);
  const swatchGap = Math.min(
    4 * scale,
    innerWidth / (colorTokenIds.length * 2),
  );
  const content = layout(
    pickerContent(
      mode,
      scale,
      padding,
      Math.min(56, innerWidth),
      options,
      156,
      swatchGap,
      innerWidth,
    ),
    panel,
  );
  const bounds = (id: string) => findLayout(content, id).bounds;
  let placement: ColorPickerLayout["placement"];
  if (mode === "image" && options.imagePlacement) {
    const grid = bounds("alignment-grid");
    const width = grid.width / 3,
      height = grid.height / 3;
    placement = {
      sizingLabel: bounds("sizing-label"),
      alignmentLabel: bounds("alignment-label"),
      grid,
      controls: [
        { part: "cover", bounds: bounds("cover") },
        { part: "contain", bounds: bounds("contain") },
        ...imagePositions.map(({ part }, i) => ({
          part,
          bounds: {
            x: grid.x + (i % 3) * width,
            y: grid.y + Math.floor(i / 3) * height,
            width,
            height,
          },
        })),
      ],
    };
  }
  const header = bounds("header");
  const buttonsWidth = Math.min(header.width * 0.54, 116 * scale);
  const gap = Math.min(3 * scale, buttonsWidth);
  const option = {
    width: (buttonsWidth - gap) / 2,
    height: 22 * scale,
    y: header.y + 5 * scale,
  };
  return {
    panel,
    scale,
    header,
    ...(!solidOnly
      ? {
          solid: bounds("solid"),
          linear: bounds("linear"),
          radial: bounds("radial"),
          angular: bounds("angular"),
          diamond: bounds("diamond"),
          glass: bounds("glass"),
        }
      : {}),
    ...(!solidOnly && options.allowImage ? { image: bounds("image") } : {}),
    ...(options.imageError ? { error: bounds("error") } : {}),
    ...(placement ? { placement } : {}),
    ...(mode === "liquid-glass" && options.glassControls
      ? {
          glassControls: GLASS_SETTINGS.map((part) => ({
            part,
            bounds: bounds(part),
          })),
        }
      : {}),
    ...(!solidOnly && isGradientType(mode)
      ? {
          srgb: { ...option, x: header.x + header.width - buttonsWidth },
          oklab: { ...option, x: header.x + header.width - option.width },
          gradient: bounds("gradient"),
          start: bounds("start"),
          position: bounds("position"),
          remove: bounds("remove"),
          add: bounds("add"),
          end: bounds("end"),
        }
      : {}),
    footer: bounds("footer"),
    done: bounds("done"),
    ...(mode === "image"
      ? { preview: bounds("preview"), replace: bounds("replace"), swatches: [] }
      : {
          sv: bounds("sv"),
          hue: bounds("hue"),
          alpha: bounds("alpha"),
          swatchLabel: bounds("swatch-label"),
          swatches: colorTokenIds.map((token) => ({
            token,
            bounds: bounds(`swatch:${token}`),
          })),
        }),
  };
}

export function pickColorPickerPart(
  layout: ColorPickerLayout,
  point: Point,
): ColorPickerPart | undefined {
  if (!containsFieldPoint(layout.panel, point)) return undefined;
  for (const part of [
    ...paintModes,
    "replace",
    "srgb",
    "oklab",
    "gradient",
    "position",
    "add",
    "remove",
    "start",
    "end",
    "sv",
    "hue",
    "alpha",
    "done",
  ] as const) {
    const bounds = layout[part];
    if (bounds && containsFieldPoint(bounds, point)) return part;
  }
  for (const { token, bounds } of layout.swatches) {
    if (
      bounds.width > 0 &&
      bounds.height > 0 &&
      containsFieldPoint(bounds, point)
    )
      return `swatch:${token}`;
  }
  for (const { part, bounds } of layout.placement?.controls ?? []) {
    if (containsFieldPoint(bounds, point)) return part;
  }
  for (const { part, bounds } of layout.glassControls ?? []) {
    if (containsFieldPoint(bounds, point)) return part;
  }
  return "panel";
}

/** Pointer capture may travel outside a control; values stop at its bounds. */
export function colorPickerPosition(
  bounds: Rect,
  point: Point,
): { x: number; y: number } {
  return {
    x:
      bounds.width > 0
        ? Math.max(0, Math.min(1, (point.x - bounds.x) / bounds.width))
        : 0,
    y:
      bounds.height > 0
        ? Math.max(0, Math.min(1, (point.y - bounds.y) / bounds.height))
        : 0,
  };
}
