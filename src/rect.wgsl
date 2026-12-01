struct Viewport {
  size: vec2f,
  backingScale: vec2f,
}

@group(0) @binding(0) var<uniform> viewport: Viewport;

// Two triangles cover each rectangle.
const TRIANGLE_CORNERS = array<vec2f, 6>(
  vec2f(0, 0), vec2f(1, 0), vec2f(0, 1),
  vec2f(0, 1), vec2f(1, 0), vec2f(1, 1),
);

struct PaddedQuad {
  origin: vec2f,
  size: vec2f,
  drawable: bool,
}

fn paddedQuad(rect: vec4f, basis: vec4f) -> PaddedQuad {
  // Invert the uploaded local-to-device-pixel transform, including backing scale.
  let column0 = basis.xy * viewport.backingScale;
  let column1 = basis.zw * viewport.backingScale;
  let determinant = column0.x * column1.y - column1.x * column0.y;
  if (determinant == 0.0 || any(rect.zw <= vec2f(0))) {
    return PaddedQuad(vec2f(0), vec2f(0), false);
  }
  let inverse0 = vec2f(column1.y, -column0.y) / determinant;
  let inverse1 = vec2f(-column1.x, column0.x) / determinant;
  // Distance is 1-Lipschitz. These local pixel-step lengths bound fwidth,
  // including under shear/nonuniform scale; half the bound contains the fringe.
  let padding = 0.5 * max(length(inverse0) + length(inverse1), 1e-6);
  return PaddedQuad(vec2f(-padding), rect.zw + vec2f(2.0 * padding), true);
}

fn sceneToClip(point: vec2f) -> vec4f {
  return vec4f(point / viewport.size * vec2f(2, -2) + vec2f(-1, 1), 0, 1);
}

struct VertexOutput {
  @builtin(position) position: vec4f,
  @location(0) @interpolate(flat) color0: vec4f,
  @location(1) @interpolate(flat) color1: vec4f,
  @location(2) @interpolate(flat) gradient: vec4f,
  @location(3) paintPoint: vec2f,
  @location(4) @interpolate(flat) shape: vec4f,
  @location(5) @interpolate(flat) strokeColor0: vec4f,
  @location(6) @interpolate(flat) strokeColor1: vec4f,
  @location(7) @interpolate(flat) strokeGradient: vec4f,
}

@vertex
fn vertexMain(
  @builtin(vertex_index) vertex: u32,
  @location(0) rect: vec4f,
  @location(1) color0: vec4f,
  @location(2) color1: vec4f,
  @location(3) gradient: vec4f,
  @location(4) basis: vec4f,
  @location(5) translation: vec2f,
  @location(6) radiusAndStroke: vec2f,
  @location(7) strokeColor0: vec4f,
  @location(8) strokeColor1: vec4f,
  @location(9) strokeGradient: vec4f,
) -> VertexOutput {
  var output: VertexOutput;
  output.color0 = color0;
  output.color1 = color1;
  output.gradient = gradient;
  output.shape = vec4f(rect.zw, radiusAndStroke);
  output.strokeColor0 = strokeColor0;
  output.strokeColor1 = strokeColor1;
  output.strokeGradient = strokeGradient;

  let quad = paddedQuad(rect, basis);
  if (!quad.drawable) {
    // Empty shapes and singular transforms have no filled area.
    output.position = vec4f(-2, -2, 0, 1);
    output.paintPoint = vec2f(0);
    return output;
  }
  // Paint coordinates are relative to the rectangle's top-left, in CSS pixels.
  // Expand the quad without changing the original shape or paint coordinates.
  let paintPoint = quad.origin + TRIANGLE_CORNERS[vertex] * quad.size;
  let local = rect.xy + paintPoint;
  let pixel = transformPoint(Affine2D(basis, translation), local);
  output.position = sceneToClip(pixel);
  output.paintPoint = paintPoint;
  return output;
}

@fragment
fn fragmentMain(input: VertexOutput) -> @location(0) vec4f {
  let outerDistance = roundedRectDistance(input.paintPoint, input.shape.xy, input.shape.z);
  let innerDistance = insetRoundedRectDistance(
    input.paintPoint, input.shape.xy, input.shape.z, input.shape.w,
  );
  // Derivatives must be evaluated in uniform control flow. Their units are
  // physical pixels, so the edge adapts to the transform and backing resolution.
  let outerPixelWidth = fwidth(outerDistance);
  let innerPixelWidth = fwidth(innerDistance);
  let coverage = roundedRectCoverages(
    input.shape.xy, input.shape.w, outerDistance, innerDistance,
    outerPixelWidth, innerPixelWidth,
  );
  let fill = sampleLinearGradient(
    input.paintPoint, input.gradient.xy, input.gradient.zw,
    input.color0, input.color1,
  );
  let stroke = sampleLinearGradient(
    input.paintPoint, input.strokeGradient.xy, input.strokeGradient.zw,
    input.strokeColor0, input.strokeColor1,
  );
  // Partition coverage before compositing: the border contains stroke over fill,
  // and the interior contains fill alone. This avoids double-covering the AA edge.
  return compositeStroke(fill, stroke, coverage.x, coverage.y);
}

