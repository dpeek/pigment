import type { Point, Rect } from '../core/geometry.ts';
import type { IconId } from '../icons/index.ts';
import { box, column, findLayout, layout, measureLayout, row } from '../core/layout.ts';
import { layoutScrollContainer } from '../ui/scroll-container.ts';
import { fieldFitsClip } from '../ui/numeric-field-layout.ts';
import { layoutAccordionWidth } from '../ui/accordion-layout.ts';
import { layoutEditorPanels, layoutEditorPanelHeader, layoutEditorPanelBody, measureEditorPanelHeight } from './panel-layout.ts';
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
export function layoutArrangementPanel(
  viewportWidth: number, viewportHeight: number, offset = 0, layerCount = 3,
  layersExpansion: number | boolean = 1, expansion: number | boolean = 1,
) {
  const contentHeight = measureLayout(content).height;
  const openPanel = layoutEditorPanels(viewportWidth, viewportHeight, layerCount, measureEditorPanelHeight(contentHeight), layersExpansion).detail;
  const progress = Math.max(0, Math.min(1, Number(expansion)));
  const closedHeight = Math.min(openPanel.height, measureEditorPanelHeight(0, false));
  const panel = layoutAccordionWidth({ ...openPanel, height: closedHeight + (openPanel.height - closedHeight) * progress },
    viewportWidth, progress, closedHeight);
  const header = layoutEditorPanelHeader(panel);
  // Lay out controls at full size, independent of the reveal in either axis.
  const viewport = layoutEditorPanelBody(openPanel);
  const scroll = layoutScrollContainer(viewport, contentHeight, offset);
  const width = Math.max(0, viewport.width - (scroll.track ? 12 : 0));
  const body = layoutEditorPanelBody(panel);
  const clip = { ...body, width: Math.max(0, viewport.x + width - body.x) };
  const resolved = layout(content, { ...viewport, width, y: viewport.y - scroll.offset, height: contentHeight });
  const buttons: ArrangementButton[] = ARRANGEMENT_ACTIONS.map((action) => ({ action, icon: action, ...findLayout(resolved, action).bounds }));
  return { panel, header, clip, body, scroll, buttons, heading: findLayout(resolved, 'distribute-heading').bounds };
}

export function pickArrangementButton(current: ReturnType<typeof layoutArrangementPanel>, point: Point): ArrangementButton | undefined {
  return containsPoint(current.clip, point)
    ? current.buttons.find((button) => fieldFitsClip(button, current.clip) && containsPoint(button, point)) : undefined;
}
