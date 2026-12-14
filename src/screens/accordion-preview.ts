import { intersectRects, type Rect } from "../core/geometry.ts";
import type { Motion } from "../core/motion.ts";
import { fontFamilies } from "../font.ts";
import { componentPreviewContent } from "../app-layout.ts";
import { themeColor } from "../theme.ts";
import type { UiLayer, UiOverlay } from "../ui.ts";
import { accordionHeaderHeight, createAccordion } from "../ui/accordion.ts";
import {
  ACCORDION_PANEL_INSET,
  insetAccordionPanel,
  isCompactAccordionViewport,
  layoutAccordionPopover,
} from "../ui/accordion-layout.ts";
import { uiMetrics } from "../ui/metrics.ts";
import { layoutScrollContainer } from "../ui/scroll-container.ts";
import { fitLabel } from "../ui/text.ts";
import {
  resolveRoleFamily,
  resolveTextStyle,
  typographySettings,
} from "../ui/typography.ts";
import { createPreviewScroller } from "./preview-scroller.ts";

export function createAccordionPreview(
  surface: HTMLElement,
  viewportBounds: () => Rect,
  motion?: Motion,
) {
  const scroller = createPreviewScroller(
    "accordion-preview-scroll",
    "Accordion preview",
  );
  const { element } = scroller;
  const popoverHit = document.createElement("div");
  popoverHit.setAttribute("aria-hidden", "true");
  popoverHit.style.cssText = "position:absolute;pointer-events:auto";
  popoverHit.hidden = true;
  for (const type of ["pointerdown", "wheel"])
    popoverHit.addEventListener(type, (event) => event.stopPropagation());
  surface.append(element, popoverHit);
  const examples = (
    [
      {
        id: "typography",
        label: "Typography",
        icon: "case-sensitive",
        initiallyExpanded: true,
        lines: () => [
          fontFamilies[resolveRoleFamily("body")].label,
          `Base font size · ${typographySettings.baseSize}px`,
        ],
      },
      {
        id: "padding",
        label: "Padding",
        icon: "frame",
        initiallyExpanded: false,
        lines: () => [
          `Horizontal · ${uiMetrics.controlPaddingXEm}em`,
          `Vertical · ${uiMetrics.controlPaddingYEm}em`,
        ],
      },
    ] as const
  ).map(({ id, label, icon, initiallyExpanded, lines }) => {
    const accordion = createAccordion(element, {
      id: `accordion-sample-${id}`,
      label,
      icon,
      initiallyExpanded,
      motion,
      viewportWidth: () => surface.clientWidth,
    });
    const description = document.createElement("p");
    description.className = "visually-hidden";
    accordion.content.append(description);
    return { accordion, description, lines };
  });

  function current() {
    const pane = scroller.viewport(viewportBounds());
    const body = resolveTextStyle("body");
    const page = componentPreviewContent(pane);
    const width = Math.min(480, page.width);
    const headerHeight = accordionHeaderHeight();
    const compact = isCompactAccordionViewport(surface.clientWidth);
    let y = page.margin;
    const rows = examples.map(({ accordion, description, lines }) => {
      const text = lines();
      const accessible = text.join(". ");
      if (description.textContent !== accessible)
        description.textContent = accessible;
      const top = y;
      const expansion = accordion.expansion;
      const bodyHeight = expansion * (text.length * body.lineHeight + 16);
      y +=
        headerHeight +
        2 * ACCORDION_PANEL_INSET +
        (compact ? 0 : bodyHeight) +
        6;
      return { accordion, text, top, bodyHeight };
    });
    const scroll = layoutScrollContainer(
      pane,
      y + page.margin,
      element.scrollTop,
    );
    scroller.update(scroll);
    surface.dataset.scrollOffset = String(scroll.offset);

    const top = pane.y - scroll.offset;
    const layers: UiLayer[] = [];
    const scrollbar = scroller.layer();
    if (scrollbar) layers.push(scrollbar);
    popoverHit.hidden = true;
    for (const row of rows) {
      const closedHeight = headerHeight + 2 * ACCORDION_PANEL_INSET;
      const size = Math.min(width, closedHeight);
      const panel = {
        x: page.left,
        y: top + row.top,
        width: compact ? size : width,
        height: compact ? size : closedHeight + row.bodyHeight,
      };
      const popover =
        compact && row.bodyHeight > 0
          ? layoutAccordionPopover(
              panel,
              {
                x: 0,
                y: 0,
                width: surface.clientWidth,
                height: surface.clientHeight,
              },
              closedHeight + row.bodyHeight,
              276,
              "right",
            )
          : undefined;
      const bounds = { ...insetAccordionPanel(panel), height: headerHeight };
      row.accordion.update(
        bounds,
        { ...bounds, x: bounds.x - pane.x, y: bounds.y - top },
        pane,
        panel,
        popover,
      );
      layers.push({ ...row.accordion.layer, clip: popover ? undefined : pane });
      if (row.bodyHeight <= 0) continue;
      const content = insetAccordionPanel(popover ?? panel);
      const bodyTop = content.y + headerHeight;
      const clip = intersectRects(
        { ...content, y: bodyTop, height: row.bodyHeight },
        popover ?? pane,
      );
      if (!clip) continue;
      if (popover) {
        popoverHit.hidden = false;
        Object.assign(popoverHit.style, {
          left: `${popover.x}px`,
          top: `${popover.y}px`,
          width: `${popover.width}px`,
          height: `${popover.height}px`,
        });
      }
      const lines = row.text.map((text, index) => ({
        text: fitLabel(text, content.width, body.font),
        font: body.font,
        x: content.x,
        y: bodyTop + 8 + (index + 0.5) * body.lineHeight,
        color: themeColor("text"),
      }));
      layers.push({ rectangles: [], icons: [], labels: lines, clip });
    }
    const overlay: UiOverlay = {
      rectangles: [],
      icons: [],
      labels: [],
      layers,
      clip: pane,
    };
    return { overlay, scroll };
  }
  return {
    get overlay() {
      return current().overlay;
    },
    get scroll() {
      return current().scroll;
    },
    get hasFocus() {
      return element.contains(document.activeElement);
    },
    scrollTo(offset: number) {
      element.scrollTop = offset;
    },
    setActive(active: boolean) {
      element.hidden = !active;
      if (active) current();
      else {
        scroller.cancelDrag();
        popoverHit.hidden = true;
        for (const { accordion } of examples) accordion.update(undefined);
      }
    },
    destroy() {
      for (const { accordion } of examples) accordion.destroy();
      popoverHit.remove();
      scroller.destroy();
    },
  };
}
