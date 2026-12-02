import type { Point, Rect } from '../core/geometry.ts';
import type { IconId } from '../icons/index.ts';
import { appContentBounds } from '../app-layout.ts';
import { box, column, findLayout, layout, measureLayout, row } from '../core/layout.ts';
import { layoutScrollContainer } from '../ui/scroll-container.ts';
import { fieldFitsClip } from '../ui/numeric-field-layout.ts';
import { layoutEditorPanels, layoutTopPanelBody, measureTopPanelHeight } from './panel-layout.ts';
import { containsPoint } from './toolbar-layout.ts';
import type { ArrangementAction } from './arrangement.ts';

export const ARRANGEMENT_LABELS: Record<ArrangementAction, string> = {
  'align-left': 'Align left', 'align-center-x': 'Align horizontal centers', 'align-right': 'Align right',
  'align-top': 'Align top', 'align-center-y': 'Align vertical centers', 'align-bottom': 'Align bottom',
  'distribute-x': 'Distribute horizontal spacing', 'distribute-y': 'Distribute vertical spacing',
};
export const ARRANGEMENT_ACTIONS = Object.keys(ARRANGEMENT_LABELS) as ArrangementAction[];
const button = (action: ArrangementAction) => box(action, { width: 'fill', height: 32 });
const content = column([
  column([
    row(['align-left', 'align-center-x', 'align-right'].map((action) => button(action as ArrangementAction)), { width: 'fill', gap: 4 }),
    row(['align-top', 'align-center-y', 'align-bottom'].map((action) => button(action as ArrangementAction)), { width: 'fill', gap: 4 }),
  ], { width: 'fill', gap: 4 }),
  column([
    box('distribute-heading', { width: 'fill', height: 20 }),
    row([button('distribute-x'), button('distribute-y')], { width: 'fill', gap: 4 }),
  ], { width: 'fill', gap: 4 }),
], { width: 'fill', gap: 12 });

export type ArrangementButton = Rect & { action: ArrangementAction; icon: IconId };

/** The same content rectangles drive rendering, scrolling and pointer hit testing. */
export function layoutArrangementPanel(viewportWidth: number, viewportHeight: number, offset = 0, layerCount = 3) {
  const contentHeight = measureLayout(content).height;
  const panel = layoutEditorPanels(viewportWidth, viewportHeight, layerCount, measureTopPanelHeight(contentHeight)).detail;
  const viewport = layoutTopPanelBody(panel);
  const scroll = layoutScrollContainer(viewport, contentHeight, offset);
  const clip = { ...viewport, width: Math.max(0, viewport.width - (scroll.track ? 12 : 0)) };
  const resolved = layout(content, { ...clip, y: clip.y - scroll.offset, height: contentHeight });
  const buttons: ArrangementButton[] = ARRANGEMENT_ACTIONS.map((action) => ({ action, icon: action, ...findLayout(resolved, action).bounds }));
  return { panel, clip, scroll, buttons, heading: findLayout(resolved, 'distribute-heading').bounds };
}

export function pickArrangementButton(current: ReturnType<typeof layoutArrangementPanel>, point: Point): ArrangementButton | undefined {
  return containsPoint(current.clip, point)
    ? current.buttons.find((button) => fieldFitsClip(button, current.clip) && containsPoint(button, point)) : undefined;
}

export function layoutArrangementTooltip(viewportWidth: number, viewportHeight: number, button: Rect, contentWidth: number, hasHint: boolean): Rect {
  const content = appContentBounds(viewportWidth, viewportHeight);
  const margin = Math.min(8, content.width / 2);
  const width = Math.min(Math.max(0, content.width - margin * 2), Math.ceil(contentWidth + 16));
  const height = Math.min(hasHint ? 44 : 28, Math.max(0, viewportHeight - margin * 2));
  const x = Math.max(content.x + margin, Math.min(button.x + button.width / 2 - width / 2, content.x + content.width - margin - width));
  const y = button.y - height - 8 >= margin ? button.y - height - 8
    : Math.min(viewportHeight - margin - height, button.y + button.height + 8);
  return { x, y: Math.max(margin, y), width, height };
}
