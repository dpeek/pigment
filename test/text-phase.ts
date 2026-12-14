import { loadGlyphFace, type GlyphRun } from "../src/core/glyph-run";
import { defaultFont } from "../src/font";
import { createRenderer } from "../src/renderer";
import type { TextNode } from "../src/scene";
import { layoutText } from "../src/text-layout";

const canvas = document.querySelector<HTMLCanvasElement>("#capture")!;
const status = document.getElementById("status")!;
const sample = "Him";
const size = 14;
const origin = 4;
const baseline = 15;
const phases = [0, 0.25, 0.5, 0.75, 1];
const black = { type: "solid", color: { r: 0, g: 0, b: 0, a: 1 } } as const;
const white = { type: "solid", color: { r: 1, g: 1, b: 1, a: 1 } } as const;

function interpolationError(
  reference: ImageData,
  shifted: ImageData,
  phase: number,
) {
  let max = 0;
  for (let y = 0; y < reference.height; y++) {
    for (let x = 0; x < reference.width; x++) {
      const i = 4 * (y * reference.width + x);
      const previous = x ? reference.data[i - 4] : 0;
      const predicted = (1 - phase) * reference.data[i] + phase * previous;
      max = Math.max(max, Math.abs(Math.round(predicted) - shifted.data[i]));
    }
  }
  return max;
}

async function compare(ratio: number, run: GlyphRun) {
  const errors: string[] = [];
  const renderer = await createRenderer(
    canvas,
    (error) => errors.push(error.message),
    { pixelRatio: ratio, pathBackend: "slug-direct" },
  );
  const section = document.createElement("section");
  const heading = document.createElement("h2");
  heading.textContent = `${ratio}× backing resolution`;
  const table = document.createElement("table");
  const header = table.createTHead().insertRow();
  for (const label of ["Origin shift", ...phases.map((p) => `+${p} px`)]) {
    header.appendChild(document.createElement("th")).textContent = label;
  }
  section.append(heading, table);
  const body = table.createTBody();
  const node: TextNode = {
    type: "text",
    id: "sample",
    text: sample,
    fontSize: size,
    fill: white,
    sizing: "auto-width",
    x: origin,
    y: 0,
    width: run.advance,
    height: run.capHeight,
  };
  const browser = layoutText(node);
  const glyphRuns = new Map([[node.id, run]]);
  const reader = new OffscreenCanvas(
    canvas.clientWidth * ratio,
    canvas.clientHeight * ratio,
  ).getContext("2d", { willReadFrequently: true })!;
  const iStem = run.glyphs[1].ink!;
  let filterError = 0;
  try {
    for (const vector of [true, false]) {
      const row = body.insertRow();
      const name = vector ? "Slug" : "Browser mask";
      row.appendChild(document.createElement("th")).textContent = name;
      node.y = baseline - (vector ? run.capHeight : browser.capHeight);
      let first: ImageData | undefined;
      for (const phase of phases) {
        node.x = origin + phase / ratio;
        renderer.render(
          { background: black, children: [node] },
          undefined,
          undefined,
          vector ? glyphRuns : undefined,
        );
        reader.drawImage(canvas, 0, 0);
        const pixels = reader.getImageData(0, 0, canvas.width, canvas.height);
        first ??= pixels;
        const error = interpolationError(first, pixels, phase);
        if (phase === 1 && error > 1)
          throw new Error(
            `${name}: integer translation changed coverage by ${error}/255.`,
          );
        if (!vector) filterError = Math.max(filterError, error);
        const stemX = (node.x + iStem.x) * ratio;
        const scanY = (baseline - 3) * ratio;
        let peak = 0;
        for (
          let x = Math.floor(stemX);
          x < Math.ceil(stemX + iStem.width * ratio);
          x++
        ) {
          peak = Math.max(peak, pixels.data[4 * (scanY * pixels.width + x)]);
        }
        if (!peak) throw new Error(`${name}: missing stem in captured frame.`);
        const crop = document.createElement("canvas");
        crop.width = pixels.width;
        crop.height = pixels.height;
        crop.getContext("2d")!.putImageData(pixels, 0, 0);
        row.insertCell().append(crop, String(peak));
      }
    }
    await renderer.whenIdle();
    if (errors.length) throw new Error(errors.join("\n"));
    const result = document.createElement("p");
    result.textContent = `Interpolating the zero-offset browser mask predicts every measured pixel to within ${filterError}/255. Both paths reproduce the original one pixel to the right within 1/255.`;
    section.append(result);
    document.querySelector("main")!.append(section);
  } finally {
    renderer.destroy();
  }
}

async function verify() {
  const [fonts, response] = await Promise.all([
    document.fonts.load(defaultFont(size, 400), sample),
    fetch(`${import.meta.env.BASE_URL}fonts/pigment-sans-latin.woff2`),
  ]);
  if (!fonts.length || !response.ok)
    throw new Error("The bundled Pigment Sans face is required.");
  const face = await loadGlyphFace(await response.arrayBuffer());
  const run = face.layout(sample, size);
  if (!run) throw new Error("Missing specimen glyphs.");
  for (const ratio of [1, 2]) await compare(ratio, run);
  status.textContent = "Capture complete.";
}

verify().catch((error) => {
  status.textContent = String(error);
});
