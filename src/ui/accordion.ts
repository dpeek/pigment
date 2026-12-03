import { compose, rotation, translation, type Rect } from '../core/geometry.ts';
import type { Motion, ScalarTransition } from '../core/motion.ts';
import { iconCatalog, type IconId } from '../icons/index.ts';
import { themeColor } from '../theme.ts';
import type { UiLayer, UiRect } from '../ui.ts';
import { createInteractionFills } from './interaction-fill.ts';
import { focusRing } from './focus-ring.ts';
import { ACCORDION_CONTENT_RADIUS, ACCORDION_PANEL_RADIUS, isCompactAccordionViewport } from './accordion-layout.ts';
import { layoutListRowContent, resolveListRowSize } from './list-row-layout.ts';
import { fitLabel } from './text.ts';
import type { ControlLabelStyle } from './typography.ts';

export { accordionHeaderHeight } from './accordion-layout.ts';

type AccordionOptions = {
  id: string;
  label: string;
  icon: IconId;
  initiallyExpanded?: boolean;
  viewportWidth?: () => number;
  motion?: Motion;
  labelStyle?: ControlLabelStyle;
  /** Stable surface identity for hosts that previously painted their own panel. */
  surfaceId?: string;
  shadow?: UiRect['shadow'];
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
  let panel: Rect | undefined;
  const expanded = { wide: options.initiallyExpanded ?? false, compact: false };
  let mode: 'compact' | 'wide' = 'wide';
  const fills = createInteractionFills(options.motion);
  let visible = false;
  let affectsViewport = false;
  let progress: ScalarTransition | undefined;
  heading.hidden = content.hidden = true;
  syncViewport();
  trigger.setAttribute('aria-expanded', String(expanded[mode]));

  function expansion() {
    syncViewport();
    return progress?.value ?? Number(expanded[mode]);
  }

  function releaseProgress() {
    progress?.destroy();
    progress = undefined;
  }

  function syncDisclosure(notify: boolean) {
    const next = expanded[mode];
    trigger.setAttribute('aria-expanded', String(next));
    if (!next && bounds && content.contains(document.activeElement)) trigger.focus({ preventScroll: true });
    content.hidden = !bounds || !next;
    if (notify) options.onChange?.(next);
  }

  function syncViewport() {
    const width = options.viewportWidth?.();
    if (!width) return; // Hidden screens have no measured viewport.
    const nextMode = isCompactAccordionViewport(width) ? 'compact' : 'wide';
    if (mode === nextMode) return;
    const wasExpanded = expanded[mode];
    mode = nextMode;
    releaseProgress();
    syncDisclosure(!!bounds && wasExpanded !== expanded[mode]);
  }

  function setExpanded(next: boolean) {
    syncViewport();
    if (expanded[mode] === next) return;
    if (affectsViewport && options.motion) {
      progress ??= options.motion.scalar(Number(expanded[mode]));
      progress.to(Number(next), disclosureDurationMs);
    }
    expanded[mode] = next;
    syncDisclosure(true);
  }
  const toggle = () => { syncViewport(); if (bounds) setExpanded(!expanded[mode]); };
  trigger.addEventListener('click', toggle);
  // Make a newly focused control fully visible before its own focus/scroll handler runs.
  const revealFocusedContent = () => { if (expanded[mode]) progress?.to(1, 0); };
  content.addEventListener('focus', revealFocusedContent, true);

  return {
    trigger, content, get expanded() { syncViewport(); return expanded[mode]; }, setExpanded,
    /** One motion sample drives the panel dimensions and its header. */
    get expansion() { return expansion(); },
    /** The native button can be in scroll-content coordinates while the header paints in screen coordinates. */
    update(next: Rect | undefined, hitBounds = next, viewport?: Rect, panelBounds = next) {
      syncViewport();
      bounds = next;
      panel = panelBounds;
      // A header above the viewport can still move visible content below it.
      affectsViewport = !!(next && next.width > 0 && next.height > 0 && (!viewport || (
        viewport.width > 0 && viewport.height > 0 && next.y < viewport.y + viewport.height &&
        next.x < viewport.x + viewport.width && next.x + next.width > viewport.x
      )));
      visible = !!next && affectsViewport && (!viewport || next.y + next.height > viewport.y);
      if (!visible) fills.clear();
      if (!affectsViewport) releaseProgress();
      heading.hidden = !next;
      content.hidden = !next || !expanded[mode];
      if (hitBounds) Object.assign(trigger.style, {
        left: `${hitBounds.x}px`, top: `${hitBounds.y}px`, width: `${hitBounds.width}px`, height: `${hitBounds.height}px`,
      });
    },
    get layer(): UiLayer {
      const fraction = expansion();
      if (!bounds || !panel || bounds.width <= 0 || bounds.height <= 0) return { rectangles: [], labels: [], icons: [] };
      const compact = mode === 'compact';
      const style = resolveListRowSize(options.labelStyle);
      const { leading, labelX, labelWidth, trailing } = layoutListRowContent(bounds, { leading: true, trailing: !compact }, style);
      // Center the icon on its square button, then move it into the expanded header's normal inset.
      const centeredX = bounds.x + (Math.min(bounds.width, bounds.height) - leading.width) / 2;
      const shift = compact ? (centeredX - leading.x) * (1 - fraction) : 0;
      const cy = bounds.y + bounds.height / 2, cx = trailing.x + trailing.width / 2;
      const radians = (fraction - 1) * Math.PI / 2;
      const tone = trigger.matches(':active') ? 'pressed' : trigger.matches(':hover') ? 'hover' : 'surface';
      const surface = themeColor('surface');
      const target = tone === 'surface' ? { ...surface, a: 0 } : themeColor(tone);
      const fill = visible ? fills.fill(options.id, tone, target) : target;
      const textColor = themeColor('text');
      const focus = trigger.matches(':focus-visible');
      const headerRadius = Math.max(0, Math.min(ACCORDION_CONTENT_RADIUS, bounds.width / 2, bounds.height / 2));
      return {
        rectangles: [{ type: 'rect', id: options.surfaceId ?? options.id, ...panel,
          cornerRadius: Math.max(0, Math.min(ACCORDION_PANEL_RADIUS, panel.width / 2, panel.height / 2)),
          fill: { type: 'solid', color: surface }, shadow: options.shadow },
        { type: 'rect', id: `${options.id}-header`, ...bounds,
          cornerRadius: headerRadius,
          fill: { type: 'solid', color: fill } },
        ...focus ? [{ type: 'rect' as const, id: `${options.id}-focus`, ...bounds,
          cornerRadius: headerRadius, stroke: focusRing() }] : []],
        labels: compact && fraction === 0 ? [] : [{ text: fitLabel(options.label, labelWidth - shift, style.font),
          font: style.font, x: labelX + shift, y: cy,
          color: compact ? { ...textColor, a: textColor.a * fraction } : textColor }],
        icons: [
          { source: iconCatalog[options.icon], ...leading, x: leading.x + shift, color: textColor },
          ...compact ? [] : [{ source: iconCatalog['chevron-down'], ...trailing, color: themeColor('text-muted'),
            transform: radians === 0 ? undefined : compose(translation(cx, cy), compose(rotation(radians), translation(-cx, -cy))) }],
        ],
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
