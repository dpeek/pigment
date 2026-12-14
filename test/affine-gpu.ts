import affineShader from "../src/shaders/affine.wgsl?raw";
import {
  IDENTITY,
  compose,
  rotation,
  scaling,
  translation,
  transformPoint,
} from "../src/core/geometry";
import type { Affine2D, Point } from "../src/core/geometry";
import type { GpuSuite } from "./gpu-utils";

// Exercise the exact helper imported by the renderer's vertex shader.
const computeShader = `${affineShader}
@group(0) @binding(0) var<storage, read> inputs: array<f32>;
@group(0) @binding(1) var<storage, read_write> outputs: array<vec2f>;

@compute @workgroup_size(64)
fn verifyAffine(@builtin(global_invocation_id) invocation: vec3u) {
  let i = invocation.x * 8u;
  if (i >= arrayLength(&inputs)) { return; }
  let transform = Affine2D(
    vec4f(inputs[i], inputs[i + 1u], inputs[i + 2u], inputs[i + 3u]),
    vec2f(inputs[i + 4u], inputs[i + 5u]),
  );
  let point = vec2f(inputs[i + 6u], inputs[i + 7u]);
  outputs[invocation.x] = transformPoint(transform, point);
}
`;

const transforms: { name: string; value: Affine2D }[] = [
  { name: "identity", value: IDENTITY },
  { name: "translation", value: translation(12, -5) },
  { name: "nonuniform scale", value: scaling(2, 0.5) },
  { name: "reflection", value: scaling(-1, 1) },
  { name: "shear", value: { a: 1, b: 0.25, c: -0.5, d: 1, tx: 0, ty: 0 } },
  { name: "rotation", value: rotation(0.37) },
  { name: "quarter turn", value: rotation(Math.PI / 2) },
  {
    name: "composition",
    value: compose(
      translation(10, 20),
      compose(rotation(0.37), scaling(1.5, 0.75)),
    ),
  },
];
const points: Point[] = [
  { x: 0, y: 0 },
  { x: 1, y: 1 },
  { x: -4, y: 3 },
  { x: 12, y: -7 },
  { x: 100.25, y: -80.125 },
];
const cases = transforms.flatMap(({ name, value }) =>
  points.map((point) => ({ name, value, point })),
);
// Each input is eight f32 values (32 bytes): a,b,c,d,tx,ty,x,y.
const packed = new Float32Array(cases.length * 8);
cases.forEach(({ value: t, point: p }, index) => {
  packed.set([t.a, t.b, t.c, t.d, t.tx, t.ty, p.x, p.y], index * 8);
});

export const affineSuite: GpuSuite = {
  name: "Affine transforms",
  names: cases.map(({ name }) => name),
  shader: computeShader,
  entryPoint: "verifyAffine",
  inputs: packed,
  components: ["x", "y"],
  reference(index) {
    const offset = index * 8;
    const t: Affine2D = {
      a: packed[offset],
      b: packed[offset + 1],
      c: packed[offset + 2],
      d: packed[offset + 3],
      tx: packed[offset + 4],
      ty: packed[offset + 5],
    };
    const expected = transformPoint(t, {
      x: packed[offset + 6],
      y: packed[offset + 7],
    });
    return [expected.x, expected.y];
  },
};
