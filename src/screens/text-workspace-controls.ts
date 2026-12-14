import type { Point } from "../core/geometry.ts";
import type { Motion } from "../core/motion.ts";
import type { TextStyleProperty } from "../editor/properties.ts";
import {
  createTextPropertyFields,
  fontFamilyField,
} from "../editor/text-property-fields.ts";
import {
  DEFAULT_TEXT_FAMILY,
  DEFAULT_TEXT_WEIGHT,
  normalizeFontWeight,
  type KatagamiFamilyId,
} from "../font.ts";
import { getTextLineHeight } from "../text-layout.ts";
import { uiLayers, type UiLayer } from "../ui.ts";
import { createCheckboxInput, renderCheckbox } from "../ui/checkbox.ts";
import { containsFieldPoint } from "../ui/numeric-field-layout.ts";
import { renderPanel } from "../ui/panel.ts";
import type { ShapeLabel } from "../ui/text.ts";
import {
  createPreviewSelects,
  positionPreviewElement,
} from "./preview-selects.ts";
import type { layoutTextWorkspace } from "./text-workspace-layout.ts";

type Layout = ReturnType<typeof layoutTextWorkspace>;
type Typography = { fontSize: number; fontWeight: number; lineHeight?: number };

type Options = {
  invalidate(): void;
  reflow(): void;
  labelShaper(): ShapeLabel | undefined;
  motion?: Motion;
};

export function createTextWorkspaceControls(
  surface: HTMLElement,
  options: Options,
  signal: AbortSignal,
) {
  const panel = document.createElement("aside");
  panel.id = "specimen-properties";
  panel.setAttribute("aria-label", "Text properties");
  const guideLabel = document.createElement("label");
  const guides = createCheckboxInput(
    "specimen-guides",
    "Guides",
    options.invalidate,
    signal,
  );
  guideLabel.append(guides);
  guides.checked = true;
  const popupHost = document.createElement("div");
  popupHost.style.cssText = "position:absolute;pointer-events:none;z-index:1";
  surface.append(panel, popupHost);

  let family: KatagamiFamilyId = DEFAULT_TEXT_FAMILY;
  let typography: Typography = {
    fontSize: 32,
    fontWeight: DEFAULT_TEXT_WEIGHT,
  };
  let edit: { property: TextStyleProperty; original: Typography } | undefined;

  const selects = createPreviewSelects<KatagamiFamilyId>(
    surface,
    popupHost,
    [
      {
        ...fontFamilyField,
        id: "specimen-family",
        labelShaper: options.labelShaper,
        semanticParent: panel,
        onChange(value) {
          finishFields();
          family = value;
          typography.fontWeight = normalizeFontWeight(
            family,
            typography.fontWeight,
          );
          options.reflow();
        },
      },
    ],
    undefined,
    options.motion,
  );
  const fields = createTextPropertyFields(surface, {
    idPrefix: "specimen",
    parent: panel,
    labelShaper: options.labelShaper,
    motion: options.motion,
    family: () => family,
    begin(property) {
      if (edit) return false;
      edit = { property, original: { ...typography } };
      return true;
    },
    preview(value) {
      if (!edit) return;
      const { property } = edit;
      const next = value === "auto" ? undefined : value;
      if (typography[property] === next) return;
      if (property === "lineHeight") typography.lineHeight = next;
      else if (next !== undefined) typography[property] = next;
      options.reflow();
    },
    end(commit) {
      const previous = edit;
      edit = undefined;
      if (previous && !commit) {
        typography = previous.original;
        options.reflow();
      }
    },
  });
  panel.append(guideLabel);

  function finishFields() {
    for (const [, field] of fields) field.finish(true);
  }

  for (const type of [
    "pointerdown",
    "pointermove",
    "pointerup",
    "pointercancel",
    "lostpointercapture",
  ] as const) {
    surface.addEventListener(
      type,
      (event) => {
        if (event.target instanceof HTMLInputElement) return;
        const point = { x: event.clientX, y: event.clientY };
        const popup = selects.popupBounds;
        const owner =
          fields.find(([, field]) => field.pointerId !== undefined)?.[1] ??
          (popup && containsFieldPoint(popup, point)
            ? undefined
            : fields.find(([, field]) => field.hit(point))?.[1]);
        for (const [, field] of fields) if (field !== owner) field.clearHover();
        if (owner?.handlePointer(event)) event.stopPropagation();
      },
      { capture: true, signal },
    );
  }
  surface.addEventListener(
    "pointerleave",
    () => {
      for (const [, field] of fields) field.clearHover();
    },
    { signal },
  );

  signal.addEventListener(
    "abort",
    () => {
      selects.destroy();
      for (const [, field] of fields) field.destroy();
      panel.remove();
      popupHost.remove();
    },
    { once: true },
  );

  return {
    get size() {
      return typography.fontSize;
    },
    get family() {
      return family;
    },
    get weight() {
      return typography.fontWeight;
    },
    get lineHeight() {
      return typography.lineHeight;
    },
    get guides() {
      return guides.checked;
    },
    hit(point: Point, layout: Layout) {
      const popup = selects.popupBounds;
      return (
        (!panel.hidden && containsFieldPoint(layout.panel, point)) ||
        (!!popup && containsFieldPoint(popup, point))
      );
    },
    close() {
      selects.close();
      finishFields();
    },
    draw(layout: Layout): UiLayer[] {
      const show =
        layout.family.height >= 16 &&
        layout.family.width >= 64 &&
        layout.guides.height >= 16;
      panel.hidden = !show;
      positionPreviewElement(panel, layout.panel);
      positionPreviewElement(guideLabel, layout.guides, layout.panel);
      positionPreviewElement(popupHost, layout.menuViewport);
      selects.update(
        layout.menuViewport,
        layout.panel,
        [{ bounds: layout.family, value: family }],
        show,
      );
      for (const [property, field] of fields) {
        const fieldLayout = layout.fields.find(
          (candidate) => candidate.property === property,
        );
        const value =
          property === "lineHeight"
            ? getTextLineHeight(typography)
            : typography[property];
        const automatic =
          property === "lineHeight" && typography.lineHeight === undefined;
        field.update(
          value,
          fieldLayout,
          layout.panel,
          !show,
          show ? family : undefined,
          automatic ? "Auto" : undefined,
        );
      }
      if (!show) return [];
      const background = renderPanel(
        "specimen-properties",
        layout.panel,
        "Text",
      );
      const checkbox = renderCheckbox(
        {
          id: "specimen-guides",
          label: "Guides",
          bounds: layout.guides,
          shapeLabel: options.labelShaper(),
        },
        {
          checked: guides.checked,
          hovered: guideLabel.matches(":hover"),
          pressed: guideLabel.matches(":active"),
          focused: guides.matches(":focus-visible"),
        },
      );
      return [
        background,
        ...fields.flatMap(([, field]) => uiLayers(field.overlay)),
        checkbox,
        ...selects.layers,
      ];
    },
  };
}
