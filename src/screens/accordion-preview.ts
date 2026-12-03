import { intersectRects, type Rect } from '../core/geometry.ts';
import type { Motion } from '../core/motion.ts';
import { fontFamilies } from '../font.ts';
import { measureFontBox } from '../text-metrics.ts';
import { themeColor } from '../theme.ts';
import type { TextLabel, UiLayer, UiOverlay } from '../ui.ts';
import { accordionHeaderHeight, createAccordion } from '../ui/accordion.ts';
import { ACCORDION_PANEL_INSET, insetAccordionPanel } from '../ui/accordion-layout.ts';
import { uiMetrics } from '../ui/metrics.ts';
import { layoutScrollContainer } from '../ui/scroll-container.ts';
import { fitLabel } from '../ui/text.ts';
import { resolveTextStyle, typographySettings } from '../ui/typography.ts';
import { comparisonPage } from './comparison-grid-layout.ts';
import { createPreviewScroller } from './preview-scroller.ts';

export function createAccordionPreview(surface: HTMLElement, viewportBounds: () => Rect, motion?: Motion) {
  const scroller = createPreviewScroller('accordion-preview-scroll', 'Accordion preview');
  const { element } = scroller;
  surface.append(element);
  const examples = [
    { id: 'typography', label: 'Typography', initiallyExpanded: true,
      lines: () => [fontFamilies[typographySettings.bodyFamily].label, `Base font size · ${typographySettings.baseSize}px`] },
    { id: 'padding', label: 'Padding', initiallyExpanded: false,
      lines: () => [`Horizontal · ${uiMetrics.controlPaddingXEm}em`, `Vertical · ${uiMetrics.controlPaddingYEm}em`] },
  ].map(({ id, label, initiallyExpanded, lines }) => {
    const accordion = createAccordion(element, { id: `accordion-sample-${id}`, label, initiallyExpanded, motion });
    const description = document.createElement('p');
    description.className = 'visually-hidden';
    accordion.content.append(description);
    return { accordion, description, lines };
  });

  function current() {
    const pane = scroller.viewport(viewportBounds());
    const title = resolveTextStyle('title'), body = resolveTextStyle('body');
    const page = comparisonPage(pane, measureFontBox(title.font).capHeight);
    const width = Math.min(480, page.width);
    const headerHeight = accordionHeaderHeight();
    let y = page.margin + page.titleHeight + 20;
    const rows = examples.map(({ accordion, description, lines }) => {
      const text = lines();
      const accessible = text.join('. ');
      if (description.textContent !== accessible) description.textContent = accessible;
      const top = y;
      const expansion = accordion.expansion;
      const bodyHeight = expansion * (text.length * body.lineHeight + 16);
      y += headerHeight + 2 * ACCORDION_PANEL_INSET + bodyHeight + 6;
      return { accordion, text, top, expansion, bodyHeight };
    });
    const scroll = layoutScrollContainer(pane, y + page.margin, element.scrollTop);
    scroller.update(scroll);
    surface.dataset.scrollOffset = String(scroll.offset);

    const top = pane.y - scroll.offset;
    const labels: TextLabel[] = [{ text: fitLabel('Accordion', page.width, title.font), font: title.font,
      x: page.left, y: top + page.margin + page.titleHeight / 2, color: themeColor('text') }];
    const layers: UiLayer[] = [];
    for (const row of rows) {
      const panel = { x: page.left, y: top + row.top, width, height: headerHeight + row.bodyHeight + 2 * ACCORDION_PANEL_INSET };
      const bounds = { ...insetAccordionPanel(panel), height: headerHeight };
      row.accordion.update(bounds, { ...bounds, x: bounds.x - pane.x, y: bounds.y - top }, pane, panel);
      layers.push({ ...row.accordion.layer, clip: pane });
      if (row.bodyHeight <= 0) continue;
      const bodyTop = bounds.y + headerHeight;
      const clip = intersectRects({ ...bounds, y: bodyTop, height: row.bodyHeight }, pane);
      if (!clip) continue;
      const lines = row.text.map((text, index) => ({ text: fitLabel(text, bounds.width, body.font), font: body.font,
        x: bounds.x, y: bodyTop + 8 + (index + 0.5) * body.lineHeight, color: themeColor('text') }));
      layers.push({ rectangles: [], icons: [], labels: lines, clip });
    }
    const overlay: UiOverlay = { rectangles: [], icons: [], labels, layers, clip: pane };
    return { overlay, scroll };
  }
  return {
    get overlay() { return current().overlay; },
    get scroll() { return current().scroll; },
    get hasFocus() { return element.contains(document.activeElement); },
    scrollTo(offset: number) { element.scrollTop = offset; },
    setActive(active: boolean) {
      element.hidden = !active;
      if (active) current();
      else for (const { accordion } of examples) accordion.update(undefined);
    },
    destroy() {
      for (const { accordion } of examples) accordion.destroy();
      scroller.destroy();
    },
  };
}
