import shapesShader from "../src/shaders/shapes.wgsl?raw";
import {
  clampCornerRadius,
  roundedRectCoverage,
  roundedRectDistance,
} from "../src/core/shapes";
import type { GpuSuite } from "./gpu-utils";

// Exercise the same distance and coverage helpers used by the fragment shader.
const computeShader = `${shapesShader}
@group(0) @binding(0) var<storage, read> inputs: array<f32>;
@group(0) @binding(1) var<storage, read_write> outputs: array<f32>;

@compute @workgroup_size(64)
fn verifyShapes(@builtin(global_invocation_id) invocation: vec3u) {
  let i = invocation.x * 6u;
  if (i >= arrayLength(&inputs)) { return; }
  let point = vec2f(inputs[i], inputs[i + 1u]);
  let size = vec2f(inputs[i + 2u], inputs[i + 3u]);
  let radius = inputs[i + 4u];
  let pixelWidth = inputs[i + 5u];
  let o = invocation.x * 3u;
  outputs[o] = roundedRectDistance(point, size, radius);
  outputs[o + 1u] = roundedRectCoverage(point, size, radius, pixelWidth);
  outputs[o + 2u] = clampCornerRadius(size, radius);
}
`;

type Sample = {
  name: string;
  point: [number, number];
  size: [number, number];
  radius: number;
};

const samples: Sample[] = [
  { name: "center", point: [40, 20], size: [80, 40], radius: 10 },
  { name: "left edge", point: [0, 20], size: [80, 40], radius: 10 },
  { name: "right edge", point: [80, 20], size: [80, 40], radius: 10 },
  { name: "top edge", point: [40, 0], size: [80, 40], radius: 10 },
  { name: "bottom edge", point: [40, 40], size: [80, 40], radius: 10 },
  { name: "inside edge", point: [0.25, 20], size: [80, 40], radius: 10 },
  { name: "outside edge", point: [-0.25, 20], size: [80, 40], radius: 10 },
  { name: "far outside", point: [-30, -40], size: [80, 40], radius: 10 },
  { name: "top left cutout", point: [0, 0], size: [80, 40], radius: 10 },
  { name: "top right cutout", point: [80, 0], size: [80, 40], radius: 10 },
  { name: "bottom left cutout", point: [0, 40], size: [80, 40], radius: 10 },
  { name: "bottom right cutout", point: [80, 40], size: [80, 40], radius: 10 },
  { name: "top left arc", point: [2, 4], size: [80, 40], radius: 10 },
  { name: "top right arc", point: [78, 4], size: [80, 40], radius: 10 },
  { name: "bottom left arc", point: [2, 36], size: [80, 40], radius: 10 },
  { name: "bottom right arc", point: [78, 36], size: [80, 40], radius: 10 },
  { name: "inside arc", point: [2.25, 4.25], size: [80, 40], radius: 10 },
  { name: "outside arc", point: [1.75, 3.75], size: [80, 40], radius: 10 },
  { name: "arc tangent", point: [10, 0], size: [80, 40], radius: 10 },
  { name: "square corner", point: [0, 0], size: [80, 40], radius: 0 },
  {
    name: "outside square corner",
    point: [-0.25, -0.25],
    size: [80, 40],
    radius: 0,
  },
  {
    name: "inside square corner",
    point: [0.25, 0.25],
    size: [80, 40],
    radius: 0,
  },
  { name: "negative radius", point: [0.25, 0.25], size: [80, 40], radius: -8 },
  { name: "excess radius", point: [2, 8], size: [80, 40], radius: 100 },
  { name: "circle center", point: [10, 10], size: [20, 20], radius: 10 },
  { name: "circle edge", point: [20, 10], size: [20, 20], radius: 100 },
  { name: "thin capsule", point: [0.125, 10], size: [0.25, 20], radius: 10 },
  {
    name: "fractional dimensions",
    point: [0.37, 0.81],
    size: [7.3, 3.9],
    radius: 1.1,
  },
  { name: "empty width on line", point: [0, 10], size: [0, 20], radius: 10 },
  { name: "empty width outside", point: [1, 10], size: [0, 20], radius: 10 },
  { name: "empty height on line", point: [10, 0], size: [20, 0], radius: 10 },
  { name: "empty height outside", point: [10, -1], size: [20, 0], radius: 10 },
  { name: "empty point", point: [0, 0], size: [0, 0], radius: 10 },
  { name: "outside empty point", point: [3, 4], size: [0, 0], radius: 10 },
];

const cases = samples.flatMap((sample) =>
  [0.5, 1, 2, 4].map((pixelWidth) => ({
    ...sample,
    pixelWidth,
  })),
);
// Zero width exercises the safe coverage denominator at exact, stable distances.
for (const sample of samples.filter(({ name }) =>
  [
    "center",
    "left edge",
    "far outside",
    "empty width on line",
    "empty point",
  ].includes(name),
)) {
  cases.push({ ...sample, pixelWidth: 0 });
}

// Six f32 values per input: local x,y,width,height,radius,pixelWidth.
const packed = new Float32Array(cases.length * 6);
cases.forEach(({ point, size, radius, pixelWidth }, index) => {
  packed.set([...point, ...size, radius, pixelWidth], index * 6);
});

export const shapesSuite: GpuSuite = {
  name: "Rounded rectangles",
  names: cases.map(
    ({ name, pixelWidth }) => `${name}, pixel width ${pixelWidth}`,
  ),
  shader: computeShader,
  entryPoint: "verifyShapes",
  inputs: packed,
  components: ["distance", "coverage", "clamped radius"],
  reference(index) {
    const offset = index * 6;
    const point = { x: packed[offset], y: packed[offset + 1] };
    const width = packed[offset + 2];
    const height = packed[offset + 3];
    const radius = packed[offset + 4];
    const pixelWidth = packed[offset + 5];
    return [
      roundedRectDistance(point, width, height, radius),
      roundedRectCoverage(point, width, height, radius, pixelWidth),
      clampCornerRadius(width, height, radius),
    ];
  },
};
