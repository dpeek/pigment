import type { Rect } from "../core/geometry.ts";
import { createPreviewScroller } from "../screens/preview-scroller.ts";
import { layoutDetailText } from "./detail-text.ts";
import { fontMetricsRevision } from "../text-metrics.ts";
import type { TextLabel, UiLayer, UiRect } from "../ui.ts";
import {
  layoutScrollContainer,
  scrollTrackWidth,
} from "../ui/scroll-container.ts";
import { resolveTextStyle, typographyRevision } from "../ui/typography.ts";
import { profilePath, type Profile, type Submission } from "./community.ts";

type Details = Partial<Submission> & { creator?: Profile };
const white = (a: number) => ({ r: 1, g: 1, b: 1, a });
const black = (a: number) => ({ r: 0, g: 0, b: 0, a });

/** Fade out in both directions so there is no edge across the artwork. */
function backdrop(panel: Rect, width: number, height: number): UiRect {
  const rx = Math.max(420, (panel.x + panel.width) * 1.75);
  const ry = Math.max(220, (height - panel.y) * 1.95);
  const h = Math.min(height, ry);
  return {
    type: "rect",
    id: "gallery-caption-fade",
    x: 0,
    y: height - h,
    width: Math.min(width, rx),
    height: h,
    fill: {
      type: "radial-gradient",
      start: { x: 0, y: h },
      end: { x: rx, y: h },
      secondary: { x: 0, y: h - ry },
      stops: [
        { offset: 0, color: black(0.72) },
        { offset: 0.5, color: black(0.59) },
        { offset: 0.8, color: black(0.16) },
        { offset: 1, color: black(0) },
      ],
    },
  };
}

export function layoutGalleryCaption(
  item: Details,
  width: number,
  height: number,
  status = "",
) {
  const inset = Math.min(36, Math.max(16, Math.round(width * 0.025)));
  const available = Math.max(0, Math.min(500, width - 2 * inset));
  const gutter = scrollTrackWidth + 4;
  const labels: TextLabel[] = [];
  let bottom = 0;
  let usedWidth = 0;
  function line(
    text: string | undefined,
    style: ReturnType<typeof resolveTextStyle>,
    opacity: number,
    gap: number,
  ) {
    if (!text) return;
    if (bottom) bottom += gap;
    const row = layoutDetailText(
      text,
      style,
      white(opacity),
      inset,
      bottom,
      Math.max(1, available - gutter),
    );
    labels.push(...row.labels);
    bottom += row.height;
    usedWidth = Math.max(usedWidth, row.width);
    return {
      x: 0,
      y: bottom - row.height,
      width: row.width,
      height: row.height,
    };
  }
  line(item.title, resolveTextStyle("title", width < 480 ? 3 : 5), 1, 0);
  const creatorBounds = line(
    item.creator?.username,
    resolveTextStyle("label", 2),
    0.84,
    3,
  );
  line(item.description, resolveTextStyle("body", 1), 0.93, 8);
  line(status, resolveTextStyle("label", 1), 0.9, 8);
  const visible = Math.max(0, Math.min(bottom, Math.floor(height / 2) - inset));
  const panel = {
    x: inset,
    y: Math.max(0, height - inset - visible),
    width: Math.min(available, Math.ceil(usedWidth) + gutter),
    height: visible,
  };
  for (const label of labels) label.y += panel.y;
  return {
    panel,
    labels,
    creatorBounds,
    contentHeight: bottom,
    fade: backdrop(panel, width, height),
  };
}

/** Paint in screen coordinates. Only semantics and scrolling use a native element. */
export function createGalleryCaption(
  canvas: HTMLCanvasElement,
  invalidate: () => void,
  signal: AbortSignal,
) {
  const scroll = createPreviewScroller("gallery-caption", "Artwork details");
  const region = scroll.element;
  const info = document.createElement("div");
  info.className = "visually-hidden";
  const heading = document.createElement("h1");
  const byline = document.createElement("a");
  const body = document.createElement("p");
  const feedback = document.createElement("span");
  feedback.setAttribute("role", "status");
  info.append(heading, body, feedback);
  region.append(info, byline);
  document.querySelector("#board-header")!.append(region);
  region.addEventListener("scroll", invalidate, { signal });
  signal.addEventListener("abort", scroll.destroy, { once: true });
  let cached: ReturnType<typeof layoutGalleryCaption> | undefined;
  let key = "";
  return {
    setStatus(message: string) {
      feedback.textContent = message;
      region.scrollTop = 0;
      cached = undefined;
      invalidate();
    },
    layers({ title, creator, description }: Details): UiLayer[] {
      region.hidden = !title && !creator && !description;
      if (region.hidden) return [];
      const { clientWidth, clientHeight } = canvas;
      const next = JSON.stringify([
        clientWidth,
        clientHeight,
        title,
        creator,
        description,
        typographyRevision(),
        fontMetricsRevision,
      ]);
      if (!cached || key !== next) {
        key = next;
        heading.hidden = !title;
        heading.textContent = title ?? "";
        byline.textContent = creator?.username ?? "";
        body.textContent = description ?? "";
        cached = layoutGalleryCaption(
          { title, creator, description },
          clientWidth,
          clientHeight,
          feedback.textContent,
        );
        byline.hidden = !creator;
        if (creator && cached.creatorBounds) {
          const { width, height, y } = cached.creatorBounds;
          byline.href = profilePath(creator);
          Object.assign(byline.style, {
            left: "0",
            top: y + "px",
            width: width + "px",
            height: height + "px",
          });
        }
      }
      const { panel, labels, contentHeight, fade } = cached;
      const viewport = scroll.viewport(panel);
      const range = layoutScrollContainer(
        viewport,
        contentHeight,
        region.scrollTop,
      );
      scroll.update(range);
      region.style.pointerEvents = range.maximum ? "auto" : "none";
      region.tabIndex = range.maximum ? 0 : -1;
      const bar = scroll.layer();
      return [
        { rectangles: [fade], labels: [], icons: [] },
        {
          rectangles: [],
          labels: labels.map((label) => ({
            ...label,
            y: label.y - range.offset,
          })),
          icons: [],
          clip: viewport,
        },
        ...(bar ? [bar] : []),
      ];
    },
  };
}
