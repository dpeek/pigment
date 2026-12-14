// Pure geometry preparation, excluding GPU packing, caches and rendering.
// Optional module path lets the same fixtures measure a preserved prior implementation.
// bun run bench:slug-strokes [path/to/slug-path.ts]
import { performance } from "node:perf_hooks";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { close, cubic, move } from "../src/icons/path-helpers.ts";

const moduleUrl = process.argv[2]
  ? pathToFileURL(resolve(process.argv[2]))
  : new URL("../src/core/slug-path.ts", import.meta.url);
const { prepareSlugGraphic } = await import(moduleUrl.href);
const count = 100;
const logicalSize = 72,
  pixelRatio = 2;
const tolerance =
  2 ** Math.floor(Math.log2((24 / (logicalSize * pixelRatio)) * 0.125));
const fixtures = Array.from({ length: count }, (_, index) => {
  const amount = (index / (count - 1)) * 12 - 6;
  return {
    viewBox: { x: 0, y: 0, width: 24, height: 24 },
    shapes: [
      {
        path: [
          move(2, 20),
          cubic(2, 1 + amount, 22, 1 - amount, 22, 20),
          close(),
        ],
        fill: "nonzero",
        stroke: { width: 0.7, cap: "round", join: "round" },
      },
    ],
  };
});

const results = [];
for (const workload of ["fill", "stroke", "fill+stroke"]) {
  // Construct all fixtures outside the measured interval, at the same fixed tolerance.
  const graphics = fixtures.map((graphic) => ({
    ...graphic,
    shapes: graphic.shapes.map((shape) => ({
      path: shape.path,
      ...(workload !== "stroke" && { fill: shape.fill }),
      ...(workload !== "fill" && { stroke: shape.stroke }),
    })),
  }));
  const batch = () => {
    let curves = 0;
    const started = performance.now();
    for (const graphic of graphics) {
      for (const path of prepareSlugGraphic(graphic, tolerance))
        curves += path.curves.length;
    }
    return { ms: performance.now() - started, curves };
  };
  const first = batch();
  for (let warmup = 0; warmup < 5; warmup++) batch();
  const samples = Array.from({ length: 20 }, batch)
    .map((sample) => sample.ms)
    .sort((a, b) => a - b);
  results.push({
    workload,
    curves: first.curves,
    firstBatchMs: +first.ms.toFixed(3),
    medianBatchMs: +samples[10].toFixed(3),
    p95BatchMs: +samples[19].toFixed(3),
  });
}
console.log(
  JSON.stringify(
    { count, logicalSize, pixelRatio, tolerance, results },
    null,
    2,
  ),
);
