@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var linearSampler: sampler;

@vertex
fn fullscreen(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  let positions = array(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
  return vec4f(positions[index], 0, 1);
}

@fragment
fn downsample(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let size = textureDimensions(source);
  let uv = pixel.xy / vec2f(max(size / 2u, vec2u(1)));
  // At 2:1 these four bilinear reads apply the [1, 3, 3, 1]/8 filter
  // in both axes. Neighbouring output texels share source pixels.
  let step = 0.75 / vec2f(size);
  return 0.25 * (textureSampleLevel(source, linearSampler, uv - step, 0)
    + textureSampleLevel(source, linearSampler, uv + step, 0)
    + textureSampleLevel(source, linearSampler, uv + vec2f(step.x, -step.y), 0)
    + textureSampleLevel(source, linearSampler, uv + vec2f(-step.x, step.y), 0));
}
