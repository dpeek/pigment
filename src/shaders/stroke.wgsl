fn insetRoundedRectDistance(
  point: vec2f, size: vec2f, cornerRadius: f32, strokeWidth: f32,
) -> f32 {
  let inset = max(strokeWidth, 0.0);
  return roundedRectDistance(
    point - vec2f(inset),
    max(size - vec2f(2.0 * inset), vec2f(0)),
    max(clampCornerRadius(size, cornerRadius) - inset, 0.0),
  );
}

// Returns outer, inner, and border coverage. Derivatives are supplied by callers
// so they can be evaluated before any fragment-dependent control flow.
fn roundedRectCoverages(
  size: vec2f, strokeWidth: f32, outerDistance: f32, innerDistance: f32,
  outerPixelWidth: f32, innerPixelWidth: f32,
) -> vec3f {
  if (any(size <= vec2f(0))) { return vec3f(0); }
  let outer = distanceToCoverage(outerDistance, outerPixelWidth);
  let inset = max(strokeWidth, 0.0);
  if (inset == 0.0) { return vec3f(outer, outer, 0); }
  var inner = 0.0;
  if (all(size > vec2f(2.0 * inset))) {
    inner = min(outer, distanceToCoverage(innerDistance, innerPixelWidth));
  }
  return vec3f(outer, inner, outer - inner);
}

// Apply coverage to disjoint regions after compositing their paints. Applying
// coverage separately to overlapping fill and stroke would over-cover the AA edge.
fn compositeStroke(
  fill: vec4f, stroke: vec4f, outerCoverage: f32, innerCoverage: f32,
) -> vec4f {
  let band = outerCoverage - innerCoverage;
  return fill * innerCoverage + (stroke + fill * (1.0 - stroke.a)) * band;
}
