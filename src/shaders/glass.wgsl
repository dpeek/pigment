// Backdrop lens inspired by liquidGL's two-part bevel, corner blending,
// magnification, dispersion and tint ordering. Copyright (c) NaughtyDuk (MIT).
// See docs/licenses/liquidGL.txt. Lighting and filtering are adapted for a
// deterministic editor material; all distances remain in local CSS pixels.
@group(1) @binding(0) var glassBackdrop: texture_2d<f32>;
@group(1) @binding(1) var glassSampler: sampler;

// Green uses the center projection; red and blue are displaced by ±chroma.
struct GlassLens {
  projection: vec4f, // center.xy, chroma.xy in backdrop pixels
  dx: vec4f,
  dy: vec4f,
  depth: f32,
  bevelWidth: f32,
  edge: f32,
}

fn softenedBackdrop(pixel: vec2f, opticalX: vec2f, opticalY: vec2f, frost: mat2x2f) -> vec3f {
  let dimensions = vec2f(textureDimensions(glassBackdrop));
  let uv = pixel / dimensions;
  if (all(frost[0] == vec2f(0)) && all(frost[1] == vec2f(0))) {
    return textureSampleGrad(glassBackdrop, glassSampler, uv, opticalX / dimensions, opticalY / dimensions).rgb;
  }
  // Convolve the projected pixel footprint with the material's frost. Adding
  // their covariances preserves the narrow axis even on a rotated or sheared lens.
  let x = vec4f(opticalX.x, opticalY.x, frost[0].x, frost[1].x);
  let y = vec4f(opticalX.y, opticalY.y, frost[0].y, frost[1].y);
  let xx = dot(x, x);
  let xy = dot(x, y);
  let yy = dot(y, y);
  // Symmetric square root of the 2x2 covariance gives the sampler its two axes.
  let area = sqrt(max(xx * yy - xy * xy, 0.0));
  let scale = inverseSqrt(max(xx + yy + 2.0 * area, 1e-12)) / dimensions;
  let dx = vec2f(xx + area, xy) * scale;
  let dy = vec2f(xy, yy + area) * scale;
  let diagonal = 0.68 * (frost[0] + frost[1]) / dimensions;
  let otherDiagonal = 0.68 * (frost[0] - frost[1]) / dimensions;
  return (2.0 * textureSampleGrad(glassBackdrop, glassSampler, uv, dx, dy).rgb
    + textureSampleGrad(glassBackdrop, glassSampler, uv + diagonal, dx, dy).rgb
    + textureSampleGrad(glassBackdrop, glassSampler, uv - diagonal, dx, dy).rgb
    + textureSampleGrad(glassBackdrop, glassSampler, uv + otherDiagonal, dx, dy).rgb
    + textureSampleGrad(glassBackdrop, glassSampler, uv - otherDiagonal, dx, dy).rgb) / 6.0;
}

fn glassNormal(point: vec2f, size: vec2f, cornerRadius: f32) -> vec2f {
  let centered = point - size * 0.5;
  let q = abs(centered) - (size * 0.5 - vec2f(clampCornerRadius(size, cornerRadius)));
  let outside = max(q, vec2f(0));
  let direction = select(vec2f(-1), vec2f(1), centered >= vec2f(0));
  if (dot(outside, outside) > 1e-8) { return normalize(outside) * direction; }
  return select(vec2f(0, direction.y), vec2f(direction.x, 0), q.x > q.y);
}

fn glassRefractionDirection(point: vec2f, size: vec2f, radius: f32) -> vec2f {
  let centered = point - size * 0.5;
  let radial = centered / max(length(centered), 1e-4);
  let corner = max(abs(centered) - (size * 0.5 - vec2f(radius)), vec2f(0));
  // Radial flow along the sides gradually follows the rounded boundary at corners.
  // The analytic SDF normal is still used independently for surface lighting.
  let blend = smoothstep(0.0, max(radius * 0.5, 1.0), min(corner.x, corner.y));
  let direction = mix(radial, glassNormal(point, size, radius), blend);
  return direction / max(length(direction), 1e-4);
}

fn glassToPixels(input: VertexOutput, vector: vec2f) -> vec2f {
  return (input.basis.xy * vector.x + input.basis.zw * vector.y) * viewport.backingScale;
}

fn projectGlass(input: VertexOutput, settings: vec3f, optics: vec4f) -> GlassLens {
  var lens: GlassLens;
  if (settings.x <= 0.0) { return lens; }
  let size = input.shape.xy;
  let centered = input.paintPoint - size * 0.5;
  let radius = clampCornerRadius(size, input.shape.z);
  let depth = max(0.0, -roundedRectDistance(input.paintPoint, size, radius));
  let bevelWidth = max(min(size.x, size.y) * optics.x, 1e-3);
  let edge = 1.0 - smoothstep(0.0, bevelWidth, depth);
  let centerFade = smoothstep(0.1, 0.45, length(centered) / max(min(size.x, size.y), 1e-3));
  // A gentle broad bend plus a tight rolled lip gives the rim a sense of thickness.
  let bend = (0.3 * edge + 0.7 * pow(edge, 8.0)) * centerFade;
  let direction = glassRefractionDirection(input.paintPoint, size, radius);
  let refraction = glassToPixels(input, direction * settings.y * bend);
  let magnified = input.position.xy + glassToPixels(input, centered * (1.0 / optics.y - 1.0));

  // Fade back to the unmoved sample when refraction leaves the available canvas,
  // avoiding a long stretched strip of the outermost texel on partially visible lenses.
  let dimensions = vec2f(textureDimensions(glassBackdrop));
  let displaced = magnified + refraction;
  let outside = max(-displaced, displaced - dimensions);
  let boundaryFade = 1.0 - smoothstep(0.0, 4.0, max(outside.x, outside.y));
  let pixel = clamp(magnified + refraction * boundaryFade, vec2f(0.5), dimensions - vec2f(0.5));
  lens.projection = vec4f(pixel, refraction * optics.z * boundaryFade);
  lens.depth = depth;
  lens.bevelWidth = bevelWidth;
  lens.edge = edge;
  return lens;
}

fn glassLens(input: VertexOutput, settings: vec3f, optics: vec4f) -> GlassLens {
  var lens = projectGlass(input, settings, optics);
  // Measure the warped position across one on-screen pixel, after magnification
  // and the canvas-edge fade. Evaluate derivatives before branching on paint type.
  lens.dx = dpdx(lens.projection);
  lens.dy = dpdy(lens.projection);
  return lens;
}

fn sampleLiquidGlass(input: VertexOutput, lens: GlassLens, tint: vec4f, blur: f32, optics: vec4f) -> vec4f {
  let size = input.shape.xy;
  let radius = clampCornerRadius(size, input.shape.z);
  let depth = lens.depth;
  let bevelWidth = lens.bevelWidth;
  let edge = lens.edge;
  let frost = mat2x2f(glassToPixels(input, vec2f(blur, 0)), glassToPixels(input, vec2f(0, blur)));
  let p = lens.projection;
  var color = softenedBackdrop(p.xy, lens.dx.xy, lens.dy.xy, frost);
  if (any(p.zw != vec2f(0)) || any(lens.dx.zw != vec2f(0)) || any(lens.dy.zw != vec2f(0))) {
    color.r = softenedBackdrop(p.xy - p.zw, lens.dx.xy - lens.dx.zw, lens.dy.xy - lens.dy.zw, frost).r;
    color.b = softenedBackdrop(p.xy + p.zw, lens.dx.xy + lens.dx.zw, lens.dy.xy + lens.dy.zw, frost).b;
  }
  // Dye transmission instead of mixing white into every pixel: white is neutral,
  // dark artwork stays dark, and the reflections added below remain clean white.
  color *= mix(vec3f(1), tint.rgb, 0.16);

  let normal = glassNormal(input.paintPoint, size, radius);
  let determinant = input.basis.x * input.basis.w - input.basis.y * input.basis.z;
  let screenNormal = normalize(vec2f(
    input.basis.w * normal.x - input.basis.y * normal.y,
    -input.basis.z * normal.x + input.basis.x * normal.y,
  ) * sign(determinant));
  let facing = dot(screenNormal, normalize(vec2f(-0.55, -0.83)));
  let keyLight = pow(max(facing, 0.0), 4.0);
  let bounceLight = pow(max(-facing, 0.0), 6.0);
  // View-angle reflectance grows as the bevel turns away from the viewer.
  let cosine = inverseSqrt(1.0 + 7.0 * edge * edge);
  let fresnel = 0.04 + 0.96 * pow(1.0 - cosine, 5.0);
  let lip = exp(-depth / max(bevelWidth * 0.065, 0.6));
  let shoulder = exp(-pow((depth - bevelWidth * 0.38) / max(bevelWidth * 0.2, 0.2), 2.0));
  let rimReflection = lip * (0.045 + keyLight * 0.42 + bounceLight * 0.23)
    + shoulder * (keyLight * 0.07 + bounceLight * 0.035) + (fresnel - 0.04) * 0.35;
  // Broad fixed studio reflections add polish without animated sparkle in the editor.
  let uv = input.paintPoint / max(size, vec2f(1e-3));
  let streak = (uv.x * 0.42 + uv.y - 0.28) / 0.21;
  let sheen = exp(-streak * streak) * 0.024 * (0.3 + edge * 0.7);
  let shade = edge * (1.0 - max(facing, 0.0)) * 0.045 * optics.w;
  color *= 1.0 - min(shade, 0.15);
  color = mix(color, vec3f(1), clamp((rimReflection + sheen) * optics.w, 0.0, 0.85));
  let alpha = clamp(tint.a, 0.0, 1.0);
  return vec4f(clamp(color, vec3f(0), vec3f(1)) * alpha, alpha);
}

@fragment
fn glassFragment(input: VertexOutput) -> @location(0) vec4f {
  var fill = sampleLinearGradient(input.paintPoint, input.gradient.xy, input.gradient.zw, input.color0, input.color1);
  var stroke = sampleStroke(input);
  let fillLens = glassLens(input, input.fillGlass, input.fillOptics);
  let strokeLens = glassLens(input, input.strokeGlass, input.strokeOptics);
  if (input.fillGlass.x > 0.0) { fill = sampleLiquidGlass(input, fillLens, input.color0, input.fillGlass.z, input.fillOptics); }
  if (input.strokeGlass.x > 0.0) { stroke = sampleLiquidGlass(input, strokeLens, input.strokeColor0, input.strokeGlass.z, input.strokeOptics); }
  return rectangleColor(input, fill, stroke);
}

@fragment
fn imageGlassFragment(input: VertexOutput) -> @location(0) vec4f {
  let lens = glassLens(input, input.strokeGlass, input.strokeOptics);
  let stroke = sampleLiquidGlass(input, lens, input.strokeColor0, input.strokeGlass.z, input.strokeOptics);
  return rectangleColor(input, sampleImageFill(input), stroke);
}
