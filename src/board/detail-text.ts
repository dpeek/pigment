import { layoutOutlineText, layoutText } from "../text-layout.ts";
import type { TextLabel } from "../ui.ts";
import type { resolveTextStyle } from "../ui/typography.ts";

/** Measure and paint wrapped artboard details in the viewer and scene inspector. */
export function layoutDetailText(
  text: string,
  style: ReturnType<typeof resolveTextStyle>,
  color: TextLabel["color"],
  x: number,
  top: number,
  maxWidth: number,
) {
  const content = {
    text,
    fontSize: style.fontSize,
    fontWeight: style.weight,
    lineHeight: style.lineHeight,
    sizing: "auto-height" as const,
    width: maxWidth,
  };
  const outline = layoutOutlineText(content);
  // Keep emoji and scripts outside the bundled face readable.
  const layout =
    outline && !outline.paragraph.missingCount
      ? outline
      : layoutText({ ...content, fontFamily: "system-sans" });
  const labels: TextLabel[] = [];
  const leading =
    style.lineHeight -
    ("paragraph" in layout ? layout.paragraph.capHeight : layout.capHeight);
  const rowHeight = Math.ceil(layout.height + leading);
  const y = top + leading / 2;
  if ("paragraph" in layout) {
    const { capHeight, maxAdvance, glyphs } = layout.paragraph;
    labels.push({
      text,
      font: style.font,
      color,
      x,
      y: y + capHeight / 2,
      glyphRun: { capHeight, glyphs, advance: maxAdvance },
    });
  } else {
    for (const run of layout.runs) {
      labels.push({
        text: run.text,
        font: layout.font,
        color,
        x: x + run.x,
        y: y + run.y,
      });
    }
  }

  return { labels, width: layout.width, height: rowHeight };
}
