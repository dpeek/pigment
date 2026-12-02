struct Viewport {
  size: vec2f,
  backingScale: vec2f,
}

@group(0) @binding(0) var<uniform> viewport: Viewport;
@group(1) @binding(0) var maskTexture: texture_2d<f32>;
@group(1) @binding(1) var maskSampler: sampler;

const CORNERS = array<vec2f, 6>(
  vec2f(0, 0), vec2f(1, 0), vec2f(0, 1),
  vec2f(0, 1), vec2f(1, 0), vec2f(1, 1),
);

struct VertexOutput {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
  @location(1) @interpolate(flat) color: vec4f,
}

@vertex
fn vertexMain(
  @builtin(vertex_index) vertex: u32,
  @location(0) rect: vec4f,
  @location(1) color: vec4f,
  @location(2) basis: vec4f,
) -> VertexOutput {
  let uv = CORNERS[vertex];
  let point = rect.xy + mat2x2f(basis.xy, basis.zw) * (uv * rect.zw);
  return VertexOutput(
    vec4f(point / viewport.size * vec2f(2, -2) + vec2f(-1, 1), 0, 1),
    uv, color,
  );
}

@fragment
fn fragmentMain(input: VertexOutput) -> @location(0) vec4f {
  // Browser text/reference paths or Slug supply coverage; tint is applied once per graphic.
  let alpha = textureSample(maskTexture, maskSampler, input.uv).a * input.color.a;
  return vec4f(input.color.rgb * alpha, alpha);
}
