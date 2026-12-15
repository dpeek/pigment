struct Viewport {
  size: vec2f,
  backingScale: vec2f,
}

@group(0) @binding(0) var<uniform> viewport: Viewport;
struct GradientStop {
  color: vec4f,
  offset: f32,
  // Use the existing padding so each stop still occupies 32 bytes.
  labL: f32,
  labA: f32,
  labB: f32,
}
@group(0) @binding(1) var<storage, read> stops: array<GradientStop>;
@group(2) @binding(0) var imageTexture: texture_2d<f32>;
@group(2) @binding(1) var imageSampler: sampler;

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

fn paddedQuad(rect: vec4f, basis: vec4f, shadowSoftness: f32) -> PaddedQuad {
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
  let padding = 0.5 * max(length(inverse0) + length(inverse1), 1e-6) + shadowSoftness;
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
  @location(8) @interpolate(flat) blurAndOpacity: vec2f,
  @location(9) @interpolate(flat) checkerboard: vec3f,
  @location(10) @interpolate(flat) basis: vec4f,
  @location(11) @interpolate(flat) fillGlass: vec3f,
  @location(12) @interpolate(flat) strokeGlass: vec3f,
  @location(13) @interpolate(flat) fillOptics: vec4f,
  @location(14) @interpolate(flat) strokeOptics: vec4f,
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
  @location(10) blurAndOpacity: vec2f,
  @location(11) checkerboard: vec3f,
  @location(12) fillGlass: vec3f,
  @location(13) strokeGlass: vec3f,
  @location(14) fillOptics: vec4f,
  @location(15) strokeOptics: vec4f,
) -> VertexOutput {
  var output: VertexOutput;
  output.color0 = color0;
  output.color1 = color1;
  output.gradient = gradient;
  output.shape = vec4f(rect.zw, radiusAndStroke);
  output.strokeColor0 = strokeColor0;
  output.strokeColor1 = strokeColor1;
  output.strokeGradient = strokeGradient;
  output.blurAndOpacity = blurAndOpacity;
  output.checkerboard = checkerboard;
  output.basis = basis;
  output.fillGlass = fillGlass;
  output.strokeGlass = strokeGlass;
  output.fillOptics = fillOptics;
  output.strokeOptics = strokeOptics;

  let quad = paddedQuad(rect, basis, blurAndOpacity.x);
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

// Recursively tile the 2x2 Bayer ranks [[0, 2], [3, 1]] into an 8x8 pattern.
fn bayer2(pixel: vec2u) -> u32 {
  let bits = pixel & vec2u(1u);
  return ((bits.x ^ bits.y) << 1u) | bits.y;
}

fn canvasDither(position: vec2f) -> f32 {
  let pixel = vec2u(position);
  let rank = 16u * bayer2(pixel) + 4u * bayer2(pixel >> vec2u(1u)) + bayer2(pixel >> vec2u(2u));
  // Center the thresholds within half an 8-bit step. All channels share a rank.
  return ((f32(rank) + 0.5) / 64.0 - 0.5) / 255.0;
}

fn ditherPaint(color: vec4f, stop0: vec4f, stop1: vec4f, dither: f32) -> vec4f {
  if (all(stop0 == stop1)) { return color; }
  let start = premultiply(stop0);
  let end = premultiply(stop1);
  // Only channels between their stops need dithering. Flat and clamped regions stay uniform.
  let betweenStops = (color > min(start, end)) & (color < max(start, end));
  let adjusted = select(color, color + vec4f(dither), betweenStops);
  let alpha = clamp(adjusted.a, 0.0, 1.0);
  return vec4f(clamp(adjusted.rgb, vec3f(0), vec3f(alpha)), alpha);
}

// Integral of alternating +1 and -1 cells on each axis.
fn checkerIntegral(point: vec2f) -> vec2f {
  return 1.0 - abs(2.0 * fract(point * 0.5) - 1.0);
}

fn checkerShade(point: vec2f, size: vec2f, pixelSize: vec2f, checker: vec3f) -> f32 {
  // Average the checker across the physical pixel, extending the edge color into the AA fringe.
  let footprint = min(max(pixelSize, vec2f(1e-6)), size);
  let start = clamp(point - 0.5 * footprint, vec2f(0), size - footprint) / checker.x;
  let span = footprint / checker.x;
  let axes = (checkerIntegral(start + span) - checkerIntegral(start)) / span;
  let lightFraction = clamp(0.5 + 0.5 * axes.x * axes.y, 0.0, 1.0);
  return mix(checker.z, checker.y, lightFraction);
}

// Retain the sampled segment for dithering only interpolated channels.
struct PaintSample {
  color: vec4f,
  start: vec4f,
  end: vec4f,
}

fn flatSample(color: vec4f) -> PaintSample {
  return PaintSample(color, color, color);
}

fn samplePaint(point: vec2f, axis: vec4f, first: vec4f, second: vec4f) -> PaintSample {
  if (second.a >= 0.0) {
    return PaintSample(sampleLinearGradient(point, axis.xy, axis.zw, first, second), first, second);
  }
  // A negative second alpha tags an explicit ramp. Find the first stop
  // strictly after t, skipping coincident stops without dividing by zero.
  let base = u32(second.x);
  let limit = base + u32(second.y);
  var t: f32;
  if (second.z == 0.0) {
    t = gradientPosition(point, axis.xy, axis.zw);
  } else {
    if (all(first == vec4f(0))) { return flatSample(premultiply(stops[base].color)); }
    t = centeredPosition(point - axis.xy, first, second.z);
  }
  if (all(axis.xy == axis.zw) || t < stops[base].offset) {
    return flatSample(premultiply(stops[base].color));
  }
  var lo = base;
  var hi = limit;
  while (hi - lo > 1u) {
    let mid = (lo + hi) / 2u;
    if (stops[mid].offset <= t) { lo = mid; } else { hi = mid; }
  }
  let a = stops[lo];
  if (hi == limit) { return flatSample(premultiply(a.color)); }
  let b = stops[hi];
  let amount = (t - a.offset) / (b.offset - a.offset);
  if (second.a == -2.0 && amount > 0.0 && a.color.a > 0.0 && b.color.a > 0.0 && any(a.color.rgb != b.color.rgb)) {
    let alpha = mix(a.color.a, b.color.a, amount);
    let lab = mix(vec3f(a.labL, a.labA, a.labB), vec3f(b.labL, b.labA, b.labB), amount) / alpha;
    return PaintSample(vec4f(oklabToSrgb(lab) * alpha, alpha), a.color, b.color);
  }
  return PaintSample(mix(premultiply(a.color), premultiply(b.color), amount), a.color, b.color);
}

fn rectangleColor(input: VertexOutput, fillSample: PaintSample, strokeSample: PaintSample) -> vec4f {
  let fill = fillSample.color;
  let stroke = strokeSample.color;
  let outerDistance = roundedRectDistance(input.paintPoint, input.shape.xy, input.shape.z);
  let innerDistance = insetRoundedRectDistance(
    input.paintPoint, input.shape.xy, input.shape.z, input.shape.w,
  );
  // Derivatives must be evaluated in uniform control flow. Their units are
  // physical pixels, so the edge adapts to the transform and backing resolution.
  let outerPixelWidth = fwidth(outerDistance);
  let innerPixelWidth = fwidth(innerDistance);
  let paintPixelSize = fwidth(input.paintPoint);
  let blurWidth = 2.0 * input.blurAndOpacity.x;
  var coverage = roundedRectCoverages(
    input.shape.xy, input.shape.w, outerDistance, innerDistance,
    max(outerPixelWidth, blurWidth), max(innerPixelWidth, blurWidth),
  ).xy;
  if (blurWidth > 0.0) {
    coverage = smoothstep(vec2f(0), vec2f(1), coverage);
  }
  let dither = canvasDither(input.position.xy);
  if (input.checkerboard.x == -1.0 && coverage.x > 0.0) {
    // These paints are inside their own frame clip. The clip compositor applies
    // outer coverage once to the painted surface, children and border together.
    coverage = vec2f(1.0, coverage.y / coverage.x);
  }
  if (input.checkerboard.x == -2.0) {
    // The foreground border draws after unclipped children. Reserve its share
    // of each edge pixel so separate source-over draws reproduce one rounded edge.
    let borderAlpha = stroke.a * (coverage.x - coverage.y);
    let undercoat = select((coverage.x - borderAlpha) / max(1.0 - borderAlpha, 1e-6), 1.0, coverage.x == 1.0);
    return ditherPaint(fill, fillSample.start, fillSample.end, dither) * undercoat;
  }
  if (blurWidth > 0.0) {
    let outerFade = coverage.x > 0.0 && coverage.x < 1.0;
    // The inner edge affects shadow opacity only where the stroke adds opacity over the fill.
    let innerFade = coverage.y > 0.0 && coverage.y < 1.0 && stroke.a > 0.0 && fill.a < 1.0;
    if (outerFade || innerFade) {
      let shadow = compositeStroke(fill, stroke, coverage.x, coverage.y) * input.blurAndOpacity.y;
      if (shadow.a == 0.0) { return shadow; }
      let alpha = clamp(shadow.a + dither, 0.0, 1.0);
      return vec4f((shadow.rgb / shadow.a) * alpha, alpha);
    }
  }
  var displayFill = ditherPaint(fill, fillSample.start, fillSample.end, dither);
  if (input.checkerboard.x > 0.0 && displayFill.a < 1.0) {
    let shade = checkerShade(input.paintPoint, input.shape.xy, paintPixelSize, input.checkerboard);
    displayFill = vec4f(displayFill.rgb + vec3f(shade) * (1.0 - displayFill.a), 1.0);
  }
  let displayStroke = ditherPaint(stroke, strokeSample.start, strokeSample.end, dither);
  return compositeStroke(displayFill, displayStroke, coverage.x, coverage.y) * input.blurAndOpacity.y;
}

fn sampleStroke(input: VertexOutput) -> PaintSample {
  return samplePaint(input.paintPoint, input.strokeGradient, input.strokeColor0, input.strokeColor1);
}

fn intervalCoverage(point: f32, length: f32, pixelWidth: f32) -> f32 {
  return max(distanceToCoverage(-point, pixelWidth) + distanceToCoverage(point - length, pixelWidth) - 1.0, 0.0);
}

fn sampleImageFill(input: VertexOutput) -> vec4f {
  let sourceSize = vec2f(textureDimensions(imageTexture));
  let rectSize = input.shape.xy;
  let ratios = rectSize / sourceSize;
  let contain = input.gradient.y > 0.0;
  let scale = select(max(ratios.x, ratios.y), min(ratios.x, ratios.y), contain);
  let imageSize = sourceSize * scale;
  let alignment = input.gradient.zw;
  let origin = (rectSize - imageSize) * alignment;
  // Extend the edge texels into the padded antialiasing and shadow fringe.
  let point = clamp(input.paintPoint, vec2f(0), rectSize);
  let uv = (point - origin) / imageSize;
  let pixel = textureSample(imageTexture, imageSampler, uv);
  // Only the surplus axis has a letterbox. Measure image coverage within the
  // portion of the pixel inside the rectangle (its outer AA is applied later).
  let axis = select(1u, 0u, ratios.x > ratios.y);
  let pos = input.paintPoint[axis];
  let width = max(fwidth(pos), 2.0 * input.blurAndOpacity.x);
  var coverage = 1.0;
  if (contain && ratios.x != ratios.y) {
    var spans = vec2f(intervalCoverage(pos - origin[axis], imageSize[axis], width), intervalCoverage(pos, rectSize[axis], width));
    if (input.blurAndOpacity.x > 0.0) { spans = smoothstep(vec2f(0), vec2f(1), spans); }
    coverage = min(spans.x / max(spans.y, 1e-6), 1.0);
  }
  let rgb = select(pixel.rgb, input.color0.rgb * pixel.a, input.gradient.x > 0.0);
  return vec4f(rgb, pixel.a) * (input.color0.a * coverage);
}

@fragment
fn fragmentMain(input: VertexOutput) -> @location(0) vec4f {
  let fill = samplePaint(input.paintPoint, input.gradient, input.color0, input.color1);
  return rectangleColor(input, fill, sampleStroke(input));
}

@fragment
fn imageFragment(input: VertexOutput) -> @location(0) vec4f {
  return rectangleColor(input, flatSample(sampleImageFill(input)), sampleStroke(input));
}

fn frameCoverage(input: VertexOutput) -> f32 {
  let distance = roundedRectDistance(input.paintPoint, input.shape.xy, input.shape.z);
  return distanceToCoverage(distance, fwidth(distance));
}

@fragment
fn clipMaskFragment(input: VertexOutput) -> @location(0) vec4f {
  return vec4f(0, 0, 0, frameCoverage(input));
}

@fragment
fn clipAddFragment(input: VertexOutput) -> @location(0) vec4f {
  // Same pixel grid as the parent target, including at fractional camera zoom.
  let subtree = textureLoad(imageTexture, vec2i(input.position.xy), 0);
  return subtree * frameCoverage(input);
}

