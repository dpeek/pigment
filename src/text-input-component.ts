export const TEXT_INPUT_COMPONENT_VERSION = 1;
export const TEXT_INPUT_LABEL_LIMIT = 160;
export const TEXT_INPUT_MODES = ["text", "email", "password"] as const;

export type TextInputMode = (typeof TEXT_INPUT_MODES)[number];
export type TextInputComponentProps = {
  label: string;
  placeholder?: string;
  mode?: TextInputMode;
  disabled?: boolean;
};

export function validateTextInputComponentProps({
  label,
  placeholder,
}: TextInputComponentProps): void {
  if (
    !label.trim() ||
    label.length > TEXT_INPUT_LABEL_LIMIT ||
    /[\r\n]/.test(label)
  ) {
    throw new Error(
      `The Text Input label must be between 1 and ${TEXT_INPUT_LABEL_LIMIT} characters on one line.`,
    );
  }
  if (
    placeholder &&
    (placeholder.length > TEXT_INPUT_LABEL_LIMIT || /[\r\n]/.test(placeholder))
  ) {
    throw new Error(
      `The placeholder must fit on one line and contain at most ${TEXT_INPUT_LABEL_LIMIT} characters.`,
    );
  }
}
