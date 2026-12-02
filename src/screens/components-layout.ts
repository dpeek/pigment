import type { Rect } from '../core/geometry.ts';
import { box, column, findLayout, layout, measureLayout, row } from '../core/layout.ts';
import { appWorkspaceBounds } from '../app-layout.ts';
import { uiMetrics } from '../ui/metrics.ts';
import { layoutScrollContainer } from '../ui/scroll-container.ts';
import type { ScrollContainer } from '../ui/scroll-container.ts';

export const BUTTON_VARIANTS = ['icon', 'text', 'icon-text'] as const;
export const BUTTON_STATES = ['default', 'hover', 'pressed', 'selected', 'focus', 'disabled'] as const;
export type ButtonVariant = typeof BUTTON_VARIANTS[number];
export type ButtonExampleState = typeof BUTTON_STATES[number];
export type ButtonExample = { variant: ButtonVariant; state?: ButtonExampleState; bounds: Rect; button: Rect; label: Rect; status?: Rect };
export type ComponentsLayout = {
  heading: Rect;
  interactiveHeading: Rect;
  statesHeading: Rect;
  interactive: ButtonExample[];
  cards: { variant: ButtonVariant; bounds: Rect; heading: Rect; examples: ButtonExample[] }[];
  scroll: ScrollContainer;
  columns: number;
};

/** Text widths come from the screen's font measurement; the arrangement stays pure. */
export function layoutComponents(width: number, height: number, offset = 0,
  textWidths: Partial<Record<ButtonVariant, number>> = {}): ComponentsLayout {
  const finite = (value: number) => Number.isFinite(value) ? Math.max(0, value) : 0;
  const viewport = appWorkspaceBounds(finite(width), finite(height));
  const margin = Math.min(viewport.width / 2, viewport.width < 480 ? 16 : 28);
  const gridWidth = Math.min(960, Math.max(0, viewport.width - margin * 2));
  const padding = Math.min(16, gridWidth / 2);
  const gap = 12;
  const innerWidth = Math.max(0, gridWidth - padding * 2);
  const naturalButtonWidth = (variant: ButtonVariant) => variant === 'icon' ? uiMetrics.controlHeight
    : Math.max(uiMetrics.controlHeight, finite(textWidths[variant] ?? 0) + uiMetrics.controlPadding * 2
      + (variant === 'icon-text' ? uiMetrics.inlineIconSize + uiMetrics.contentGap : 0));
  const specimenWidth = Math.max(96, ...BUTTON_VARIANTS.map(naturalButtonWidth));
  const columns = Math.max(1, Math.min(6, Math.floor((innerWidth + gap) / (specimenWidth + gap))));
  const cellWidth = Math.max(0, (innerWidth - (columns - 1) * gap) / columns);
  const liveColumns = Math.max(1, Math.min(3, Math.floor((gridWidth + gap) / (Math.max(196, specimenWidth + 32) + gap))));
  const liveWidth = Math.max(0, (gridWidth - (liveColumns - 1) * gap) / liveColumns);
  const example = (id: string, variant: ButtonVariant, width: number) => column([
    box(`${id}-button`, { width: Math.min(width, naturalButtonWidth(variant)), height: uiMetrics.controlHeight }),
    box(`${id}-label`, { width: 'fill', height: 16 }),
  ], { id, width, height: uiMetrics.controlHeight + 26, align: 'center', gap: 10 });
  const liveRows = [];
  for (let first = 0; first < BUTTON_VARIANTS.length; first += liveColumns) {
    liveRows.push(row(BUTTON_VARIANTS.slice(first, first + liveColumns).map((variant) => column([
      box(`live-${variant}-heading`, { width: 'fill', height: 18 }),
      example(`live-${variant}`, variant, Math.max(0, liveWidth - Math.min(16, liveWidth / 2) * 2)),
    ], { id: `live-${variant}-card`, width: liveWidth, padding: Math.min(16, liveWidth / 2), gap: 16 })), { gap }));
  }
  const cards = BUTTON_VARIANTS.map((variant) => {
    const rows = [];
    for (let first = 0; first < BUTTON_STATES.length; first += columns) {
      rows.push(row(BUTTON_STATES.slice(first, first + columns).map((state) =>
        example(`state-${variant}-${state}`, variant, cellWidth)), { gap }));
    }
    return column([
      box(`card-${variant}-heading`, { width: 'fill', height: 18 }),
      column(rows, { width: 'fill', gap: 20 }),
    ], { id: `card-${variant}`, width: gridWidth, padding, gap: 16 });
  });
  const tree = column([
    box('heading', { width: 'fill', height: 28 }),
    column([
      box('interactive-heading', { width: 'fill', height: 18 }),
      column(liveRows, { width: 'fill', gap }),
    ], { width: 'fill', gap: 12 }),
    column([
      box('states-heading', { width: 'fill', height: 18 }),
      column(cards, { width: 'fill', gap }),
    ], { width: 'fill', gap: 12 }),
  ], { width: gridWidth, gap: 24 });
  const measured = measureLayout(tree);
  const scroll = layoutScrollContainer(viewport, measured.height + margin * 2, finite(offset));
  const resolved = layout(tree, { x: viewport.x + (viewport.width - gridWidth) / 2,
    y: margin - scroll.offset, width: gridWidth, height: measured.height });
  const bounds = (id: string) => findLayout(resolved, id).bounds;
  return {
    heading: bounds('heading'), interactiveHeading: bounds('interactive-heading'), statesHeading: bounds('states-heading'),
    interactive: BUTTON_VARIANTS.map((variant) => ({ variant, bounds: bounds(`live-${variant}-card`),
      button: bounds(`live-${variant}-button`), label: bounds(`live-${variant}-heading`), status: bounds(`live-${variant}-label`) })),
    cards: BUTTON_VARIANTS.map((variant) => ({ variant, bounds: bounds(`card-${variant}`), heading: bounds(`card-${variant}-heading`),
      examples: BUTTON_STATES.map((state) => ({ variant, state, bounds: bounds(`state-${variant}-${state}`),
        button: bounds(`state-${variant}-${state}-button`), label: bounds(`state-${variant}-${state}-label`) })) })),
    scroll, columns,
  };
}
