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
