// Backdrop lens inspired by liquidGL's two-part bevel, corner blending,
// magnification, dispersion and tint ordering. Copyright (c) NaughtyDuk (MIT).
// See docs/licenses/liquidGL.txt. Lighting and filtering are adapted for a
// deterministic editor material; all distances remain in local CSS pixels.
@group(1) @binding(0) var glassBackdrop: texture_2d<f32>;
@group(1) @binding(1) var glassSampler: sampler;

fn backdropAt(pixel: vec2f) -> vec3f {
  return textureSampleLevel(glassBackdrop, glassSampler, pixel / vec2f(textureDimensions(glassBackdrop)), 0.0).rgb;
}

fn dispersedBackdrop(pixel: vec2f, chroma: vec2f) -> vec3f {
  if (dot(chroma, chroma) < 1e-6) { return backdropAt(pixel); }
  // Shorter wavelengths bend further. Keep the same filtering for all channels.
  return vec3f(backdropAt(pixel - chroma).r, backdropAt(pixel).g, backdropAt(pixel + chroma).b);
}

// Two symmetric hexagonal rings form a stable disk kernel. No random grain or
// frame-dependent jitter, and no sharp red/blue taps on top of frosted green.
const GLASS_DISK = array<vec2f, 12>(
  vec2f(0.45, 0), vec2f(0.225, 0.389711), vec2f(-0.225, 0.389711),
  vec2f(-0.45, 0), vec2f(-0.225, -0.389711), vec2f(0.225, -0.389711),
  vec2f(0.866025, 0.5), vec2f(0, 1), vec2f(-0.866025, 0.5),
  vec2f(-0.866025, -0.5), vec2f(0, -1), vec2f(0.866025, -0.5),
);

fn softenedBackdrop(pixel: vec2f, chroma: vec2f, axisX: vec2f, axisY: vec2f) -> vec3f {
  let center = dispersedBackdrop(pixel, chroma);
  if (dot(axisX, axisX) + dot(axisY, axisY) < 1e-6) { return center; }
  var color = center * 0.2;
  for (var i = 0u; i < 12u; i++) {
    let tap = GLASS_DISK[i];
    let weight = select(1.0 / 30.0, 0.1, i < 6u);
    color += dispersedBackdrop(pixel + axisX * tap.x + axisY * tap.y, chroma) * weight;
  }
  return color;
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

fn sampleLiquidGlass(input: VertexOutput, tint: vec4f, settings: vec3f, optics: vec4f) -> vec4f {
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
  let chroma = refraction * optics.z * boundaryFade;
  let blurX = glassToPixels(input, vec2f(settings.z * 2.0, 0));
  let blurY = glassToPixels(input, vec2f(0, settings.z * 2.0));
  var color = softenedBackdrop(pixel, chroma, blurX, blurY);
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
  var stroke = sampleLinearGradient(input.paintPoint, input.strokeGradient.xy, input.strokeGradient.zw, input.strokeColor0, input.strokeColor1);
  if (input.fillGlass.x > 0.0) { fill = sampleLiquidGlass(input, input.color0, input.fillGlass, input.fillOptics); }
  if (input.strokeGlass.x > 0.0) { stroke = sampleLiquidGlass(input, input.strokeColor0, input.strokeGlass, input.strokeOptics); }
  return rectangleColor(input, fill, stroke);
}
