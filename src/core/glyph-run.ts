import {
  Direction,
  Face,
  Font,
  UnicodeBuffer,
  getGlyphPath,
  getGlyphPathWithVariation,
  shape,
  tag,
} from "text-shaper";
import type { Rect } from "./geometry.ts";
import type { PathCommand, VectorGraphic } from "./path.ts";
import { graphemes } from "./text-segments.ts";

type GlyphOutline = { graphic: VectorGraphic; ink: Rect };
export type PositionedGlyph = {
  glyphId: number;
  cluster: number;
  advance: number;
  missing?: string;
  ink?: Rect;
  drawing?: Rect & { graphic: VectorGraphic };
};

export type GlyphRun = {
  glyphs: PositionedGlyph[];
  advance: number;
  capHeight: number;
};

const missingGlyphInk = { x: 0.1, y: 0, width: 0.8, height: 1 };
const missingGlyphGraphic: VectorGraphic = {
  viewBox: { x: 0, y: -0.12, width: 1, height: 1.24 },
  shapes: [
    {
      stroke: { width: 0.1, cap: "round", join: "round" },
      path: [
        { type: "move", to: { x: 0.15, y: 0.05 } },
        { type: "line", to: { x: 0.85, y: 0.05 } },
        { type: "line", to: { x: 0.85, y: 0.95 } },
        { type: "line", to: { x: 0.15, y: 0.95 } },
        { type: "close" },
        { type: "move", to: { x: 0.33, y: 0.3 } },
        { type: "line", to: { x: 0.67, y: 0.7 } },
        { type: "move", to: { x: 0.67, y: 0.3 } },
        { type: "line", to: { x: 0.33, y: 0.7 } },
      ],
    },
  ],
};

function glyphOutline(
  font: Font,
  glyphId: number,
  coords?: number[],
): GlyphOutline | undefined {
  const outline = coords
    ? getGlyphPathWithVariation(font, glyphId, coords)
    : getGlyphPath(font, glyphId);
  const bounds = outline?.bounds;
  if (
    !outline ||
    !bounds ||
    bounds.xMax <= bounds.xMin ||
    bounds.yMax <= bounds.yMin
  )
    return;
  const path: PathCommand[] = [];
  let x = 0,
    y = 0,
    startX = 0,
    startY = 0;
  for (const command of outline.commands) {
    switch (command.type) {
      case "M":
        path.push({ type: "move", to: { x: command.x, y: -command.y } });
        startX = x = command.x;
        startY = y = command.y;
        break;
      case "L":
        path.push({ type: "line", to: { x: command.x, y: -command.y } });
        x = command.x;
        y = command.y;
        break;
      case "Q":
        // Exact degree elevation; the document path model intentionally stays cubic.
        path.push({
          type: "cubic",
          control1: {
            x: x + ((command.x1 - x) * 2) / 3,
            y: -(y + ((command.y1 - y) * 2) / 3),
          },
          control2: {
            x: command.x + ((command.x1 - command.x) * 2) / 3,
            y: -(command.y + ((command.y1 - command.y) * 2) / 3),
          },
          to: { x: command.x, y: -command.y },
        });
        x = command.x;
        y = command.y;
        break;
      case "C":
        path.push({
          type: "cubic",
          control1: { x: command.x1, y: -command.y1 },
          control2: { x: command.x2, y: -command.y2 },
          to: { x: command.x, y: -command.y },
        });
        x = command.x;
        y = command.y;
        break;
      case "Z":
        path.push({ type: "close" });
        x = startX;
        y = startY;
        break;
    }
  }
  // Icon viewports clip coverage. Leave space beyond the ink so the glyph's
  // outer antialias pixels survive at the smallest specimen size as well.
  const padding = font.unitsPerEm / 8;
  const ink = {
    x: bounds.xMin,
    y: -bounds.yMax,
    width: bounds.xMax - bounds.xMin,
    height: bounds.yMax - bounds.yMin,
  };
  return {
    ink,
    graphic: {
      viewBox: {
        x: ink.x - padding,
        y: ink.y - padding,
        width: ink.width + 2 * padding,
        height: ink.height + 2 * padding,
      },
      shapes: [{ path, fill: "nonzero" }],
    },
  };
}

export function createGlyphFace(font: Font, instance?: Face) {
  const outlines = new Map<number, GlyphOutline | undefined>();
  const coords = instance?.normalizedCoords;
  const missingAdvance =
    (instance?.advanceWidth(0) ?? font.advanceWidth(0)) ||
    font.unitsPerEm * 0.6;
  const cap =
    font.os2?.sCapHeight ?? font.getGlyphBounds(font.glyphIdForChar("H"))?.yMax;
  if (!cap) throw new Error("The font has no measurable cap height.");

  function supports(text: string) {
    if (/[\p{C}\p{Zl}\p{Zp}]/u.test(text)) return false;
    for (const char of text) if (!font.glyphIdForChar(char)) return false;
    return true;
  }

  function shapeLatin(text: string, start: number) {
    const buffer = new UnicodeBuffer()
      .setScript("Latn")
      .setDirection(Direction.LTR);
    if (/[\u{10000}-\u{10FFFF}]/u.test(text)) {
      // Editing uses UTF-16 offsets, while addStr counts code points.
      for (const char of text) {
        buffer.addCodepoint(char.codePointAt(0)!, start);
        start += char.length;
      }
    } else buffer.addStr(text, start);
    return shape(instance ?? font, buffer);
  }

  function* shapeParts(text: string) {
    let start = 0;
    if (!supports(text)) {
      for (const { segment, index } of graphemes.segment(text)) {
        if (supports(segment)) continue;
        if (start < index) yield shapeLatin(text.slice(start, index), start);
        yield { cluster: index, missing: segment };
        start = index + segment.length;
      }
    }
    if (start < text.length) yield shapeLatin(text.slice(start), start);
  }

  function measure(text: string, size: number) {
    let advance = 0;
    for (const part of shapeParts(text)) {
      if ("missing" in part) advance += missingAdvance;
      else {
        for (let i = 0; i < part.length; i++)
          advance += part.positions[i].xAdvance;
      }
    }
    return advance * (size / font.unitsPerEm);
  }

  function layout(text: string, size: number): GlyphRun {
    const scale = size / font.unitsPerEm;
    const capHeight = cap! * scale;
    const glyphs: PositionedGlyph[] = [];
    let penX = 0,
      penY = 0;
    for (const part of shapeParts(text)) {
      if ("missing" in part) {
        const advance = missingAdvance * scale;
        const place = (rect: Rect): Rect => ({
          x: penX * scale + rect.x * advance,
          y: rect.y * capHeight,
          width: rect.width * advance,
          height: rect.height * capHeight,
        });
        glyphs.push({
          ...part,
          glyphId: 0,
          advance,
          ink: place(missingGlyphInk),
          drawing: {
            ...place(missingGlyphGraphic.viewBox),
            graphic: missingGlyphGraphic,
          },
        });
        penX += missingAdvance;
        continue;
      }
      for (let index = 0; index < part.length; index++) {
        const { glyphId, cluster } = part.infos[index];
        const { xOffset, yOffset, xAdvance, yAdvance } = part.positions[index];
        if (!outlines.has(glyphId))
          outlines.set(glyphId, glyphOutline(font, glyphId, coords));
        const outline = outlines.get(glyphId);
        const glyph: PositionedGlyph = {
          glyphId,
          cluster,
          advance: xAdvance * scale,
        };
        if (outline) {
          const place = (rect: Rect): Rect => ({
            x: (penX + xOffset + rect.x) * scale,
            y: capHeight + (rect.y - penY - yOffset) * scale,
            width: rect.width * scale,
            height: rect.height * scale,
          });
          glyph.ink = place(outline.ink);
          glyph.drawing = {
            ...place(outline.graphic.viewBox),
            graphic: outline.graphic,
          };
        }
        glyphs.push(glyph);
        penX += xAdvance;
        penY += yAdvance;
      }
    }
    return { glyphs, advance: penX * scale, capHeight };
  }
  return { supports, measure, layout };
}

export async function loadGlyphFace(bytes: ArrayBuffer) {
  const font = await Font.loadAsync(bytes);
  const regular = createGlyphFace(font);
  const axis = font.fvar?.axes.find(
    ({ tag: axisTag }) => axisTag === tag("wght"),
  );
  const weights = new Map<number, ReturnType<typeof createGlyphFace>>();
  return {
    ...regular,
    atWeight(weight: number) {
      if (!axis) return regular;
      const resolved = Math.max(axis.minValue, Math.min(axis.maxValue, weight));
      if (resolved === axis.defaultValue) return regular;
      let face = weights.get(resolved);
      if (!face) {
        face = createGlyphFace(font, new Face(font, { wght: resolved }));
        if (weights.size >= 16) weights.delete(weights.keys().next().value!);
        weights.set(resolved, face);
      }
      return face;
    },
  };
}
