import type { BundledGlyphFaces } from "./bundled-glyph-fonts.ts";
import {
  prepareGlyphParagraph,
  type GlyphParagraph,
} from "./core/glyph-paragraph.ts";
import {
  DEFAULT_TEXT_FAMILY,
  fontForFamily,
  normalizeFontWeight,
  resolveFontFamily,
  type KatagamiFamilyId,
} from "./font.ts";
import type { TextNode } from "./scene.ts";
import type { Rect } from "./core/geometry.ts";
import {
  AUTO_LINE_HEIGHT_RATIO,
  fontMetricsRevision,
  measureFontBox,
  measureTextRun,
} from "./text-metrics.ts";

export { measureTextRun };

type TextContent = Pick<
  TextNode,
  "text" | "fontSize" | "fontFamily" | "fontWeight" | "lineHeight" | "sizing"
> & { width?: number };
type TextLayout = Pick<TextNode, "text" | "fontSize"> & {
  wrapWidth?: number;
  requestedLineHeight?: number;
  font: string;
  fontRevision: number;
  capHeight: number;
  lineHeight: number;
  /** Room for the native caret above the cap edge and padding to align its first baseline. */
  inputTopInset: number;
  inputPaddingTop: number;
  width: number;
  height: number;
  lines: { baseline: number; advance: number }[];
  runs: { text: string; x: number; y: number; ink: Rect }[];
};
const layouts = new WeakMap<TextContent, TextLayout>();
let lastLayout: TextLayout | undefined;
const TEXT_TAB_SIZE = 4;
let wrapsFormValuesToWidth: boolean | undefined;

type OutlineLayout = {
  paragraph: GlyphParagraph;
  width: number;
  height: number;
  wrapWidth?: number;
};
type OutlineCache = OutlineLayout & {
  face: NonNullable<BundledGlyphFaces[KatagamiFamilyId]>;
  text: string;
  size: number;
  weight: number;
  lineHeight: number;
  prepared: ReturnType<typeof prepareGlyphParagraph>;
};
let documentFaces: BundledGlyphFaces | undefined;
const outlineLayouts = new WeakMap<TextContent, OutlineCache>();
let lastOutline: OutlineCache | undefined;

export function setDocumentTextFaces(
  faces: BundledGlyphFaces | undefined,
): void {
  documentFaces = faces;
  lastOutline = undefined;
}

export function layoutOutlineText(node: TextContent): OutlineCache | undefined {
  const family = resolveFontFamily(node.fontFamily);
  const face =
    documentFaces?.[family as KatagamiFamilyId] ??
    documentFaces?.[DEFAULT_TEXT_FAMILY];
  if (!face) return;
  const weight = normalizeFontWeight(family, node.fontWeight);
  const wrapWidth =
    node.sizing === "auto-height" || node.sizing === "fixed"
      ? node.width
      : undefined;
  const lineHeight = getTextLineHeight(node);
  const cached = outlineLayouts.get(node) ?? lastOutline;
  const matchingText =
    cached?.face === face &&
    cached.text === node.text &&
    cached.size === node.fontSize &&
    cached.weight === weight;
  if (
    matchingText &&
    cached.wrapWidth === wrapWidth &&
    cached.lineHeight === lineHeight
  ) {
    outlineLayouts.set(node, cached);
    return cached;
  }
  const prepared = matchingText
    ? cached.prepared
    : prepareGlyphParagraph(face.atWeight(weight), node.text, node.fontSize);
  const paragraph = prepared.layout(wrapWidth ?? Infinity, lineHeight);
  const result: OutlineCache = {
    face,
    prepared,
    paragraph,
    text: node.text,
    size: node.fontSize,
    weight,
    lineHeight,
    wrapWidth,
    width: Math.max(1, paragraph.maxAdvance),
    height: Math.max(1, paragraph.height),
  };
  outlineLayouts.set(node, result);
  lastOutline = result;
  return result;
}

export function getTextLineHeight(
  node: Pick<TextNode, "fontSize" | "lineHeight">,
): number {
  return node.lineHeight ?? node.fontSize * AUTO_LINE_HEIGHT_RATIO;
}

/** Native editing and the line measurement mirror use the same CSS formatting context. */
export function styleTextBox(
  element: HTMLElement,
  font: string,
  lineHeight: number,
  wrap: boolean,
): void {
  element.style.font = font;
  element.style.lineHeight = `${lineHeight}px`;
  element.style.textBoxTrim = "trim-both";
  element.style.textBoxEdge = "cap alphabetic";
  element.style.tabSize = String(TEXT_TAB_SIZE);
  element.style.whiteSpace = wrap ? "pre-wrap" : "pre";
  element.style.overflowWrap = wrap ? "anywhere" : "normal";
}

/** Some browsers serialize a hard-wrapped textarea with the exact breaks used by the editor. */
function formWrappedLines(
  text: string,
  font: string,
  lineHeight: number,
  width: number,
): string[] | undefined {
  if (wrapsFormValuesToWidth === false) return;
  const form = document.createElement("form");
  form.style.cssText =
    "position:fixed;top:0;left:0;visibility:hidden;pointer-events:none;contain:strict";
  const input = document.createElement("textarea");
  input.name = "text";
  input.wrap = "hard";
  input.rows = 1;
  input.style.cssText =
    "box-sizing:border-box;overflow:hidden;margin:0;padding:0;border:0";
  form.append(input);
  document.body.append(form);
  const value = () =>
    (new FormData(form).get("text") as string).replace(/\r\n?/g, "\n");
  try {
    if (wrapsFormValuesToWidth === undefined) {
      // The HTML wrapping algorithm may use columns instead of the actual CSS width.
      styleTextBox(input, "16px sans-serif", 20, true);
      input.style.width = "1px";
      input.value = "WW";
      wrapsFormValuesToWidth = value() === "W\nW";
    }
    if (!wrapsFormValuesToWidth) return;
    styleTextBox(input, font, lineHeight, true);
    input.style.width = `${width}px`;
    input.value = text;
    return value().split("\n");
  } finally {
    form.remove();
  }
}

/** Locate visual line boundaries for engines that only serialize column-based breaks. */
function rangeWrappedLines(
  text: string,
  font: string,
  lineHeight: number,
  width: number,
): string[] {
  const mirror = document.createElement("div");
  mirror.style.cssText =
    "position:fixed;top:0;left:0;visibility:hidden;pointer-events:none;contain:strict;margin:0;padding:0;border:0";
  mirror.style.width = `${width}px`;
  styleTextBox(mirror, font, lineHeight, true);
  const content = document.createTextNode(text);
  mirror.append(content);
  document.body.append(mirror);
  try {
    const range = document.createRange();
    const centerY = (offset: number) => {
      range.setStart(content, offset);
      range.setEnd(content, offset + 1);
      // A character following a discretionary hyphen can also return the preceding line's hyphen rect.
      const rects = range.getClientRects();
      const rect = rects[rects.length - 1] ?? range.getBoundingClientRect();
      return rect.y + rect.height / 2;
    };
    const lines: string[] = [];
    let start = 0;
    for (const paragraph of text.split("\n")) {
      const end = start + paragraph.length;
      const lastY = start < end ? centerY(end - 1) : 0;
      while (start < end) {
        const nextRow = centerY(start) + lineHeight / 2;
        if (lastY < nextRow) break;
        // Offsets on later visual lines are monotone even in bidirectional text.
        let low = start + 1,
          high = end - 1;
        while (low < high) {
          const mid = Math.floor((low + high) / 2);
          if (centerY(mid) < nextRow) low = mid + 1;
          else high = mid;
        }
        lines.push(text.slice(start, low));
        start = low;
      }
      lines.push(text.slice(start, end));
      start = end + 1;
    }
    return lines;
  } finally {
    mirror.remove();
  }
}

/** Trim only the first and last edges. Interior lines, including blank ones, retain their full advance. */
export function layoutText(node: TextContent): TextLayout {
  const wrapWidth =
    node.sizing === "auto-height" || node.sizing === "fixed"
      ? node.width
      : undefined;
  const family = resolveFontFamily(node.fontFamily);
  const font = fontForFamily(
    family,
    node.fontSize,
    normalizeFontWeight(family, node.fontWeight),
  );
  const cached = layouts.get(node) ?? lastLayout;
  if (
    cached &&
    cached.fontRevision === fontMetricsRevision &&
    cached.text === node.text &&
    cached.font === font &&
    cached.requestedLineHeight === node.lineHeight &&
    cached.wrapWidth === wrapWidth
  ) {
    layouts.set(node, cached);
    return cached;
  }
  const fontBox = measureFontBox(font, node.lineHeight);
  const { capHeight } = fontBox;
  const lineHeight = fontBox.lineHeight ?? getTextLineHeight(node);
  const metrics = measureTextRun(" ", font);
  const untrimmedBaseline =
    fontBox.untrimmedBaseline ??
    (lineHeight +
      metrics.fontBoundingBoxAscent -
      metrics.fontBoundingBoxDescent) /
      2;
  // Some engines limit native trimming to the line box when lines are tighter than the caps.
  const nativeBaseline = fontBox.trimmedBaseline ?? untrimmedBaseline;
  const inputTopInset = Math.max(
    0,
    Math.max(untrimmedBaseline, nativeBaseline) - capHeight,
  );
  const inputPaddingTop = inputTopInset + capHeight - nativeBaseline;
  const tabWidth = metrics.width * TEXT_TAB_SIZE;
  const text = node.text.replace(/\r\n?/g, "\n");
  let lines = text.split("\n");
  // Clear fits need only Canvas2D. Let CSS decide fractional boundary cases and tab stops.
  if (
    wrapWidth !== undefined &&
    lines.some(
      (line) =>
        line.length > 0 &&
        (line.includes("\t") ||
          measureTextRun(line, font).width + 1 > wrapWidth),
    )
  ) {
    // Width determines line breaks. Separate the measurement rows even when the drawn lines overlap.
    const measureHeight = Math.max(1, node.fontSize * AUTO_LINE_HEIGHT_RATIO);
    lines =
      formWrappedLines(text, font, measureHeight, wrapWidth) ??
      rangeWrappedLines(text, font, measureHeight, wrapWidth);
    if (text.includes("\u00ad")) {
      let offset = 0;
      for (const [i, line] of lines.entries()) {
        offset += line.length;
        if (text[offset] === "\n") offset++;
        else if (offset < text.length && line.endsWith("\u00ad"))
          lines[i] = line.slice(0, -1) + "\u2010";
      }
    }
  }
  const lineMetrics: TextLayout["lines"] = [];
  const runs: TextLayout["runs"] = [];
  let width = 0;
  for (const [index, line] of lines.entries()) {
    const baseline = capHeight + index * lineHeight;
    let x = 0;
    for (const [part, text] of line.split("\t").entries()) {
      if (part > 0 && tabWidth > 0)
        x = (Math.floor(x / tabWidth) + 1) * tabWidth;
      if (!text) continue;
      const metrics = measureTextRun(text, font);
      const ink = {
        x: x - metrics.actualBoundingBoxLeft,
        y: baseline - metrics.actualBoundingBoxAscent,
        width: metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight,
        height:
          metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent,
      };
      if (ink.width > 0 && ink.height > 0)
        runs.push({ text, x, y: baseline - capHeight / 2, ink });
      x += metrics.width;
    }
    lineMetrics.push({ baseline, advance: x });
    width = Math.max(width, x);
  }
  const result = {
    text: node.text,
    fontSize: node.fontSize,
    requestedLineHeight: node.lineHeight,
    wrapWidth,
    font,
    fontRevision: fontMetricsRevision,
    capHeight,
    lineHeight,
    inputTopInset,
    inputPaddingTop,
    width: Math.max(1, width),
    height: Math.max(1, capHeight + (lines.length - 1) * lineHeight),
    lines: lineMetrics,
    runs,
  };
  layouts.set(node, result);
  lastLayout = result;
  return result;
}

/** Derive only the axes owned by the layout; retain explicit box dimensions. */
export function sizeTextNode(
  node: Omit<TextNode, "width" | "height"> &
    Partial<Pick<TextNode, "width" | "height">>,
): TextNode {
  if (
    node.sizing === "fixed" &&
    node.width !== undefined &&
    node.height !== undefined
  ) {
    return { ...node, width: node.width, height: node.height };
  }
  const layout = layoutOutlineText(node) ?? layoutText(node);
  const sized = {
    ...node,
    width: layout.wrapWidth ?? layout.width,
    height:
      node.sizing === "fixed" ? (node.height ?? layout.height) : layout.height,
  };
  if ("paragraph" in layout) outlineLayouts.set(sized, layout);
  else layouts.set(sized, layout);
  return sized;
}

/** Reflow automatic dimensions after font loading while preserving unaffected scene branches. */
export function refreshTextBounds(node: TextNode): TextNode {
  if (node.sizing === "fixed") return node;
  const sized = sizeTextNode(node);
  return sized.width === node.width && sized.height === node.height
    ? node
    : sized;
}
