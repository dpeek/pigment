// Slug quadratic coverage, adapted from Eric Lengyel's reference shaders.
// Copyright (c) 2017 Eric Lengyel. MIT license: ../../docs/licenses/slug.txt.
// Reference revision: be3c13eb7d63f9e8aa5c583e42d92c374cb91d98.
// Pigment changes: storage buffers, generic paths, affine mask viewport and clipping.
// Shared analytic coverage; callers compute pixel derivatives in uniform control flow.

struct SlugCurve {
  p01: vec4f,
  p2: vec2f,
  unused: vec2f,
}
struct SlugPath {
  bounds: vec4f,
  // First band, horizontal/vertical band count, even-odd flag, reserved.
  data: vec4u,
}
fn rootCode(y1: f32, y2: f32, y3: f32) -> u32 {
  let i1 = bitcast<u32>(y1) >> 31u;
  let i2 = bitcast<u32>(y2) >> 30u;
  let i3 = bitcast<u32>(y3) >> 29u;
  let shift = (i3 & 4u) | (((i2 & 2u) | (i1 & ~2u)) & ~4u);
  return (0x2E74u >> shift) & 0x0101u;
}

// Return the perpendicular coordinates at crossings of the sample's horizontal ray.
fn horizontalRoots(p01: vec4f, p2: vec2f) -> vec2f {
  let a = p01.xy - 2.0 * p01.zw + p2;
  let b = p01.xy - p01.zw;
  var t: vec2f;
  // A relative test also handles tiny curves: a small nonzero quadratic with
  // b == 0 is a tangent, not a linear polynomial, and must not divide by b.
  if (abs(a.y) <= abs(b.y) * 1e-6) {
    // Parallel curves are excluded from this band's index on the CPU.
    t = vec2f(p01.y / (2.0 * b.y));
  } else {
    let d = sqrt(max(b.y * b.y - a.y * p01.y, 0.0));
    t = vec2f(b.y - d, b.y + d) / a.y;
  }
  return (a.x * t - 2.0 * b.x) * t + vec2f(p01.x);
}
fn verticalRoots(p01: vec4f, p2: vec2f) -> vec2f {
  let a = p01.xy - 2.0 * p01.zw + p2;
  let b = p01.xy - p01.zw;
  var t: vec2f;
  if (abs(a.x) <= abs(b.x) * 1e-6) {
    t = vec2f(p01.x / (2.0 * b.x));
  } else {
    let d = sqrt(max(b.x * b.x - a.x * p01.x, 0.0));
    t = vec2f(b.x - d, b.x + d) / a.x;
  }
  return (a.y * t - 2.0 * b.y) * t + vec2f(p01.y);
}

fn pathCoverage(point: vec2f, path: SlugPath, pixelsPerUnit: vec2f) -> f32 {
  let count = path.data.y;
  let indices = clamp(vec2i(floor((point - path.bounds.xy) / path.bounds.zw * f32(count))), vec2i(0), vec2i(i32(count) - 1));
  let horizontal = bands[path.data.x + u32(indices.y)];
  var xCoverage = 0.0;
  var xWeight = 0.0;
  for (var i = 0u; i < horizontal.y; i++) {
    let curve = curves[curveIndices[horizontal.x + i]];
    let p01 = curve.p01 - vec4f(point, point);
    let p2 = curve.p2 - point;
    if (max(max(p01.x, p01.z), p2.x) * pixelsPerUnit.x < -0.5) { break; }
    let code = rootCode(p01.y, p01.w, p2.y);
    if (code != 0u) {
      let roots = horizontalRoots(p01, p2) * pixelsPerUnit.x;
      if ((code & 1u) != 0u) {
        xCoverage += clamp(roots.x + 0.5, 0.0, 1.0);
        xWeight = max(xWeight, clamp(1.0 - abs(roots.x) * 2.0, 0.0, 1.0));
      }
      if (code > 1u) {
        xCoverage -= clamp(roots.y + 0.5, 0.0, 1.0);
        xWeight = max(xWeight, clamp(1.0 - abs(roots.y) * 2.0, 0.0, 1.0));
      }
    }
  }
  let vertical = bands[path.data.x + count + u32(indices.x)];
  var yCoverage = 0.0;
  var yWeight = 0.0;
  for (var i = 0u; i < vertical.y; i++) {
    let curve = curves[curveIndices[vertical.x + i]];
    let p01 = curve.p01 - vec4f(point, point);
    let p2 = curve.p2 - point;
    if (max(max(p01.y, p01.w), p2.y) * pixelsPerUnit.y < -0.5) { break; }
    let code = rootCode(p01.x, p01.z, p2.x);
    if (code != 0u) {
      let roots = verticalRoots(p01, p2) * pixelsPerUnit.y;
      if ((code & 1u) != 0u) {
        yCoverage -= clamp(roots.x + 0.5, 0.0, 1.0);
        yWeight = max(yWeight, clamp(1.0 - abs(roots.x) * 2.0, 0.0, 1.0));
      }
      if (code > 1u) {
        yCoverage += clamp(roots.y + 0.5, 0.0, 1.0);
        yWeight = max(yWeight, clamp(1.0 - abs(roots.y) * 2.0, 0.0, 1.0));
      }
    }
  }
  let coverage = max(abs(xCoverage * xWeight + yCoverage * yWeight) / max(xWeight + yWeight, 1.0 / 65536.0), min(abs(xCoverage), abs(yCoverage)));
  if (path.data.z != 0u) { return 1.0 - abs(1.0 - fract(coverage * 0.5) * 2.0); }
  return clamp(coverage, 0.0, 1.0);
}

