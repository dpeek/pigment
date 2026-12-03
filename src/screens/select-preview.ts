import type { Motion } from '../core/motion.ts';
import type { Rect } from '../core/geometry.ts';
import { fontMetricsRevision, measureFontBox } from '../text-metrics.ts';
import { themeRevision } from '../theme.ts';
import { metricsRevision } from '../ui/metrics.ts';
import { scrollToReveal } from '../ui/scroll-container.ts';
import { measureSelectWidth } from '../ui/select.ts';
import { resolveSelectSize } from '../ui/select-layout.ts';
import { measureText } from '../ui/text.ts';
import { inspectorLabelStyle, resolveTextStyle, typographyRevision } from '../ui/typography.ts';
import { createComparisonScroller, renderComparisonGrid, setComparisonTable } from './comparison-grid.ts';
import { createSelectPreviewFields, SELECT_PREVIEW_OPTIONS } from './select-preview-fields.ts';
import { layoutSelectPreview, SELECT_PREVIEW_LABELS, SELECT_PREVIEW_STATES, SELECT_PREVIEW_VARIANTS } from './select-preview-layout.ts';
import type { SelectPreviewLayout } from './select-preview-layout.ts';

const rows = SELECT_PREVIEW_STATES.map((state) => SELECT_PREVIEW_LABELS[state]);
const columns = SELECT_PREVIEW_VARIANTS.map((variant) => SELECT_PREVIEW_LABELS[variant]);

function measureSelectPreview() {
  const titleFont = resolveTextStyle('title').font;
  const labelFont = inspectorLabelStyle.font;
  const style = resolveSelectSize();
  const widest = Math.max(...SELECT_PREVIEW_OPTIONS.map((option) => measureSelectWidth(option, style)));
  return {
    titleFont, titleHeight: measureFontBox(titleFont).capHeight,
    rowLabelWidth: Math.max(...rows.map((label) => measureText(label, labelFont))),
    columnLabelWidth: Math.max(...columns.map((label) => measureText(label, labelFont))),
    specimen: { width: widest, height: style.height },
  };
}

export function createSelectPreview(surface: HTMLElement, viewportBounds: () => Rect, motion?: Motion) {
  const container = createComparisonScroller('select-matrix-scroll', 'Select comparison grid');
  const { element: scroller, table } = container;
  const cells = setComparisonTable(table, 'Select comparison. Columns show content variants and rows show field states.',
    'State', rows, columns);
  const fields = createSelectPreviewFields(surface, reveal, (state, variant) =>
    cells[SELECT_PREVIEW_STATES.indexOf(state)][SELECT_PREVIEW_VARIANTS.indexOf(variant)], motion);
  surface.append(scroller);

  let active = false;
  let measuredAt = '';
  let measurements: ReturnType<typeof measureSelectPreview>;
  let lastKey = '', matrix: SelectPreviewLayout | undefined;
  let frame: { matrix: SelectPreviewLayout; theme: number; overlay: ReturnType<typeof renderComparisonGrid> } | undefined;

  function reveal(field: Rect, clip: Rect) {
    if (!active || !matrix) return;
    const { viewport, horizontal, scroll } = matrix;
    const x = clip.width > 0 ? clip : viewport;
    const y = clip.height > 0 ? clip : viewport;
    scroller.scrollLeft = Math.max(0, Math.min(horizontal.maximum,
      scrollToReveal(horizontal.offset, horizontal.offset + field.x - x.x, field.width, x.width)));
    scroller.scrollTop = Math.max(0, Math.min(scroll.maximum,
      scrollToReveal(scroll.offset, scroll.offset + field.y - y.y, field.height, y.height)));
    currentLayout();
  }

  function currentLayout() {
    const viewport = container.viewport(viewportBounds());
    const revision = [typographyRevision(), metricsRevision(), fontMetricsRevision].join(',');
    const x = scroller.scrollLeft, y = scroller.scrollTop;
    const key = [viewport.x, viewport.y, viewport.width, viewport.height, x, y, revision, active].join(',');
    if (matrix && lastKey === key) return matrix;
    if (measuredAt !== revision) { measurements = measureSelectPreview(); measuredAt = revision; }
    const next = layoutSelectPreview(viewport, { x, y }, measurements);
    matrix = next; lastKey = key;
    container.update(next.scroll, next.horizontal.maximum);
    fields.update(next.cells, viewport, next.bodyClip, active);
    if (active) surface.dataset.scrollOffset = String(next.scroll.offset);
    return next;
  }

  return {
    get scroll() { return currentLayout().scroll; },
    scrollTo(offset: number) { scroller.scrollTop = offset; currentLayout(); },
    get hasFocus() { return fields.hasFocus || document.activeElement === scroller; },
    setActive(value: boolean) {
      active = value;
      scroller.hidden = !active;
      lastKey = '';
      if (active) currentLayout();
      else if (matrix) fields.update(matrix.cells, matrix.viewport, matrix.bodyClip, false);
    },
    get overlay() {
      const current = currentLayout(), theme = themeRevision();
      if (!frame || frame.matrix !== current || frame.theme !== theme) {
        frame = { matrix: current, theme, overlay: renderComparisonGrid(current, 'Select', 'State', measurements.titleFont) };
      }
      return { ...frame.overlay, layers: [...frame.overlay.layers, ...fields.layers] };
    },
    destroy() { fields.destroy(); container.destroy(); },
  };
}
