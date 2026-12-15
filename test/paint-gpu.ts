import paintShader from "../src/shaders/paint.wgsl?raw";
import {
  gradientPosition,
  gradientStops,
  samplePaint,
} from "../src/core/paint";
import type { LinearGradientPaint, SolidPaint } from "../src/core/paint";
import type { Color } from "../src/core/color";
import type { Point } from "../src/core/geometry";
import type { GpuSuite } from "./gpu-utils";

type Paint = SolidPaint | LinearGradientPaint;

const computeShader = `${paintShader}
@group(0) @binding(0) var<storage, read> inputs: array<f32>;
@group(0) @binding(1) var<storage, read_write> outputs: array<f32>;

@compute @workgroup_size(64)
fn verifyPaint(@builtin(global_invocation_id) invocation: vec3u) {
  let i = invocation.x * 14u;
  if (i >= arrayLength(&inputs)) { return; }
  let start = vec2f(inputs[i], inputs[i + 1u]);
  let end = vec2f(inputs[i + 2u], inputs[i + 3u]);
  let point = vec2f(inputs[i + 4u], inputs[i + 5u]);
  let color0 = vec4f(inputs[i + 6u], inputs[i + 7u], inputs[i + 8u], inputs[i + 9u]);
  let color1 = vec4f(inputs[i + 10u], inputs[i + 11u], inputs[i + 12u], inputs[i + 13u]);
  let color = sampleLinearGradient(point, start, end, color0, color1);
  let o = invocation.x * 5u;
  outputs[o] = gradientPosition(point, start, end);
  outputs[o + 1u] = color.r;
  outputs[o + 2u] = color.g;
  outputs[o + 3u] = color.b;
  outputs[o + 4u] = color.a;
}
`;

const red: Color = { r: 1, g: 0, b: 0, a: 1 };
const blue: Color = { r: 0, g: 0, b: 1, a: 1 };
const colors: { name: string; values: readonly [Color, Color] }[] = [
  { name: "opaque", values: [red, blue] },
  { name: "transparent red to blue", values: [{ ...red, a: 0 }, blue] },
  { name: "red to transparent blue", values: [red, { ...blue, a: 0 }] },
  {
    name: "both transparent",
    values: [
      { ...red, a: 0 },
      { ...blue, a: 0 },
    ],
  },
  {
    name: "unequal alpha",
    values: [
      { r: 0.8, g: 0.2, b: 0.4, a: 0.25 },
      { r: 0.1, g: 0.9, b: 0.3, a: 0.8 },
    ],
  },
];
const lines: { name: string; start: Point; end: Point; points: Point[] }[] = [
  {
    name: "horizontal",
    start: { x: 0, y: 0 },
    end: { x: 10, y: 0 },
    points: [
      { x: -2, y: 0 },
      { x: 0, y: 0 },
      { x: 5, y: 30 },
      { x: 10, y: 0 },
      { x: 12, y: 0 },
    ],
  },
  {
    name: "vertical",
    start: { x: 3, y: -2 },
    end: { x: 3, y: 8 },
    points: [
      { x: 3, y: -4 },
      { x: 3, y: -2 },
      { x: 20, y: 3 },
      { x: 3, y: 8 },
      { x: 3, y: 12 },
    ],
  },
  {
    name: "diagonal",
    start: { x: -2, y: 1 },
    end: { x: 4, y: 9 },
    points: [
      { x: -5, y: -3 },
      { x: -2, y: 1 },
      { x: -3, y: 8 },
      { x: 4, y: 9 },
      { x: 7, y: 13 },
    ],
  },
  {
    name: "reversed",
    start: { x: 10, y: 0 },
    end: { x: 0, y: 0 },
    points: [
      { x: -2, y: 0 },
      { x: 0, y: 0 },
      { x: 5, y: 30 },
      { x: 10, y: 0 },
      { x: 12, y: 0 },
    ],
  },
  {
    name: "coincident endpoints",
    start: { x: 2, y: 3 },
    end: { x: 2, y: 3 },
    points: [
      { x: 2, y: 3 },
      { x: 0, y: 0 },
      { x: -4, y: 7 },
      { x: 100, y: -50 },
      { x: 2.5, y: 3 },
    ],
  },
];

const cases: { name: string; paint: Paint; point: Point }[] = lines.flatMap(
  (line) =>
    colors.flatMap((pair) =>
      line.points.map((point) => ({
        name: `${line.name} / ${pair.name}`,
        paint: {
          type: "linear-gradient" as const,
          start: line.start,
          end: line.end,
          colors: pair.values,
        },
        point,
      })),
    ),
);
for (const point of [
  { x: 0, y: 0 },
  { x: -20, y: 12 },
  { x: 100, y: 100 },
]) {
  cases.push({
    name: "solid paint through degenerate gradient",
    paint: { type: "solid", color: { r: 0.3, g: 0.6, b: 0.9, a: 0.4 } },
    point,
  });
}

// Fourteen f32 inputs (56 bytes): start.xy, end.xy, point.xy, color0.rgba, color1.rgba.
const packed = new Float32Array(cases.length * 14);
cases.forEach(({ paint, point }, index) => {
  const start = paint.type === "solid" ? { x: 0, y: 0 } : paint.start;
  const end = paint.type === "solid" ? { x: 0, y: 0 } : paint.end;
  const [c0, c1] =
    paint.type === "solid"
      ? [paint.color, paint.color]
      : gradientStops(paint).map((stop) => stop.color);
  packed.set(
    [
      start.x,
      start.y,
      end.x,
      end.y,
      point.x,
      point.y,
      c0.r,
      c0.g,
      c0.b,
      c0.a,
      c1.r,
      c1.g,
      c1.b,
      c1.a,
    ],
    index * 14,
  );
});

export const paintSuite: GpuSuite = {
  name: "Gradient and solid paints",
  names: cases.map(({ name }) => name),
  shader: computeShader,
  entryPoint: "verifyPaint",
  inputs: packed,
  components: ["position", "r", "g", "b", "a"],
  reference(index) {
    const i = index * 14;
    const start = { x: packed[i], y: packed[i + 1] };
    const end = { x: packed[i + 2], y: packed[i + 3] };
    const point = { x: packed[i + 4], y: packed[i + 5] };
    const c0 = {
      r: packed[i + 6],
      g: packed[i + 7],
      b: packed[i + 8],
      a: packed[i + 9],
    };
    const c1 = {
      r: packed[i + 10],
      g: packed[i + 11],
      b: packed[i + 12],
      a: packed[i + 13],
    };
    const paint: Paint =
      cases[index].paint.type === "solid"
        ? { type: "solid", color: c0 }
        : { type: "linear-gradient", start, end, colors: [c0, c1] };
    const color = samplePaint(paint, point);
    return [
      gradientPosition(point, start, end),
      color.r,
      color.g,
      color.b,
      color.a,
    ];
  },
};
