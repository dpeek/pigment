// Matches core/geometry.ts: [a c tx; b d ty; 0 0 1].
// basis = (a, b, c, d), translation = (tx, ty).
// This f32 implementation is shared by rendering and the GPU comparison test.
struct Affine2D {
  basis: vec4f,
  translation: vec2f,
}

fn transformPoint(transform: Affine2D, point: vec2f) -> vec2f {
  return transform.basis.xy * point.x
       + transform.basis.zw * point.y
       + transform.translation;
}
