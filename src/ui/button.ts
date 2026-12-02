import type { Rect } from '../core/geometry.ts';
import type { Color } from '../core/color.ts';
import { iconCatalog } from '../icons/index.ts';
import type { IconId } from '../icons/index.ts';
import { themeColor } from '../theme.ts';
import type { UiOverlay } from '../ui.ts';
import { uiMetrics } from './metrics.ts';

export const BUTTON_FONT = '500 12px system-ui, sans-serif';

export type ButtonState = {
  hovered?: boolean;
  pressed?: boolean;
  focused?: boolean;
  selected?: boolean;
  disabled?: boolean;
};

export type ButtonProps = {
  id: string;
  bounds: Rect;
  icon?: IconId;
  text?: string;
  /** Width measured with BUTTON_FONT, before scaling; required for exact icon/text centering. */
  textWidth?: number;
  iconSize?: number;
  cornerRadius?: number;
  /** Fixed-size hosts can preserve content size independently of the preferred control height. */
  contentScale?: number;
};

export type ButtonColors = Record<'surface' | 'hover' | 'pressed' | 'accent' | 'text', Color>;

/** Visuals only: callers own events and supply measurements, state and semantic content. */
export function renderButton(props: ButtonProps, state: ButtonState = {}, colors: ButtonColors = {
  surface: themeColor('surface'), hover: themeColor('hover'), pressed: themeColor('pressed'),
  accent: themeColor('accent'), text: themeColor('text'),
}): UiOverlay {
  const { id, bounds } = props;
  const width = Math.max(0, bounds.width), height = Math.max(0, bounds.height);
  const scale = Math.max(0, Math.min(1, height / 12, props.contentScale ?? height / uiMetrics.controlHeight));
  const hasText = !!props.text;
  const defaultIconSize = hasText ? uiMetrics.inlineIconSize : uiMetrics.iconSize;
  const iconSize = props.icon ? Math.min(width, height, Math.max(0, props.iconSize ?? defaultIconSize * scale)) : 0;
  // Text-only buttons need no measurement for centering; the fallback also gives
  // unmeasured labels a conservative footprint when their owner cannot measure.
  const textWidth = hasText ? Math.max(0, props.textWidth ?? props.text!.length * 7) * scale : 0;
  const gap = props.icon && hasText ? uiMetrics.contentGap * scale : 0;
  const naturalWidth = iconSize + gap + textWidth;
  const fit = naturalWidth > 0 ? Math.min(1, width / naturalWidth) : 1;
  const left = bounds.x + (width - naturalWidth * fit) / 2;
  const fontSize = 12 * scale * fit;
  const foreground = state.disabled ? { ...colors.text, a: colors.text.a * 0.4 } : colors.text;
  const background = state.selected ? colors.accent : !state.disabled && state.pressed ? colors.pressed
    : !state.disabled && state.hovered ? colors.hover : colors.surface;
  return {
    rectangles: [{ type: 'rect', id, ...bounds,
      cornerRadius: props.cornerRadius ?? uiMetrics.controlRadius,
      fill: { type: 'solid', color: background },
      stroke: state.focused && !state.disabled ? { width: 2, paint: { type: 'solid', color: colors.text } } : undefined,
    }],
    icons: props.icon && iconSize > 0 ? [{ source: iconCatalog[props.icon],
      x: left, y: bounds.y + (height - iconSize * fit) / 2,
      width: iconSize * fit, height: iconSize * fit, color: foreground,
    }] : [],
    labels: hasText && fontSize > 0 ? [{ text: props.text!,
      font: fontSize === 12 ? BUTTON_FONT : `500 ${fontSize}px system-ui, sans-serif`,
      x: props.icon ? left + (iconSize + gap + textWidth / 2) * fit : bounds.x + width / 2,
      y: bounds.y + height / 2 + fontSize / 3, align: 'center', color: foreground,
    }] : [],
  };
}
