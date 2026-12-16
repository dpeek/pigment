import type { Rect } from "../core/geometry.ts";
import {
  box,
  column,
  findLayout,
  layout,
  measureLayout,
  row,
} from "../core/layout.ts";
import type { LayoutNode, LayoutResult } from "../core/layout.ts";
import { layoutNumericField } from "../ui/numeric-field-layout.ts";
import type { NumericFieldLayout } from "../ui/numeric-field-layout.ts";
import { STACK_MAIN_SIZES, TEXT_SIZING_MODES } from "../scene.ts";
import type { SceneNode } from "../scene.ts";
import {
  FRAME_LAYOUT_PROPERTIES,
  GEOMETRY_PROPERTIES,
  RECT_PROPERTIES,
  TEXT_PROPERTIES,
} from "./properties.ts";
import type { NodeProperty } from "./properties.ts";
import type { AppearanceTarget, ShadowDimension } from "./appearance.ts";
import {
  layoutEditorSidebar,
  layoutEditorPanelScroll,
} from "./panel-layout.ts";
import { layoutToolbar, type EditorSidebarBounds } from "./toolbar-layout.ts";
import { resolveSelectSize } from "../ui/select-layout.ts";
import { inspectorLabelStyle } from "../ui/typography.ts";

export const PROPERTY_FIELD_HEIGHT = 32;
export const PROPERTY_FIELD_GAP = 8;
const FIELD_HEIGHT = PROPERTY_FIELD_HEIGHT;
const GAP = PROPERTY_FIELD_GAP;
const propertyBox = (property: NodeProperty, height = FIELD_HEIGHT) =>
  box(`property-${property}`, { width: "fill", height });

export function textPropertyRows(
  height = FIELD_HEIGHT,
  familyHeight = resolveSelectSize(inspectorLabelStyle).height,
) {
  return [
    box("font-selector", { width: "fill", height: familyHeight }),
    propertyBox("fontWeight", height),
    row([propertyBox("fontSize", height), propertyBox("lineHeight", height)], {
      width: "fill",
      gap: GAP,
    }),
  ];
}

export function layoutPropertyField(
  result: LayoutResult,
  property: NodeProperty,
): PropertyFieldLayout {
  return {
    property,
    ...layoutNumericField(findLayout(result, `property-${property}`).bounds),
  };
}

function geometry(type: SceneNode["type"]): LayoutNode {
  return column(
    [
      ...(type === "icon"
        ? [
            box("icon-selector", {
              width: "fill",
              height: resolveSelectSize(inspectorLabelStyle).height,
            }),
          ]
        : []),
      row([propertyBox("x"), propertyBox("y")], { width: "fill", gap: GAP }),
      row([propertyBox("width"), propertyBox("height")], {
        width: "fill",
        gap: GAP,
      }),
      ...(type === "text"
        ? [
            row(
              TEXT_SIZING_MODES.map((mode) =>
                box(`sizing-${mode}`, { width: "fill", height: FIELD_HEIGHT }),
              ),
              { width: "fill", gap: 4 },
            ),
          ]
        : []),
      type === "rect" || type === "frame"
        ? row([propertyBox("rotation"), propertyBox("cornerRadius")], {
            width: "fill",
            gap: GAP,
          })
        : propertyBox("rotation"),
      ...(type === "text" ? textPropertyRows() : []),
      ...(type === "frame"
        ? [box("clip-content", { width: "fill", height: FIELD_HEIGHT })]
        : []),
    ],
    { id: "geometry", width: "fill", gap: GAP },
  );
}

export type PropertyFieldLayout = NumericFieldLayout & {
  property: NodeProperty;
};
export type PaintSectionLayout = {
  bounds: Rect;
  title: Rect;
  toggle: Rect;
  input: Rect;
  opacity: NumericFieldLayout;
};
export type PaintControlsLayout = {
  bounds: Rect;
  sections: {
    background?: Pick<PaintSectionLayout, "bounds" | "title" | "input">;
    fill?: PaintSectionLayout;
    stroke?: PaintSectionLayout & { strokeWidth: NumericFieldLayout };
    shadow?: PaintSectionLayout & Record<ShadowDimension, NumericFieldLayout>;
  };
};

const fieldBox = (id: string) =>
  box(id, { width: "fill", height: FIELD_HEIGHT });

function paintSection(
  target: AppearanceTarget,
  extraRows: LayoutNode[] = [],
): LayoutNode {
  return column(
    [
      row(
        [
          box(`${target}-title`, { width: "fill", height: 20 }),
          box(`${target}-toggle`, { width: 20, height: 20 }),
        ],
        { width: "fill", padding: 4 },
      ),
      column(
        [
          row([fieldBox(`${target}-paint`), fieldBox(`${target}-opacity`)], {
            width: "fill",
            gap: GAP,
          }),
          ...extraRows,
        ],
        { width: "fill", gap: GAP },
      ),
    ],
    { id: target, width: "fill" },
  );
}

type PropertiesType = SceneNode["type"] | "canvas";
type PropertyControls = {
  enabled?: boolean;
  childFill?: boolean;
  boardDetails?: boolean;
};

function propertiesContent(
  type: PropertiesType,
  stack: PropertyControls,
): LayoutNode {
  if (type === "canvas") {
    const fill = column(
      [
        row([box("background-title", { width: "fill", height: 20 })], {
          width: "fill",
          padding: 4,
        }),
        fieldBox("background-paint"),
      ],
      { id: "appearance", width: "fill" },
    );
    if (!stack.boardDetails) return fill;
    return column(
      [
        fill,
        ...["title", "description"].map((field) =>
          column(
            [
              box(field + "-label", { width: "fill", height: 24 }),
              box(field, {
                width: "fill",
                height: field === "description" ? 72 : FIELD_HEIGHT,
              }),
            ],
            { width: "fill" },
          ),
        ),
        column(
          [
            box("tags-label", { width: "fill", height: 24 }),
            fieldBox("creator"),
            box("tag-gap", { width: "fill", height: 4 }),
            fieldBox("tags"),
          ],
          { width: "fill" },
        ),
      ],
      { width: "fill", gap: GAP },
    );
  }
  if (type === "component")
    return column(
      [geometry(type), box("appearance", { width: "fill", height: 0 })],
      { width: "fill", gap: GAP },
    );
  const sections = [paintSection("fill")];
  if (type === "rect" || type === "frame")
    sections.push(
      paintSection("stroke", [fieldBox("stroke-width")]),
      paintSection("shadow", [
        row([fieldBox("shadow-offset-x"), fieldBox("shadow-offset-y")], {
          width: "fill",
          gap: GAP,
        }),
        fieldBox("shadow-blur"),
      ]),
    );
  return column(
    [
      geometry(type),
      ...(type === "frame" || stack.childFill
        ? [
            column(
              [
                box("layout-title", { width: "fill", height: 16 }),
                ...(type === "frame" ? [fieldBox("layout-flow")] : []),
                ...(type === "frame" && stack.enabled
                  ? [
                      row(
                        STACK_MAIN_SIZES.map((mode) =>
                          fieldBox(`stack-size-${mode}`),
                        ),
                        { width: "fill", gap: 4 },
                      ),
                      fieldBox("layout-align"),
                      propertyBox("gap"),
                      row([propertyBox("paddingX"), propertyBox("paddingY")], {
                        width: "fill",
                        gap: GAP,
                      }),
                    ]
                  : []),
                ...(stack.childFill ? [fieldBox("stack-fill")] : []),
              ],
              { width: "fill", gap: 4 },
            ),
          ]
        : []),
      column(sections, { id: "appearance", width: "fill", gap: GAP }),
    ],
    { width: "fill", gap: GAP },
  );
}

function propertyFields(
  result: LayoutResult,
  type: SceneNode["type"],
  stack = false,
): PropertyFieldLayout[] {
  const properties =
    type === "rect" || type === "frame"
      ? RECT_PROPERTIES
      : type === "text"
        ? TEXT_PROPERTIES
        : GEOMETRY_PROPERTIES;
  return [
    ...properties,
    ...(type === "frame" && stack ? FRAME_LAYOUT_PROPERTIES : []),
  ].map((property) => layoutPropertyField(result, property));
}

function paintBounds(
  result: LayoutResult,
  target: AppearanceTarget,
): PaintSectionLayout {
  const bounds = (id: string) => findLayout(result, id).bounds;
  return {
    bounds: bounds(target),
    title: bounds(`${target}-title`),
    toggle: bounds(`${target}-toggle`),
    input: bounds(`${target}-paint`),
    opacity: layoutNumericField(bounds(`${target}-opacity`), "end"),
  };
}

/** Panel anchoring and scrolling wrap the pure content layout. */
export function layoutPropertiesPanel(
  viewportWidth: number,
  viewportHeight: number,
  offset = 0,
  type: PropertiesType = "rect",
  expanded = true,
  expansion = Number(expanded),
  bounds: EditorSidebarBounds = layoutToolbar(viewportWidth, viewportHeight),
  stack: PropertyControls = {},
) {
  const tree =
    expanded || expansion > 0 ? propertiesContent(type, stack) : undefined;
  const contentHeight = tree ? measureLayout(tree).height : 0;
  const { panel, header, popover, viewport } = layoutEditorSidebar(
    bounds,
    "right",
    contentHeight,
    expansion,
  );
  const { scroll, contentWidth: width } = layoutEditorPanelScroll(
    viewport,
    contentHeight,
    offset,
    !!bounds.popoverViewport,
  );
  const clip = { ...viewport, width };
  const appearance: PaintControlsLayout = { bounds: clip, sections: {} };
  if (!tree)
    return {
      panel,
      header,
      popover,
      fields: [],
      details: undefined,
      sizing: [],
      stackSizing: [],
      flow: undefined,
      align: undefined,
      stackFill: undefined,
      layoutTitle: undefined,
      clipContent: undefined,
      iconSelector: undefined,
      fontSelector: undefined,
      appearance,
      clip,
      scroll,
    };
  const content = layout(tree, {
    x: viewport.x,
    y: viewport.y - scroll.offset,
    width,
    height: contentHeight,
  });
  const field = (id: string) =>
    layoutNumericField(findLayout(content, id).bounds);
  appearance.bounds = findLayout(content, "appearance").bounds;
  if (type === "canvas") {
    appearance.sections.background = {
      bounds: appearance.bounds,
      title: findLayout(content, "background-title").bounds,
      input: findLayout(content, "background-paint").bounds,
    };
  } else if (type !== "component")
    appearance.sections.fill = paintBounds(content, "fill");
  if (type === "rect" || type === "frame") {
    appearance.sections.stroke = {
      ...paintBounds(content, "stroke"),
      strokeWidth: field("stroke-width"),
    };
    appearance.sections.shadow = {
      ...paintBounds(content, "shadow"),
      offsetX: field("shadow-offset-x"),
      offsetY: field("shadow-offset-y"),
      blur: field("shadow-blur"),
    };
  }
  const sizing =
    type === "text"
      ? TEXT_SIZING_MODES.map((mode) => ({
          mode,
          bounds: findLayout(content, `sizing-${mode}`).bounds,
        }))
      : [];
  const clipContent =
    type === "frame" ? findLayout(content, "clip-content").bounds : undefined;
  const iconSelector =
    type === "icon" ? findLayout(content, "icon-selector").bounds : undefined;
  const fontSelector =
    type === "text" ? findLayout(content, "font-selector").bounds : undefined;
  const fields =
    type === "canvas" ? [] : propertyFields(content, type, stack.enabled);
  const detail = (id: string) => ({
    label: findLayout(content, id + "-label").bounds,
    input: findLayout(content, id).bounds,
  });
  const details =
    type === "canvas" && stack.boardDetails
      ? {
          title: detail("title"),
          description: detail("description"),
          tags: detail("tags"),
          creator: findLayout(content, "creator").bounds,
        }
      : undefined;
  const flow =
    type === "frame" ? findLayout(content, "layout-flow").bounds : undefined;
  const align =
    flow && stack.enabled
      ? findLayout(content, "layout-align").bounds
      : undefined;
  const stackSizing =
    flow && stack.enabled
      ? STACK_MAIN_SIZES.map((mode) => ({
          mode,
          bounds: findLayout(content, `stack-size-${mode}`).bounds,
        }))
      : [];
  const stackFill = stack.childFill
    ? findLayout(content, "stack-fill").bounds
    : undefined;
  const layoutTitle =
    flow || stackFill ? findLayout(content, "layout-title").bounds : undefined;
  return {
    panel,
    header,
    popover,
    fields,
    details,
    sizing,
    stackSizing,
    flow,
    align,
    stackFill,
    layoutTitle,
    clipContent,
    iconSelector,
    fontSelector,
    appearance,
    clip,
    scroll,
  };
}

/** The same geometry layout can be placed independently of its containing panel. */
export function layoutProperties(bounds: Rect): PropertyFieldLayout[] {
  return propertyFields(layout(geometry("rect"), bounds), "rect");
}
