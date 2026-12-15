// Matches core/color.ts and core/paint.ts. Inputs use straight RGBA;
// outputs use premultiplied RGBA in the existing render-target channel space.
fn premultiply(color: vec4f) -> vec4f {
  return vec4f(color.rgb * color.a, color.a);
}

fn gradientPosition(point: vec2f, start: vec2f, end: vec2f) -> f32 {
  let direction = end - start;
  let lengthSquared = dot(direction, direction);
  // A collapsed gradient is defined as its first stop, including solid paints.
  if (lengthSquared == 0.0) {
    return 0.0;
  }
  return clamp(dot(point - start, direction) / lengthSquared, 0.0, 1.0);
}

fn sampleLinearGradient(
  point: vec2f, start: vec2f, end: vec2f, color0: vec4f, color1: vec4f,
) -> vec4f {
  let t = gradientPosition(point, start, end);
  return mix(premultiply(color0), premultiply(color1), t);
}

// The two rows map local displacements into unit gradient coordinates.
// The angular seam is the positive u axis, clockwise in screen coordinates.
fn centeredPosition(delta: vec2f, basis: vec4f, kind: f32) -> f32 {
  let p = vec2f(dot(delta, basis.xy), dot(delta, basis.zw));
  if (kind == 1.0) { return min(length(p), 1.0); }
  if (kind == 2.0) {
    if (p.y == 0.0) { return select(0.0, 0.5, p.x < 0.0); }
    let turns = atan2(p.y, p.x) / 6.28318530718;
    return select(turns, 1.0 + turns, turns < 0.0);
  }
  return min(abs(p.x) + abs(p.y), 1.0);
}

// Match interpolateOklab in core/color.ts. Clip in linear sRGB before encoding.
fn oklabToSrgb(lab: vec3f) -> vec3f {
  let roots = vec3f(
    dot(lab, vec3f(1, 0.3963377774, 0.2158037573)),
    dot(lab, vec3f(1, -0.1055613458, -0.0638541728)),
    dot(lab, vec3f(1, -0.0894841775, -1.291485548))
  );
  let lms = roots * roots * roots;
  let rgb = clamp(vec3f(
    dot(lms, vec3f(4.0767416621, -3.3077115913, 0.2309699292)),
    dot(lms, vec3f(-1.2684380046, 2.6097574011, -0.3413193965)),
    dot(lms, vec3f(-0.0041960863, -0.7034186147, 1.707614701))
  ), vec3f(0), vec3f(1));
  return select(12.92 * rgb, 1.055 * pow(rgb, vec3f(1.0 / 2.4)) - vec3f(0.055), rgb > vec3f(0.0031308));
}
