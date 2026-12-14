import type { Motion } from "../core/motion.ts";
import { fontFamilyOptions, type FontFamilyId } from "../font.ts";
import { ACCORDION_CONTENT_RADIUS } from "../ui/accordion-layout.ts";
import {
  createNumericField,
  type NumericFieldOptions,
} from "../ui/numeric-field.ts";
import { inspectorLabelStyle } from "../ui/typography.ts";
import {
  parsePropertyValue,
  propertyMaximum,
  propertyMinimum,
  TEXT_STYLE_PROPERTIES,
} from "./properties.ts";
import type { PropertyValue, TextStyleProperty } from "./properties.ts";

export const fontFamilyField = {
  label: "Font family",
  options: fontFamilyOptions,
  labelStyle: inspectorLabelStyle,
  cornerRadius: ACCORDION_CONTENT_RADIUS,
};

const fields = {
  fontWeight: {
    accessibleLabel: "Font weight",
    icon: "arrows-from-axis-vertical",
  },
  fontSize: { accessibleLabel: "Font size", icon: "text" },
  lineHeight: {
    accessibleLabel: "Line height",
    icon: "line-height",
    suffix: " px",
    hint: "Enter pixels or clear for Auto (120% of font size).",
  },
} satisfies Record<
  TextStyleProperty,
  Pick<NumericFieldOptions, "accessibleLabel" | "icon" | "suffix" | "hint">
>;

type Options = Pick<
  NumericFieldOptions<PropertyValue>,
  "labelShaper" | "revealOnFocus" | "preview" | "end"
> & {
  idPrefix: string;
  parent: HTMLElement;
  motion?: Motion;
  family(): FontFamilyId;
  begin(property: TextStyleProperty): boolean;
};

export function createTextPropertyFields(
  surface: HTMLElement,
  { idPrefix, parent, family, begin, ...options }: Options,
) {
  return TEXT_STYLE_PROPERTIES.map(
    (property) =>
      [
        property,
        createNumericField<PropertyValue>(surface, {
          ...options,
          ...fields[property],
          id: `${idPrefix}-${property}`,
          label: "",
          semanticParent: parent,
          cornerRadius: ACCORDION_CONTENT_RADIUS,
          get minimum() {
            return propertyMinimum(property, family());
          },
          get maximum() {
            return propertyMaximum(property, family());
          },
          parse: (text) => parsePropertyValue(text, property, family()),
          begin: () => begin(property),
        }),
      ] as const,
  );
}
