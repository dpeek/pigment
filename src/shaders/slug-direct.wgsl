// Direct final-target adapter for the shared MIT-licensed Slug coverage shader.
// See slug-coverage.wgsl and ../../docs/licenses/slug.txt.
struct DirectViewport {
  size: vec2f,
  backingScale: vec2f,
}
@group(0) @binding(0) var<uniform> viewport: DirectViewport;
@group(1) @binding(0) var<storage, read> curves: array<SlugCurve>;
@group(1) @binding(1) var<storage, read> paths: array<SlugPath>;
@group(1) @binding(2) var<storage, read> bands: array<vec2u>;
@group(1) @binding(3) var<storage, read> curveIndices: array<u32>;

const CORNERS = array<vec2f, 6>(
  vec2f(0, 0), vec2f(1, 0), vec2f(0, 1),
  vec2f(0, 1), vec2f(1, 0), vec2f(1, 1),
);
struct DirectVertexOutput {
  @builtin(position) position: vec4f,
  @location(0) coord: vec2f,
  @location(1) @interpolate(flat) clipSize: vec2f,
  @location(2) @interpolate(flat) color: vec4f,
  @location(3) @interpolate(flat) pathCount: u32,
}
@vertex
fn vertexMain(
  @builtin(vertex_index) vertex: u32,
  @location(0) basis: vec4f,
  @location(1) originAndClip: vec4f,
  @location(2) color: vec4f,
  @location(3) bounds: vec4f,
  @location(4) dilationAndCount: vec4f,
) -> DirectVertexOutput {
  let dilation = dilationAndCount.xy;
  let coord = bounds.xy - dilation + CORNERS[vertex] * (bounds.zw + 2.0 * dilation);
  let point = originAndClip.xy + mat2x2f(basis.xy, basis.zw) * coord;
  return DirectVertexOutput(
    vec4f(point / viewport.size * vec2f(2, -2) + vec2f(-1, 1), 0, 1),
    coord, originAndClip.zw, color, u32(dilationAndCount.z),
  );
}

@fragment
fn fragmentMain(input: DirectVertexOutput) -> @location(0) vec4f {
  // Evaluate derivatives before any per-path branch. They include rotation,
  // nonuniform scale, reflection and shear in the final backing-pixel grid.
  let unitPerPixel = max(fwidth(input.coord), vec2f(1e-20));
  let pixelsPerUnit = 1.0 / unitPerPixel;
  let clip = clamp(min(input.coord, input.clipSize - input.coord) * pixelsPerUnit + vec2f(0.5), vec2f(0), vec2f(1));
  let clipCoverage = clip.x * clip.y;
  var coverage = 0.0;
  for (var index = 0u; index < input.pathCount; index++) {
    let path = paths[index];
    let outside = any(input.coord < path.bounds.xy - unitPerPixel * 0.5)
      || any(input.coord > path.bounds.xy + path.bounds.zw + unitPerPixel * 0.5);
    if (!outside) {
      let component = pathCoverage(input.coord, path, pixelsPerUnit) * clipCoverage;
      // Match white source-over accumulation in the mask backend, then tint once.
      coverage += component * (1.0 - coverage);
    }
  }
  let alpha = coverage * input.color.a;
  return vec4f(input.color.rgb * alpha, alpha);
}
