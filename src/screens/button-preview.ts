import type { Rect } from '../core/geometry.ts';
import type { Motion } from '../core/motion.ts';
import { iconCatalog } from '../icons/index.ts';
import { fontMetricsRevision, measureFontBox } from '../text-metrics.ts';
import { themeRevision } from '../theme.ts';
import type { TextLabel, UiOverlay, UiRect } from '../ui.ts';
import { measureButton, renderButton } from '../ui/button.ts';
import type { ButtonContent, ButtonState } from '../ui/button.ts';
import type { ButtonSize } from '../ui/button-size.ts';
import { metricsRevision } from '../ui/metrics.ts';
import { resolveSelectSize } from '../ui/select-layout.ts';
import { measureText } from '../ui/text.ts';
import { inspectorLabelStyle, resolveTextStyle, typographyRevision } from '../ui/typography.ts';
import { createComparisonScroller, renderComparisonGrid, setComparisonTable } from './comparison-grid.ts';
import { createButtonPreviewControls } from './button-preview-controls.ts';
import { DEFAULT_COMPARISON, DIMENSION_LABELS, VALUE_LABELS, fixedDimension, layoutButtonPreview } from './button-preview-layout.ts';
import type { ButtonComparison, ButtonExampleState, ButtonValue, ButtonVariant } from './button-preview-layout.ts';

const content = {
  icon: { icon: 'duplicate' }, text: { text: 'Duplicate' }, 'icon-text': { icon: 'duplicate', text: 'Duplicate' },
} as const satisfies Record<ButtonVariant, ButtonContent>;

const states: Record<ButtonExampleState, ButtonState> = {
  default: {}, hover: { hovered: true }, pressed: { pressed: true }, selected: { selected: true },
  focus: { focused: true }, disabled: { disabled: true },
};

function measureExamples() {
  const titleFont = resolveTextStyle('title').font;
  const variants = (size: ButtonSize) => ({
    icon: measureButton({ ...content.icon, size }), text: measureButton({ ...content.text, size }),
    'icon-text': measureButton({ ...content['icon-text'], size }),
  });
  return {
    titleFont, titleHeight: measureFontBox(titleFont).capHeight, controlHeight: resolveSelectSize(inspectorLabelStyle).height,
    buttons: { small: variants('small'), medium: variants('medium'), large: variants('large') },
    labelWidths: Object.fromEntries(Object.entries(VALUE_LABELS).map(([key, label]) => [key, measureText(label, inspectorLabelStyle.font)])) as Record<ButtonValue, number>,
  };
}

type Matrix = ReturnType<typeof layoutButtonPreview>;

function describeMatrix(table: HTMLTableElement, matrix: Matrix, comparison: ButtonComparison) {
  const fixed = fixedDimension(comparison);
  const description = `Button comparison. Columns by ${DIMENSION_LABELS[comparison.columns]}, rows by ${DIMENSION_LABELS[comparison.rows]}. ${DIMENSION_LABELS[fixed]} is ${VALUE_LABELS[comparison.fixed[fixed]]}.`;
  const cells = setComparisonTable(table, description, DIMENSION_LABELS[comparison.rows],
    matrix.rowHeaders.map(({ label }) => label), matrix.columnHeaders.map(({ label }) => label));
  for (const cell of matrix.cells) {
    cells[cell.row][cell.column].textContent = `Duplicate, ${VALUE_LABELS[cell.variant]}, ${VALUE_LABELS[cell.size]}, ${VALUE_LABELS[cell.state]}`;
  }
}

function renderMatrix(matrix: Matrix, comparison: ButtonComparison, measurements: ReturnType<typeof measureExamples>) {
  const rectangles: UiRect[] = [], labels: TextLabel[] = [], icons: UiOverlay['icons'][number][] = [];
  for (const cell of matrix.cells) {
    const id = `button-sample-${cell.variant}-${cell.state}-${cell.size}`;
    const drawing = renderButton({ id, ...content[cell.variant], size: cell.size, bounds: cell.button,
      measurement: measurements.buttons[cell.size][cell.variant] }, states[cell.state]);
    rectangles.push(...drawing.rectangles);
    labels.push(...drawing.labels); icons.push(...drawing.icons);
  }
  return renderComparisonGrid(matrix, 'Button', DIMENSION_LABELS[comparison.rows], measurements.titleFont, { rectangles, labels, icons });
}

export function createButtonPreview(surface: HTMLElement, viewportBounds: () => Rect, motion?: Motion) {
  let comparison: ButtonComparison = { ...DEFAULT_COMPARISON, fixed: { ...DEFAULT_COMPARISON.fixed } };
  let active = false;
  let measuredAt = '';
  let measurements: ReturnType<typeof measureExamples>;
  let lastLayout: Matrix | undefined;
  let drawing: { matrix: Matrix; theme: number; icon: typeof iconCatalog.duplicate; overlay: ReturnType<typeof renderMatrix> } | undefined;
  let lastKey = '';
  let described: ButtonComparison | undefined;
  const container = createComparisonScroller('button-matrix-scroll', 'Button comparison grid');
  const { element: scroller, table } = container;

  const controls = createButtonPreviewControls(surface, (axis, dimension) => {
    if (comparison[axis] === dimension) return;
    const opposite = axis === 'columns' ? 'rows' : 'columns';
    const otherDimension = comparison[opposite] === dimension ? comparison[axis] : comparison[opposite];
    changeComparison({ ...comparison, [axis]: dimension, [opposite]: otherDimension });
  }, (value) => {
    changeComparison({ ...comparison, fixed: { ...comparison.fixed, [fixedDimension(comparison)]: value } });
  }, (rect) => {
    const viewport = viewportBounds();
    scroller.scrollTop += rect.y < viewport.y ? rect.y - viewport.y - 8 : rect.y + rect.height - viewport.y - viewport.height + 8;
    currentLayout();
  }, motion);
  surface.append(scroller);
  function changeComparison(next: ButtonComparison) {
    comparison = next;
    scroller.scrollLeft = scroller.scrollTop = 0;
    lastLayout = undefined;
    currentLayout();
  }

  function currentLayout() {
    const viewport = container.viewport(viewportBounds());
    const revision = [typographyRevision(), metricsRevision(), fontMetricsRevision].join(',');
    if (revision !== measuredAt) { measurements = measureExamples(); measuredAt = revision; }
    const x = scroller.scrollLeft, y = scroller.scrollTop;
    const key = [viewport.x, viewport.y, viewport.width, viewport.height, x, y, revision, active].join(',');
    if (lastLayout && key === lastKey) return lastLayout;
    const result = layoutButtonPreview(viewport, { x, y }, comparison, measurements);
    lastLayout = result; lastKey = key;
    container.update(result.scroll, result.horizontal.maximum);
    if (active) {
      surface.dataset.scrollOffset = String(result.scroll.offset);
      if (described !== comparison) { describeMatrix(table, result, comparison); described = comparison; }
    }
    controls.update(result.controls, viewport, comparison, active);
    return result;
  }

  return {
    get scroll() { return currentLayout().scroll; },
    scrollTo(offset: number) { scroller.scrollTop = offset; currentLayout(); },
    get hasFocus() { return controls.hasFocus || document.activeElement === scroller; },
    setActive(value: boolean) {
      active = value;
      scroller.hidden = !active;
      lastKey = '';
      if (active) currentLayout();
      else if (lastLayout) controls.update(lastLayout.controls, lastLayout.viewport, comparison, false);
    },
    get overlay(): UiOverlay {
      const matrix = currentLayout();
      const theme = themeRevision();
      const icon = iconCatalog.duplicate;
      if (!drawing || drawing.matrix !== matrix || drawing.theme !== theme || drawing.icon !== icon) {
        drawing = { matrix, theme, icon, overlay: renderMatrix(matrix, comparison, measurements) };
      }
      return { ...drawing.overlay, layers: [...drawing.overlay.layers, ...controls.layers] };
    },
    destroy() { controls.destroy(); container.destroy(); },
  };
}
