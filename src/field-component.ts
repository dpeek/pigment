import {
  TEXT_INPUT_COMPONENT_VERSION,
  type TextInputComponentProps,
} from "./text-input-component.ts";

export const FIELD_COMPONENT_VERSION = 1;
export const FIELD_LABEL_HEIGHT = 16;
export const FIELD_LABEL_GAP = 4;
const FIELD_TEXT_INPUT_HEIGHT = 36;

export type FieldComponentProps = {
  showLabel?: boolean;
  control: {
    component: "text-input";
    version: typeof TEXT_INPUT_COMPONENT_VERSION;
    props: TextInputComponentProps;
  };
};

export function fieldShowsLabel(props: FieldComponentProps): boolean {
  return props.showLabel !== false;
}

export function fieldHeight(props: FieldComponentProps): number {
  return (
    FIELD_TEXT_INPUT_HEIGHT +
    (fieldShowsLabel(props) ? FIELD_LABEL_HEIGHT + FIELD_LABEL_GAP : 0)
  );
}
