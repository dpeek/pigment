fn clampCornerRadius(size: vec2f, radius: f32) -> f32 {
  return clamp(radius, 0.0, max(min(size.x, size.y) * 0.5, 0.0));
}

// Local signed distance: negative inside, zero on the rounded boundary.
fn roundedRectDistance(point: vec2f, size: vec2f, cornerRadius: f32) -> f32 {
  let radius = clampCornerRadius(size, cornerRadius);
  let halfSize = size * 0.5;
  let q = abs(point - halfSize) - (halfSize - vec2f(radius));
  let outside = max(q, vec2f(0));
  // Straight edges need no square root. Preserve their exact boundary instead
  // of letting length() rounding get amplified by a very narrow coverage ramp.
  var outsideDistance = max(outside.x, outside.y);
  if (all(outside > vec2f(0))) {
    outsideDistance = length(outside);
  }
  return outsideDistance + min(max(q.x, q.y), 0.0) - radius;
}

fn distanceToCoverage(distance: f32, pixelWidth: f32) -> f32 {
  return clamp(0.5 - distance / max(pixelWidth, 1e-6), 0.0, 1.0);
}

fn roundedRectCoverage(
  point: vec2f, size: vec2f, radius: f32, pixelWidth: f32,
) -> f32 {
  if (any(size <= vec2f(0))) { return 0.0; }
  return distanceToCoverage(roundedRectDistance(point, size, radius), pixelWidth);
}
