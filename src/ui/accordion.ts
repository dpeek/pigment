import { compose, rotation, translation, type Rect } from '../core/geometry.ts';
import type { Motion, ScalarTransition } from '../core/motion.ts';
import { iconCatalog } from '../icons/index.ts';
import { themeColor } from '../theme.ts';
import type { UiLayer } from '../ui.ts';
import { createInteractionFills } from './interaction-fill.ts';
import { focusRing } from './focus-ring.ts';
import { uiMetrics } from './metrics.ts';
import { layoutSelectContent, resolveSelectSize } from './select-layout.ts';
import { fitLabel } from './text.ts';
import type { ControlLabelStyle } from './typography.ts';

export { accordionContentBounds, accordionHeaderHeight } from './accordion-layout.ts';

type AccordionOptions = {
  id: string;
  label: string;
  initiallyExpanded?: boolean;
  motion?: Motion;
  labelStyle?: ControlLabelStyle;
  onChange?(expanded: boolean): void;
};

const disclosureDurationMs = 140;

/** One independently expandable section. The host lays out the header and the controls in its content. */
export function createAccordion(parent: HTMLElement, options: AccordionOptions) {
  const heading = document.createElement('h2');
  heading.style.margin = '0';
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.id = options.id;
  trigger.textContent = options.label;
  trigger.style.cssText = 'position:absolute;box-sizing:border-box;opacity:0;pointer-events:auto;cursor:pointer;padding:0;border:0;margin:0';
  const content = document.createElement('div');
  content.id = `${options.id}-content`;
  content.setAttribute('role', 'region');
  content.setAttribute('aria-labelledby', trigger.id);
  trigger.setAttribute('aria-controls', content.id);
  heading.append(trigger);
  parent.append(heading, content);

  let bounds: Rect | undefined;
  let expanded = options.initiallyExpanded ?? false;
  const fills = createInteractionFills(options.motion);
  let visible = false;
  let affectsViewport = false;
  let progress: ScalarTransition | undefined;
  heading.hidden = content.hidden = true;
  trigger.setAttribute('aria-expanded', String(expanded));

  function expansion() {
    return progress?.value ?? Number(expanded);
  }

  function releaseProgress() {
    progress?.destroy();
    progress = undefined;
  }

  function setExpanded(next: boolean) {
    if (expanded === next) return;
    if (affectsViewport && options.motion) {
      progress ??= options.motion.scalar(Number(expanded));
      progress.to(Number(next), disclosureDurationMs);
    }
    expanded = next;
    trigger.setAttribute('aria-expanded', String(next));
    if (!next && bounds && content.contains(document.activeElement)) trigger.focus({ preventScroll: true });
    content.hidden = !bounds || !next;
    options.onChange?.(next);
  }
  const toggle = () => { if (bounds) setExpanded(!expanded); };
  trigger.addEventListener('click', toggle);
  // Make a newly focused control fully visible before its own focus/scroll handler runs.
  const revealFocusedContent = () => { if (expanded) progress?.to(1, 0); };
  content.addEventListener('focus', revealFocusedContent, true);

  return {
    trigger, content, get expanded() { return expanded; }, setExpanded,
    /** Visible fraction of the full-size body, sampled on the same frame as the chevron. */
    get expansion() { return expansion(); },
    /** The native button can be in scroll-content coordinates while the header paints in screen coordinates. */
    update(next: Rect | undefined, hitBounds = next, viewport?: Rect) {
      bounds = next;
      // A header above the viewport can still move visible content below it.
      affectsViewport = !!(next && next.width > 0 && next.height > 0 && (!viewport || (
        viewport.width > 0 && viewport.height > 0 && next.y < viewport.y + viewport.height &&
        next.x < viewport.x + viewport.width && next.x + next.width > viewport.x
      )));
      visible = !!next && affectsViewport && (!viewport || next.y + next.height > viewport.y);
      if (!visible) fills.clear();
      if (!affectsViewport) releaseProgress();
      heading.hidden = !next;
      content.hidden = !next || !expanded;
      if (hitBounds) Object.assign(trigger.style, {
        left: `${hitBounds.x}px`, top: `${hitBounds.y}px`, width: `${hitBounds.width}px`, height: `${hitBounds.height}px`,
      });
    },
    get layer(): UiLayer {
      if (!bounds || !bounds.width || !bounds.height) return { rectangles: [], labels: [], icons: [] };
      const style = resolveSelectSize(options.labelStyle);
      const { labelX, labelWidth, trailing } = layoutSelectContent(bounds, false, style);
      const cy = bounds.y + bounds.height / 2, cx = trailing.x + trailing.width / 2;
      const radians = (expansion() - 1) * Math.PI / 2;
      const tone = trigger.matches(':active') ? 'pressed' : trigger.matches(':hover') ? 'hover' : 'surface';
      const target = themeColor(tone === 'surface' ? 'field-background' : tone);
      const fill = visible ? fills.fill(options.id, tone, target) : target;
      const focus = trigger.matches(':focus-visible');
      return {
        rectangles: [{ type: 'rect', id: options.id, ...bounds, cornerRadius: uiMetrics.listItemRadius,
          fill: { type: 'solid', color: fill },
          stroke: focus ? focusRing() : undefined }],
        labels: [{ text: fitLabel(options.label, labelWidth, style.font), font: style.font, x: labelX, y: cy, color: themeColor('text') }],
        icons: [{ source: iconCatalog['chevron-down'], ...trailing, color: themeColor('text-muted'),
          transform: radians === 0 ? undefined : compose(translation(cx, cy), compose(rotation(radians), translation(-cx, -cy))) }],
      };
    },
    destroy() {
      visible = affectsViewport = false;
      releaseProgress();
      fills.clear();
      trigger.removeEventListener('click', toggle);
      content.removeEventListener('focus', revealFocusedContent, true);
      heading.remove();
      content.remove();
    },
  };
}
