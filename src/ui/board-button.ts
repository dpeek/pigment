import type { ButtonComponentProps } from "../button-component.ts";
import type { Rect } from "../core/geometry.ts";
import { themeColor } from "../theme.ts";
import { renderButton, type ButtonState } from "./button.ts";

export function renderBoardButton(
  id: string,
  bounds: Rect,
  props: ButtonComponentProps,
  appearance?: ButtonState,
) {
  const state = { ...appearance, disabled: !!props.disabled };
  const content = { id, bounds, text: props.label };
  if (props.style === "secondary" || state.disabled)
    return renderButton(content, state);

  const accent = themeColor("accent");
  const shade = (factor: number) => ({
    ...accent,
    r: accent.r * factor,
    g: accent.g * factor,
    b: accent.b * factor,
  });
  return renderButton(content, state, {
    surface: shade(0.8),
    hover: shade(0.9),
    pressed: shade(0.64),
    accent,
    text: themeColor("text"),
  });
}
