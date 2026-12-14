import type { BundledGlyphFaces } from "../bundled-glyph-fonts.ts";
import type { GlyphRun } from "../core/glyph-run.ts";
import {
  DEFAULT_TEXT_WEIGHT,
  fontFamilies,
  type KatagamiFamilyId,
} from "../font.ts";
import type { TextLabel, UiIcon, UiLayer } from "../ui.ts";
import type { ShapeLabel } from "./text.ts";

export function createLabelShaper(faces: BundledGlyphFaces): ShapeLabel {
  const stacks = new Map<string, BundledGlyphFaces[KatagamiFamilyId]>(
    Object.entries(faces).map(([family, face]) => [
      fontFamilies[family as KatagamiFamilyId].stack,
      face,
    ]),
  );
  const runs = new Map<string, GlyphRun | undefined>();
  return (text, font) => {
    if (!text) return;
    const key = text.length <= 512 ? `${font}\n${text}` : undefined;
    if (key !== undefined && runs.has(key)) return runs.get(key);
    const style = /^(?:(\d+(?:\.\d+)?) )?(\d+(?:\.\d+)?)px (.+)$/.exec(font);
    if (!style) return;
    const [, weight, size, stack] = style;
    const face = stacks.get(stack);
    const run = face
      ?.atWeight(weight ? Number(weight) : DEFAULT_TEXT_WEIGHT)
      .layout(text, Number(size));
    if (key !== undefined) {
      if (runs.size >= 512) runs.delete(runs.keys().next().value!);
      runs.set(key, run);
    }
    return run;
  };
}

export function drawGlyphLabels(
  layers: readonly UiLayer[],
  shapeLabel?: ShapeLabel,
): UiLayer[] {
  const result: UiLayer[] = [];
  for (const layer of layers) {
    const runs = layer.labels.map(
      ({ text, font, glyphRun }) => glyphRun ?? shapeLabel?.(text, font),
    );
    if (!runs.some(Boolean)) {
      result.push(layer);
      continue;
    }
    let { rectangles, tooltipTargets } = layer;
    let icons: UiIcon[] = [...layer.icons];
    let labels: TextLabel[] = [];
    function flush() {
      result.push({
        rectangles,
        icons,
        labels,
        clip: layer.clip,
        clipFrames: layer.clipFrames,
        tooltipTargets,
      });
      rectangles = [];
      icons = [];
      labels = [];
      tooltipTargets = undefined;
    }
    for (const [index, label] of layer.labels.entries()) {
      const run = runs[index];
      if (!run) {
        labels.push(label);
        continue;
      }
      if (labels.length) flush();
      const x = label.x - (label.align === "center" ? run.advance / 2 : 0);
      const y = label.y - run.capHeight / 2;
      for (const { drawing } of run.glyphs) {
        if (!drawing) continue;
        icons.push({
          source: { kind: "path", graphic: drawing.graphic },
          x: x + drawing.x,
          y: y + drawing.y,
          width: drawing.width,
          height: drawing.height,
          color: label.color,
          transform: label.transform,
        });
      }
    }
    flush();
  }
  return result;
}
