export const BUTTON_COMPONENT_VERSION = 1;
export const BUTTON_LABEL_LIMIT = 160;
export const BUTTON_STYLES = ["primary", "secondary"] as const;

export type ButtonStyle = (typeof BUTTON_STYLES)[number];
export type ButtonComponentProps = {
  label: string;
  style?: ButtonStyle;
  disabled?: boolean;
};

export function validateButtonComponentProps({
  label,
  style,
}: ButtonComponentProps): void {
  if (
    !label.trim() ||
    label.length > BUTTON_LABEL_LIMIT ||
    /[\r\n]/.test(label)
  ) {
    throw new Error(
      `The Button label must be between 1 and ${BUTTON_LABEL_LIMIT} characters on one line.`,
    );
  }
  if (style !== undefined && !BUTTON_STYLES.includes(style))
    throw new Error("Select a valid Button style.");
}
