import shapesShader from "../src/shaders/shapes.wgsl?raw";
import strokeShader from "../src/shaders/stroke.wgsl?raw";
import { roundedRectDistance } from "../src/core/shapes";
import {
  compositeStroke,
  insetRoundedRectDistance,
  roundedRectCoverages,
} from "../src/core/stroke";
import type { PremultipliedColor } from "../src/core/color";
import type { GpuSuite } from "./gpu-utils";

const computeShader = `${shapesShader}\n${strokeShader}
@group(0) @binding(0) var<storage, read> inputs: array<f32>;
@group(0) @binding(1) var<storage, read_write> outputs: array<f32>;

@compute @workgroup_size(64)
fn verifyStrokes(@builtin(global_invocation_id) invocation: vec3u) {
  let i = invocation.x * 16u;
  if (i >= arrayLength(&inputs)) { return; }
  let point = vec2f(inputs[i], inputs[i + 1u]);
  let size = vec2f(inputs[i + 2u], inputs[i + 3u]);
  let radius = inputs[i + 4u];
  let width = inputs[i + 5u];
  let outerDistance = roundedRectDistance(point, size, radius);
  let innerDistance = insetRoundedRectDistance(point, size, radius, width);
  let coverage = roundedRectCoverages(
    size, width, outerDistance, innerDistance, inputs[i + 6u], inputs[i + 7u],
  );
  let fill = vec4f(inputs[i + 8u], inputs[i + 9u], inputs[i + 10u], inputs[i + 11u]);
  let stroke = vec4f(inputs[i + 12u], inputs[i + 13u], inputs[i + 14u], inputs[i + 15u]);
  let color = compositeStroke(fill, stroke, coverage.x, coverage.y);
  let o = invocation.x * 8u;
  outputs[o] = innerDistance;
  outputs[o + 1u] = coverage.x;
  outputs[o + 2u] = coverage.y;
  outputs[o + 3u] = coverage.z;
  outputs[o + 4u] = color.r;
  outputs[o + 5u] = color.g;
  outputs[o + 6u] = color.b;
  outputs[o + 7u] = color.a;
}
`;

type GeometryCase = {
  name: string;
  point: [number, number];
  size?: [number, number];
  radius?: number;
  width?: number;
  pixelWidths?: [number, number];
};

const geometry: GeometryCase[] = [
  { name: "interior", point: [40, 20] },
  { name: "outer straight boundary", point: [0, 20] },
  { name: "outside fringe", point: [-0.25, 20] },
  { name: "stroke band", point: [1.5, 20] },
  { name: "inner straight boundary", point: [3, 20] },
  { name: "inner fringe", point: [3.25, 20] },
  { name: "outer circular arc", point: [2, 4] },
  { name: "inner circular arc", point: [4.4, 5.8] },
  { name: "corner cutout", point: [0, 0] },
  { name: "opposite inner corner", point: [76, 34] },
  { name: "zero stroke width", point: [0, 20], width: 0 },
  { name: "negative stroke width", point: [0.25, 20], width: -4 },
  {
    name: "fractional stroke and unequal pixel widths",
    point: [0.25, 20],
    width: 0.25,
    pixelWidths: [0.5, 2],
  },
  { name: "square inner corner", point: [3, 3], radius: 0 },
  {
    name: "stroke wider than corner radius",
    point: [6, 6],
    radius: 2,
    width: 6,
  },
  { name: "clamped corner radius", point: [10, 5], radius: 100, width: 5 },
  { name: "stroke consumes interior exactly", point: [40, 20], width: 20 },
  { name: "stroke exceeds shorter side", point: [40, 20], width: 50 },
  {
    name: "circle inner boundary",
    point: [10, 4],
    size: [20, 20],
    radius: 10,
    width: 4,
  },
  {
    name: "fractional dimensions",
    point: [1.1, 0.8],
    size: [7.3, 3.9],
    radius: 1.1,
    width: 0.37,
    pixelWidths: [2, 0.5],
  },
  { name: "empty width", point: [0, 20], size: [0, 40] },
  { name: "empty height", point: [40, 0], size: [80, 0] },
  { name: "empty point", point: [0, 0], size: [0, 0] },
  {
    name: "zero pixel widths at straight boundary",
    point: [0, 20],
    pixelWidths: [0, 0],
  },
];

// Already premultiplied, as produced by the paint sampler before compositing.
const paints: {
  name: string;
  fill: PremultipliedColor;
  stroke: PremultipliedColor;
}[] = [
  {
    name: "opaque paints",
    fill: { r: 0.8, g: 0.25, b: 0.05, a: 1 },
    stroke: { r: 0.1, g: 0.8, b: 1, a: 1 },
  },
  {
    name: "translucent paints",
    fill: { r: 0.12, g: 0.06, b: 0.24, a: 0.3 },
    stroke: { r: 0.1, g: 0.4, b: 0.2, a: 0.5 },
  },
  {
    name: "outline without fill",
    fill: { r: 0, g: 0, b: 0, a: 0 },
    stroke: { r: 0.1, g: 0.8, b: 1, a: 1 },
  },
  {
    name: "transparent stroke over fill",
    fill: { r: 0.12, g: 0.06, b: 0.24, a: 0.3 },
    stroke: { r: 0, g: 0, b: 0, a: 0 },
  },
];

const cases = geometry.flatMap((shape) =>
  paints.map((paint) => ({ shape, paint })),
);
// point.xy, size.xy, radius, strokeWidth, pixelWidths.xy, fill.rgba, stroke.rgba.
const packed = new Float32Array(cases.length * 16);
cases.forEach(({ shape, paint }, index) => {
  const { fill, stroke } = paint;
  packed.set(
    [
      ...shape.point,
      ...(shape.size ?? [80, 40]),
      shape.radius ?? 10,
      shape.width ?? 3,
      ...(shape.pixelWidths ?? [1, 1]),
      fill.r,
      fill.g,
      fill.b,
      fill.a,
      stroke.r,
      stroke.g,
      stroke.b,
      stroke.a,
    ],
    index * 16,
  );
});

export const strokeSuite: GpuSuite = {
  name: "Inset strokes",
  names: cases.map(({ shape, paint }) => `${shape.name} / ${paint.name}`),
  shader: computeShader,
  entryPoint: "verifyStrokes",
  inputs: packed,
  components: [
    "inner distance",
    "outer coverage",
    "inner coverage",
    "stroke coverage",
    "r",
    "g",
    "b",
    "a",
  ],
  reference(index) {
    const i = index * 16;
    const point = { x: packed[i], y: packed[i + 1] };
    const width = packed[i + 2];
    const height = packed[i + 3];
    const radius = packed[i + 4];
    const strokeWidth = packed[i + 5];
    const outerDistance = roundedRectDistance(point, width, height, radius);
    const innerDistance = insetRoundedRectDistance(
      point,
      width,
      height,
      radius,
      strokeWidth,
    );
    const coverage = roundedRectCoverages(
      width,
      height,
      strokeWidth,
      outerDistance,
      innerDistance,
      packed[i + 6],
      packed[i + 7],
    );
    const fill = {
      r: packed[i + 8],
      g: packed[i + 9],
      b: packed[i + 10],
      a: packed[i + 11],
    };
    const stroke = {
      r: packed[i + 12],
      g: packed[i + 13],
      b: packed[i + 14],
      a: packed[i + 15],
    };
    const color = compositeStroke(fill, stroke, coverage.outer, coverage.inner);
    return [
      innerDistance,
      coverage.outer,
      coverage.inner,
      coverage.stroke,
      color.r,
      color.g,
      color.b,
      color.a,
    ];
  },
};
