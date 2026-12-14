export const CHECKBOX_COMPONENT_VERSION = 1;
export const CHECKBOX_LABEL_LIMIT = 160;

export type CheckboxComponentProps = {
  label: string;
  initialChecked?: boolean;
  disabled?: boolean;
};

export function validateCheckboxComponentProps(
  props: CheckboxComponentProps,
): void {
  if (
    !props.label.trim() ||
    props.label.length > CHECKBOX_LABEL_LIMIT ||
    /[\r\n]/.test(props.label)
  ) {
    throw new Error(
      `The Checkbox label must be between 1 and ${CHECKBOX_LABEL_LIMIT} characters on one line.`,
    );
  }
}
