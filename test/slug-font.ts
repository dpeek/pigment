import { Font, UnicodeBuffer, shape, getGlyphPath } from 'text-shaper';
import type { PathCommand, VectorGraphic } from '../src/core/path';

export type SpecimenGlyph = { graphic: VectorGraphic; x: number; y: number; width: number; height: number };
export type FontSpecimen = { text: string; glyphs: SpecimenGlyph[]; advance: number; uniqueGlyphs: number; unitsPerEm: number };

/** Font outlines and shaping only: no Canvas2D, CSS font measurement or DOM wrapping. */
export async function loadFontSpecimen(text = 'office · A\u0308 e\u0301 · Pigment'): Promise<FontSpecimen> {
  const response = await fetch('/fonts/Inter-variable.ttf');
  if (!response.ok) throw new Error(`Unable to load bundled Inter font (${response.status})`);
  const font = Font.load(await response.arrayBuffer());
  const shaped = shape(font, new UnicodeBuffer().addStr(text));
  const sources = new Map<number, VectorGraphic | null>();
  const glyphs: SpecimenGlyph[] = [];
  let penX = 0, penY = 0;
  for (let index = 0; index < shaped.length; index++) {
    const glyphId = shaped.infos[index].glyphId;
    const position = shaped.positions[index];
    if (!sources.has(glyphId)) {
      const outline = getGlyphPath(font, glyphId);
      const bounds = outline?.bounds;
      if (!outline || !bounds || bounds.xMax <= bounds.xMin || bounds.yMax <= bounds.yMin) {
        sources.set(glyphId, null);
      } else {
        const path: PathCommand[] = [];
        let x = 0, y = 0, startX = 0, startY = 0;
        for (const command of outline.commands) {
          switch (command.type) {
            case 'M':
              path.push({ type: 'move', to: { x: command.x, y: -command.y } });
              startX = x = command.x; startY = y = command.y;
              break;
            case 'L':
              path.push({ type: 'line', to: { x: command.x, y: -command.y } });
              x = command.x; y = command.y;
              break;
            case 'Q':
              // Exact degree elevation; the document path model intentionally stays cubic.
              path.push({ type: 'cubic',
                control1: { x: x + (command.x1 - x) * 2 / 3, y: -(y + (command.y1 - y) * 2 / 3) },
                control2: { x: command.x + (command.x1 - command.x) * 2 / 3,
                  y: -(command.y + (command.y1 - command.y) * 2 / 3) },
                to: { x: command.x, y: -command.y } });
              x = command.x; y = command.y;
              break;
            case 'C':
              path.push({ type: 'cubic', control1: { x: command.x1, y: -command.y1 },
                control2: { x: command.x2, y: -command.y2 }, to: { x: command.x, y: -command.y } });
              x = command.x; y = command.y;
              break;
            case 'Z': path.push({ type: 'close' }); x = startX; y = startY; break;
          }
        }
        // Icon viewports clip coverage. Leave space beyond the ink so the glyph's
        // outer antialias pixels survive at the smallest specimen size as well.
        const padding = font.unitsPerEm / 8;
        sources.set(glyphId, {
          viewBox: { x: bounds.xMin - padding, y: -bounds.yMax - padding,
            width: bounds.xMax - bounds.xMin + padding * 2, height: bounds.yMax - bounds.yMin + padding * 2 },
          shapes: [{ path, fill: 'nonzero' }],
        });
      }
    }
    const graphic = sources.get(glyphId);
    if (graphic) glyphs.push({ graphic,
      x: penX + position.xOffset + graphic.viewBox.x,
      y: -penY - position.yOffset + graphic.viewBox.y,
      width: graphic.viewBox.width, height: graphic.viewBox.height,
    });
    penX += position.xAdvance;
    penY += position.yAdvance;
  }
  if (!glyphs.length) throw new Error('The bundled font produced no drawable glyphs.');
  return { text, glyphs, advance: penX, uniqueGlyphs: [...sources.values()].filter(Boolean).length, unitsPerEm: font.unitsPerEm };
}
