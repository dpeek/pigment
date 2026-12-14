import { componentPreviewContent } from "../app-layout.ts";
import type { Rect } from "../core/geometry.ts";
import { fontFamilies } from "../font.ts";
import { fontMetricsRevision, measureFontBox } from "../text-metrics.ts";
import { themeColor } from "../theme.ts";
import type { TextLabel, UiOverlay, UiRect } from "../ui.ts";
import { layoutScrollContainer } from "../ui/scroll-container.ts";
import type { ScrollContainer } from "../ui/scroll-container.ts";
import { fitLabel, measureText, uiLabelMetricsRevision } from "../ui/text.ts";
import {
  inspectorLabelStyle,
  resolveRoleFamily,
  resolveTextStyle,
  typographyRevision,
} from "../ui/typography.ts";
import type { TextRole } from "../ui/typography.ts";
import { createPreviewScroller } from "./preview-scroller.ts";

type Specimen = { role: TextRole; name: string; sample: string };

export const typographySpecimens = [
  { role: "title", name: "Title", sample: "Document properties" },
  {
    role: "body",
    name: "Body",
    sample:
      "Select a layer on the canvas.\nAdjust its appearance in the inspector.",
  },
  { role: "label", name: "Label", sample: "Duplicate layer" },
  { role: "caption", name: "Caption", sample: "3 layers selected" },
  { role: "code", name: "Code", sample: "const opacity = 0.75;" },
] as const satisfies readonly Specimen[];

function specimenMetrics(role: TextRole): string[] {
  const { fontSize, weight, lineHeight } = resolveTextStyle(role);
  return [
    fontFamilies[resolveRoleFamily(role)].label,
    `Size ${fontSize} px`,
    `Weight ${weight}`,
    `Line height ${lineHeight} px`,
  ];
}

export function describeTypographySpecimen({
  role,
  name,
  sample,
}: Specimen): string {
  return `${name}. ${specimenMetrics(role).join(", ")}. ${sample.replaceAll("\n", " ")}`;
}

/** Keep short units together, including each size/weight/leading annotation. */
function wrap(
  parts: readonly string[],
  separator: string,
  width: number,
  font: string,
): string[] {
  const lines: string[] = [];
  let line = "";
  for (const part of parts) {
    const joined = line + separator + part;
    if (line && measureText(joined, font) <= width) line = joined;
    else {
      if (line) lines.push(line);
      line = fitLabel(part, width, font);
    }
  }
  if (line) lines.push(line);
  return lines;
}

function measurePreview(width: number) {
  const labels: TextLabel[] = [];
  const rectangles: UiRect[] = [];
  const {
    margin,
    width: cardWidth,
    left,
  } = componentPreviewContent({ x: 0, width });
  const padding = Math.min(16, cardWidth / 6);
  const innerWidth = cardWidth - padding * 2;
  const x = left + padding;
  const muted = themeColor("text-muted"),
    text = themeColor("text");
  const { font: inspectorLabelFont } = inspectorLabelStyle;
  const chromeCap = measureFontBox(inspectorLabelFont).capHeight;
  let y = margin;

  for (const { role, name, sample } of typographySpecimens) {
    const top = y;
    y += padding;
    const roleLabel = fitLabel(name, innerWidth, inspectorLabelFont);
    if (roleLabel)
      labels.push({
        text: roleLabel,
        font: inspectorLabelFont,
        x,
        y: y + chromeCap / 2,
        color: muted,
      });
    y += chromeCap + 12;

    const { font, lineHeight } = resolveTextStyle(role);
    const cap = measureFontBox(font).capHeight;
    const lines = sample
      .split("\n")
      .flatMap((paragraph) =>
        wrap(paragraph.split(" "), " ", innerWidth, font),
      );
    for (const [index, line] of lines.entries()) {
      labels.push({
        text: line,
        font,
        x,
        y: y + cap / 2 + index * lineHeight,
        color: text,
      });
    }
    y += Math.max(0, lines.length - 1) * lineHeight + cap + 14;
    const metrics = wrap(
      specimenMetrics(role),
      " · ",
      innerWidth,
      inspectorLabelFont,
    );
    for (const [index, line] of metrics.entries()) {
      labels.push({
        text: line,
        font: inspectorLabelFont,
        x,
        y: y + chromeCap / 2 + index * 16,
        color: muted,
      });
    }
    y += Math.max(0, metrics.length - 1) * 16 + chromeCap + padding;
    rectangles.push({
      type: "rect",
      id: `typography-${role}`,
      x: left,
      y: top,
      width: cardWidth,
      height: y - top,
      cornerRadius: 10,
      fill: { type: "solid", color: themeColor("surface") },
    });
    y += 12;
  }
  return { rectangles, labels, height: y - 12 + margin };
}

let cached:
  | {
      width: number;
      type: number;
      fonts: number;
      uiLabels: number;
      content: ReturnType<typeof measurePreview>;
    }
  | undefined;

export function renderTypographyPreview(
  viewport: Rect,
  offset: number,
): { overlay: UiOverlay; scroll: ScrollContainer } {
  if (viewport.width <= 0 || viewport.height <= 0) {
    return {
      overlay: { rectangles: [], labels: [], icons: [], clip: viewport },
      scroll: layoutScrollContainer(viewport, 0, 0),
    };
  }
  const type = typographyRevision();
  if (
    !cached ||
    cached.width !== viewport.width ||
    cached.type !== type ||
    cached.fonts !== fontMetricsRevision ||
    cached.uiLabels !== uiLabelMetricsRevision
  ) {
    cached = {
      width: viewport.width,
      type,
      fonts: fontMetricsRevision,
      uiLabels: uiLabelMetricsRevision,
      content: measurePreview(viewport.width),
    };
  }
  const content = cached.content;
  const scroll = layoutScrollContainer(
    viewport,
    content.height,
    Number.isFinite(offset) ? offset : 0,
  );
  const top = viewport.y - scroll.offset;
  const rectangles = content.rectangles.map((rect) => ({
    ...rect,
    x: rect.x + viewport.x,
    y: rect.y + top,
  }));
  const labels = content.labels.map((label) => ({
    ...label,
    x: label.x + viewport.x,
    y: label.y + top,
  }));
  return { scroll, overlay: { rectangles, labels, icons: [], clip: viewport } };
}

export function createTypographyPreview(
  surface: HTMLElement,
  viewportBounds: () => Rect,
) {
  const scroller = createPreviewScroller(
    "typography-preview-scroll",
    "Typography preview",
    { scrollbarId: "typography-scrollbar" },
  );
  const { element } = scroller;
  const section = document.createElement("section");
  section.className = "visually-hidden";
  section.setAttribute("aria-label", "Typography specimens");
  const descriptions = typographySpecimens.map(() =>
    document.createElement("p"),
  );
  section.append(...descriptions);
  element.append(section);
  surface.append(element);
  let describedAt = -1;

  function current() {
    const revision = typographyRevision();
    if (revision !== describedAt) {
      typographySpecimens.forEach((specimen, index) => {
        descriptions[index].textContent = describeTypographySpecimen(specimen);
      });
      describedAt = revision;
    }
    const result = renderTypographyPreview(
      scroller.viewport(viewportBounds()),
      element.scrollTop,
    );
    scroller.update(result.scroll);
    surface.dataset.scrollOffset = String(result.scroll.offset);
    return result;
  }
  return {
    get overlay() {
      const { overlay } = current();
      const scrollbar = scroller.layer();
      return { ...overlay, layers: scrollbar ? [scrollbar] : [] };
    },
    get scroll() {
      return current().scroll;
    },
    get hasFocus() {
      return document.activeElement === element;
    },
    scrollTo(value: number) {
      element.scrollTop = value;
      current();
    },
    setActive(active: boolean) {
      element.hidden = !active;
      if (active) {
        delete surface.dataset.columns;
        current();
      } else scroller.cancelDrag();
    },
    destroy() {
      scroller.destroy();
    },
  };
}
