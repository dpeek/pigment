// Slug quadratic coverage, adapted from Eric Lengyel's reference shaders.
// Copyright (c) 2017 Eric Lengyel. MIT license: ../../docs/licenses/slug.txt.
// Reference revision: be3c13eb7d63f9e8aa5c583e42d92c374cb91d98.
// Pigment changes: storage buffers, generic paths, affine mask viewport and clipping.

struct SlugViewport {
  targetSize: vec2f,
  contentSize: vec2f,
  localScale: vec2f,
  padding: vec2f,
}
@group(0) @binding(0) var<uniform> viewport: SlugViewport;
@group(0) @binding(1) var<storage, read> curves: array<SlugCurve>;
@group(0) @binding(2) var<storage, read> paths: array<SlugPath>;
@group(0) @binding(3) var<storage, read> bands: array<vec2u>;
@group(0) @binding(4) var<storage, read> curveIndices: array<u32>;

const CORNERS = array<vec2f, 6>(
  vec2f(0, 0), vec2f(1, 0), vec2f(0, 1),
  vec2f(0, 1), vec2f(1, 0), vec2f(1, 1),
);
struct VertexOutput {
  @builtin(position) position: vec4f,
  @location(0) coord: vec2f,
  @location(1) @interpolate(flat) pathIndex: u32,
}
@vertex
fn vertexMain(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> VertexOutput {
  let bounds = paths[instance].bounds;
  // Dynamic dilation for an axis-aligned mask target: include all partially covered pixels.
  let dilation = vec2f(0.5) / viewport.localScale;
  let coord = bounds.xy - dilation + CORNERS[vertex] * (bounds.zw + 2.0 * dilation);
  let pixel = coord * viewport.localScale + viewport.padding;
  return VertexOutput(vec4f(pixel / viewport.targetSize * vec2f(2, -2) + vec2f(-1, 1), 0, 1), coord, instance);
}

@fragment
fn fragmentMain(input: VertexOutput) -> @location(0) vec4f {
  let pixelsPerUnit = 1.0 / max(fwidth(input.coord), vec2f(1e-20));
  let coverage = pathCoverage(input.coord, paths[input.pathIndex], pixelsPerUnit);
  // Local viewport clipping preserves overflowing/rotated icon semantics in the compositor.
  let nearEdge = input.position.xy - viewport.padding + vec2f(0.5);
  let farEdge = viewport.padding + viewport.contentSize - input.position.xy + vec2f(0.5);
  let clip = clamp(min(nearEdge, farEdge), vec2f(0), vec2f(1));
  return vec4f(coverage * clip.x * clip.y);
}
