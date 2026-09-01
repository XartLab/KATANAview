export const GPU_GLOW_SHADER = /* wgsl */ `
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var sourceSampler: sampler;

@fragment fn fs_main(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let size = vec2f(textureDimensions(source));
  let uv = position.xy / size;
  let texel = 1.0 / size;
  let offsets = array<vec2f, 9>(
    vec2f(-1.0, -1.0), vec2f(0.0, -1.0), vec2f(1.0, -1.0),
    vec2f(-1.0, 0.0), vec2f(0.0, 0.0), vec2f(1.0, 0.0),
    vec2f(-1.0, 1.0), vec2f(0.0, 1.0), vec2f(1.0, 1.0),
  );
  var glow = vec3f(0.0);
  var alpha = 0.0;
  for (var index = 0u; index < 9u; index += 1u) {
    let sampleColor = textureSampleLevel(source, sourceSampler, uv + offsets[index] * texel, 0.0);
    let weight = select(0.5, 1.0, index == 4u);
    glow += sampleColor.rgb * sampleColor.a * weight;
    alpha += sampleColor.a * weight;
  }
  return vec4f(glow / 5.0, clamp(alpha / 5.0, 0.0, 1.0));
}
`

export const GPU_COMPOSITE_SHADER = /* wgsl */ `
@group(0) @binding(0) var base: texture_2d<f32>;
@group(0) @binding(1) var glow: texture_2d<f32>;
@group(0) @binding(2) var baseSampler: sampler;
@group(0) @binding(3) var glowSampler: sampler;

@fragment fn fs_main(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let size = vec2f(textureDimensions(base));
  let uv = position.xy / size;
  let baseColor = textureSampleLevel(base, baseSampler, uv, 0.0);
  let glowColor = textureSampleLevel(glow, glowSampler, uv, 0.0);
  let rgb = baseColor.rgb + glowColor.rgb * glowColor.a * 0.7;
  return vec4f(rgb, max(baseColor.a, glowColor.a * 0.35));
}
`
