import { fontFamilies } from "../font.ts";
import { iconIds } from "../icons/index.ts";
import { BOARD_IMAGE_ID_PATTERN } from "./image-assets.ts";
import { submissionLimits } from "./community.ts";
import {
  STACK_ALIGNMENTS,
  STACK_DIRECTIONS,
  STACK_MAIN_SIZES,
  TEXT_SIZING_MODES,
  type Scene,
  type SceneNode,
} from "../scene.ts";
import {
  SELECT_COMPONENT_VERSION,
  SELECT_LABEL_LIMIT,
  SELECT_OPTION_LIMIT,
  SELECT_VALUE_LIMIT,
} from "../select-component.ts";
import {
  CHECKBOX_COMPONENT_VERSION,
  CHECKBOX_HEIGHT,
  CHECKBOX_LABEL_LIMIT,
} from "../checkbox-component.ts";
import {
  TEXT_INPUT_COMPONENT_VERSION,
  TEXT_INPUT_LABEL_LIMIT,
  TEXT_INPUT_MODES,
} from "../text-input-component.ts";
import {
  BUTTON_COMPONENT_VERSION,
  BUTTON_LABEL_LIMIT,
  BUTTON_STYLES,
} from "../button-component.ts";
import { FIELD_COMPONENT_VERSION } from "../field-component.ts";

type Schema = {
  type?: "object" | "array" | "string" | "number" | "boolean" | "null";
  enum?: readonly (string | number)[];
  anyOf?: Schema[];
  $ref?: string;
  properties?: Record<string, Schema>;
  required?: readonly string[];
  additionalProperties?: boolean;
  items?: Schema;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  minProperties?: number;
  description?: string;
};

const number: Schema = { type: "number" };
const size: Schema = { type: "number", minimum: 0 };
const bool: Schema = { type: "boolean" };
const string: Schema = { type: "string" };
const id: Schema = { type: "string", minLength: 1, maxLength: 128 };
const values = (...options: string[]): Schema => ({ enum: options });
const ref = (name: string): Schema => ({ $ref: "#/$defs/" + name });
const nullable = (value: Schema): Schema => ({
  anyOf: [value, { type: "null" }],
});
const object = (
  properties: Record<string, Schema>,
  required = Object.keys(properties),
): Schema => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
const geometry = {
  x: {
    ...number,
    description:
      "X coordinate of the top-left in the parent. Setting it moves the layer and its descendants.",
  },
  y: {
    ...number,
    description:
      "Y coordinate of the top-left in the parent. Setting it moves the layer and its descendants.",
  },
  width: size,
  height: size,
};
const common = {
  ...geometry,
  name: { type: "string", maxLength: 1024 } as Schema,
  transform: ref("transform"),
  fillEnabled: bool,
};
const appearance = {
  layoutFill: bool,
  cornerRadius: size,
  fill: ref("boxFill"),
  fillAlternate: ref("boxFill"),
  stroke: ref("stroke"),
  strokeAlternate: ref("paint"),
  strokeEnabled: bool,
  dropShadow: ref("shadow"),
};
const frame = { layout: ref("layout"), clipContent: bool };
const text = {
  text: string,
  fontFamily: values(...Object.keys(fontFamilies)),
  fontWeight: size,
  fontSize: size,
  lineHeight: size,
  sizing: values(...TEXT_SIZING_MODES),
  fill: ref("solid"),
};
const icon = { iconId: values(...iconIds), fill: ref("solid") };
const componentProps = {
  select: ref("selectProps"),
  checkbox: ref("checkboxProps"),
  "text-input": ref("textInputProps"),
  button: ref("buttonProps"),
  field: ref("fieldProps"),
};
const component = {
  ...geometry,
  name: common.name,
  transform: common.transform,
  props: { anyOf: Object.values(componentProps) },
};
const detail = (maxLength: number, multiline = false): Schema => ({
  type: "string",
  maxLength,
  pattern: multiline
    ? "^[^\\x00-\\x09\\x0b\\x0c\\x0e-\\x1f\\x7f-\\x9f]*$"
    : "^[^\\x00-\\x1f\\x7f-\\x9f]*$",
});
const scene = {
  background: ref("paint"),
  backgroundAlternate: ref("paint"),
  title: detail(submissionLimits.title),
  description: detail(submissionLimits.description, true),
};
const fields = {
  scene,
  rect: { ...common, ...appearance },
  frame: { ...common, ...appearance, ...frame },
  text: { ...common, ...text },
  icon: { ...common, ...icon },
  component,
};
export type FieldTarget = keyof typeof fields;

const requiredFields = {
  scene: ["background"],
  rect: Object.keys(geometry),
  frame: Object.keys(geometry),
  text: [...Object.keys(geometry), "text", "fontSize", "fill"],
  icon: [...Object.keys(geometry), "iconId", "fill"],
  component: [...Object.keys(geometry), "props"],
};
const node = (
  type: Exclude<FieldTarget, "scene">,
  extras: Record<string, Schema> = {},
): Schema =>
  object({ type: values(type), id, ...fields[type], ...extras }, [
    "type",
    "id",
    ...(type === "rect" ? [] : requiredFields[type]),
  ]);
const componentNode = (
  kind: keyof typeof componentProps,
  version: number,
): Schema =>
  object(
    {
      type: values("component"),
      id,
      ...component,
      ...(kind === "field"
        ? {
            height: {
              ...size,
              description:
                "Derived from Field props. Use 56 with a visible label or 36 with showLabel set to false.",
            },
          }
        : kind === "checkbox"
          ? {
              height: {
                ...size,
                description: `Use ${CHECKBOX_HEIGHT}. Larger legacy values are trimmed to the checkbox size.`,
              },
            }
          : {}),
      component: values(kind),
      version: { enum: [version] },
      props: componentProps[kind],
    },
    ["type", "id", "component", "version", ...requiredFields.component],
  );

const unit: Schema = { type: "number", minimum: 0, maximum: 1 };
const interpolation = values("srgb", "oklab");
const stopsSchema: Schema = {
  type: "array",
  minItems: 2,
  description:
    "Stops in nondecreasing offset order. Repeated offsets create a hard edge.",
  items: object({ offset: unit, color: ref("color") }),
};
const definitions: Record<string, Schema> = {
  color: object({ r: unit, g: unit, b: unit, a: unit }),
  transform: {
    ...object({ a: number, b: number, c: number, d: number }),
    description:
      "Linear transform about the top-left. Set x and y for translation.",
  },
  point: object({ x: number, y: number }),
  solid: object({ type: values("solid"), color: ref("color") }),
  gradient: {
    anyOf: [
      object(
        {
          type: values(
            "radial-gradient",
            "diamond-gradient",
            "angular-gradient",
          ),
          start: { ...ref("point"), description: "Center in local pixels." },
          end: {
            ...ref("point"),
            description: "Primary radius endpoint and angular seam.",
          },
          secondary: {
            ...ref("point"),
            description:
              "Second radius endpoint. Defaults to a clockwise quarter turn.",
          },
          stops: stopsSchema,
          interpolation,
        },
        ["type", "start", "end", "stops"],
      ),
      object(
        {
          type: values("linear-gradient"),
          start: ref("point"),
          end: ref("point"),
          stops: stopsSchema,
          interpolation,
        },
        ["type", "start", "end", "stops"],
      ),
      object(
        {
          type: values("linear-gradient"),
          start: ref("point"),
          end: ref("point"),
          interpolation,
          colors: {
            type: "array",
            items: ref("color"),
            minItems: 2,
            maxItems: 2,
          },
        },
        ["type", "start", "end", "colors"],
      ),
    ],
  },
  glass: object(
    {
      type: values("liquid-glass"),
      color: ref("color"),
      lens: object(
        {
          depth: number,
          bend: number,
          dispersion: number,
          zoom: number,
          frost: number,
          rim: number,
        },
        [],
      ),
      profile: values("lens"),
      refraction: number,
      blur: number,
      bevelWidth: number,
      magnification: number,
      dispersion: number,
      specular: number,
    },
    ["type", "color"],
  ),
  paint: { anyOf: [ref("solid"), ref("gradient"), ref("glass")] },
  image: object(
    {
      type: values("image"),
      assetId: {
        type: "string",
        pattern: BOARD_IMAGE_ID_PATTERN,
        description: "ID returned by a successful upload to this artboard.",
      },
      opacity: unit,
      fit: values("cover", "contain"),
      position: object({ x: unit, y: unit }),
    },
    ["type", "assetId"],
  ),
  boxFill: { anyOf: [ref("paint"), ref("image")] },
  layout: object(
    {
      direction: values(...STACK_DIRECTIONS),
      align: values(...STACK_ALIGNMENTS),
      mainSize: {
        ...values(...STACK_MAIN_SIZES),
        description:
          "Hug derives height for a column or width for a row. Defaults to fixed.",
      },
      gap: number,
      paddingX: number,
      paddingY: number,
    },
    ["direction"],
  ),
  stroke: object({ width: size, paint: ref("paint") }),
  shadow: object(
    {
      color: ref("color"),
      offsetX: number,
      offsetY: number,
      blur: size,
      enabled: bool,
    },
    ["color", "offsetX", "offsetY", "blur"],
  ),
  rect: node("rect", { fill: nullable(ref("boxFill")) }),
  frame: node("frame", { children: { type: "array", maxItems: 0 } }),
  text: node("text"),
  icon: node("icon"),
  selectProps: object(
    {
      label: { type: "string", minLength: 1, maxLength: SELECT_LABEL_LIMIT },
      options: {
        type: "array",
        maxItems: SELECT_OPTION_LIMIT,
        items: object(
          {
            label: {
              type: "string",
              minLength: 1,
              maxLength: SELECT_LABEL_LIMIT,
            },
            value: {
              type: "string",
              minLength: 1,
              maxLength: SELECT_VALUE_LIMIT,
            },
            icon: values(...iconIds),
          },
          ["label", "value"],
        ),
      },
      initialValue: {
        type: "string",
        minLength: 1,
        maxLength: SELECT_VALUE_LIMIT,
      },
      placeholder: {
        type: "string",
        minLength: 1,
        maxLength: SELECT_LABEL_LIMIT,
      },
      showIcons: bool,
      disabled: bool,
    },
    ["label", "options"],
  ),
  checkboxProps: object(
    {
      label: { type: "string", minLength: 1, maxLength: CHECKBOX_LABEL_LIMIT },
      initialChecked: bool,
      disabled: bool,
    },
    ["label"],
  ),
  textInputProps: object(
    {
      label: {
        type: "string",
        minLength: 1,
        maxLength: TEXT_INPUT_LABEL_LIMIT,
      },
      placeholder: { type: "string", maxLength: TEXT_INPUT_LABEL_LIMIT },
      mode: values(...TEXT_INPUT_MODES),
      disabled: bool,
    },
    ["label"],
  ),
  buttonProps: object(
    {
      label: { type: "string", minLength: 1, maxLength: BUTTON_LABEL_LIMIT },
      style: values(...BUTTON_STYLES),
      disabled: bool,
    },
    ["label"],
  ),
  fieldProps: object(
    {
      showLabel: bool,
      control: object({
        component: values("text-input"),
        version: { enum: [TEXT_INPUT_COMPONENT_VERSION] },
        props: ref("textInputProps"),
      }),
    },
    ["control"],
  ),
  component: {
    anyOf: [
      componentNode("select", SELECT_COMPONENT_VERSION),
      componentNode("checkbox", CHECKBOX_COMPONENT_VERSION),
      componentNode("text-input", TEXT_INPUT_COMPONENT_VERSION),
      componentNode("button", BUTTON_COMPONENT_VERSION),
      componentNode("field", FIELD_COMPONENT_VERSION),
    ],
  },
};
const nodeType = {
  anyOf: [
    ref("rect"),
    ref("frame"),
    ref("text"),
    ref("icon"),
    ref("component"),
  ],
};
const placement = { parentId: nullable(id), beforeId: nullable(id) };
const allFields = {
  ...common,
  ...frame,
  ...text,
  ...icon,
  ...appearance,
  ...scene,
  props: component.props,
};
const patchFields = Object.fromEntries(
  Object.entries(allFields).map(([key, schema]) => [key, nullable(schema)]),
);
const operationSchemas: Record<string, Schema> = {
  create: {
    ...object({ op: values("create"), ...placement, node: nodeType }, [
      "op",
      "parentId",
      "node",
    ]),
    description:
      "Insert before a sibling, or append. Parent null is the canvas. Create frame children in subsequent operations, with positions measured from the frame’s top-left. A rectangle defaults to (0, 0), 100 × 100 and blue fill. Explicit null fill makes it unfilled.",
  },
  move: {
    ...object({ op: values("move"), id, ...placement }, [
      "op",
      "id",
      "parentId",
    ]),
    description:
      "Move a layer or frame subtree to a new parent or sibling position. Geometry stays in parent-local coordinates. Use set for x, y or transform.",
  },
  set: {
    ...object({
      op: values("set"),
      id: nullable(id),
      values: { ...object(patchFields, []), minProperties: 1 },
    }),
    description:
      "Change supplied fields on a layer, or background, backgroundAlternate, title or description on the canvas (id null). Null removes an optional field. Structured paint, layout and transform values are replaced as a unit.",
  },
  delete: {
    ...object({ op: values("delete"), id }),
    description: "Remove a layer and its descendants.",
  },
};

export const BOARD_SCHEMA_VERSION = 3;

export const boardOperationSchema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: `urn:pigment:board-operation:v${BOARD_SCHEMA_VERSION}`,
  $defs: definitions,
  oneOf: Object.values(operationSchemas),
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// The small JSON Schema vocabulary above is shared by agent discovery and input validation.
function matches(value: unknown, schema: Schema): boolean {
  if (schema.$ref)
    return matches(value, definitions[schema.$ref.slice("#/$defs/".length)]);
  if (schema.anyOf)
    return schema.anyOf.some((alternative) => matches(value, alternative));
  if (schema.enum) return schema.enum.some((option) => option === value);
  switch (schema.type) {
    case "number":
      return (
        typeof value === "number" &&
        Number.isFinite(value) &&
        value >= (schema.minimum ?? -Infinity) &&
        value <= (schema.maximum ?? Infinity)
      );
    case "string":
      return (
        typeof value === "string" &&
        value.length >= (schema.minLength ?? 0) &&
        value.length <= (schema.maxLength ?? Infinity) &&
        (!schema.pattern || new RegExp(schema.pattern).test(value))
      );
    case "boolean":
      return typeof value === "boolean";
    case "null":
      return value === null;
    case "array":
      return (
        Array.isArray(value) &&
        value.length >= (schema.minItems ?? 0) &&
        value.length <= (schema.maxItems ?? Infinity) &&
        (!schema.items ||
          value.every((item) => matches(item, schema.items!))) &&
        (schema !== stopsSchema ||
          value.every(
            (stop, i) => i === 0 || stop.offset >= value[i - 1].offset,
          ))
      );
    case "object": {
      if (!isRecord(value)) return false;
      const props = schema.properties!;
      return (
        schema.required!.every((key) => Object.hasOwn(value, key)) &&
        Object.keys(value).length >= (schema.minProperties ?? 0) &&
        Object.entries(value).every(
          ([key, val]) => Object.hasOwn(props, key) && matches(val, props[key]),
        )
      );
    }
    default:
      return false;
  }
}

export function validateOperation(value: unknown): void {
  if (
    !isRecord(value) ||
    typeof value.op !== "string" ||
    !Object.hasOwn(operationSchemas, value.op)
  ) {
    throw new Error("Unknown board operation");
  }
  if (!matches(value, operationSchemas[value.op]))
    throw new Error("Invalid " + value.op + " operation");
}

export function validatePatch(
  target: SceneNode | Scene,
  patch: Record<string, unknown>,
): void {
  const type = "type" in target ? target.type : "scene";
  const allowed: Record<string, Schema> =
    "component" in target
      ? { ...component, props: componentProps[target.component] }
      : fields[type];
  for (const [key, val] of Object.entries(patch)) {
    if (
      !Object.hasOwn(allowed, key) ||
      (val === null
        ? requiredFields[type].includes(key)
        : !matches(val, allowed[key]))
    ) {
      throw new Error("Invalid " + type + " field: " + key);
    }
  }
}
