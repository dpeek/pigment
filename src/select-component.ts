import { isIconId, type IconId } from "./icons/index.ts";

export const SELECT_COMPONENT_VERSION = 1;
export const SELECT_OPTION_LIMIT = 100;
export const SELECT_LABEL_LIMIT = 160;
export const SELECT_VALUE_LIMIT = 128;

export type SelectComponentProps = {
  label: string;
  options: readonly { value: string; label: string; icon?: IconId }[];
  initialValue?: string;
  placeholder?: string;
  showIcons?: boolean;
  disabled?: boolean;
};

export function validateSelectComponentProps(
  props: SelectComponentProps,
): void {
  const validLabel = (text: string) =>
    text.trim().length > 0 &&
    text.length <= SELECT_LABEL_LIMIT &&
    !/[\r\n]/.test(text);
  if (
    !validLabel(props.label) ||
    (props.placeholder !== undefined && !validLabel(props.placeholder))
  ) {
    throw new Error(
      `Labels must be between 1 and ${SELECT_LABEL_LIMIT} characters on one line.`,
    );
  }
  if (props.options.length > SELECT_OPTION_LIMIT)
    throw new Error(`Add at most ${SELECT_OPTION_LIMIT} options.`);
  const values = new Set<string>();
  for (const { value, label, icon } of props.options) {
    if (
      !validLabel(label) ||
      !value.trim() ||
      value.length > SELECT_VALUE_LIMIT ||
      (icon !== undefined && !isIconId(icon))
    ) {
      throw new Error(
        "Each option needs a valid label, value, and optional Pigment icon.",
      );
    }
    if (values.has(value)) throw new Error("Option values must be unique.");
    values.add(value);
  }
  if (props.initialValue !== undefined && !values.has(props.initialValue)) {
    throw new Error("The initial value must match an option.");
  }
}

export function defaultSelectComponentProps(): SelectComponentProps {
  return {
    label: "Shape",
    initialValue: "rectangle",
    options: [
      { value: "rectangle", label: "Rectangle", icon: "rectangle" },
      { value: "frame", label: "Frame", icon: "frame" },
      { value: "text", label: "Text", icon: "text" },
    ],
  };
}
