// SPDX-License-Identifier: AGPL-3.0-only

// 参数地图的着色器。画法蒸馏自《终末地》游戏内地图：发光等高线把山织出来，山脊最亮，往下沉进黑里；
// 亏的地方是一片浮着的点阵；当前位置一道光柱。代码原创，没有搬别人的。

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
`

const CAMERA = `
uniform vec4 turn;
uniform vec4 lens;
uniform vec2 planes;
vec4 seen(vec3 p) {
  float side = p.x * turn.x - p.z * turn.y;
  float near = p.x * turn.y + p.z * turn.x;
  float up = p.y * turn.z - near * turn.w;
  float d = lens.z - near * turn.z - p.y * turn.w;
  return vec4(side * lens.x, up * lens.y - lens.w * d, (planes.y + planes.x) / (planes.y - planes.x) * d - 2.0 * planes.x * planes.y / (planes.y - planes.x), d);
}
vec3 eye() {
  float flat_ = lens.z * turn.z;
  return vec3(flat_ * turn.y, lens.z * turn.w, flat_ * turn.x);
}
`

export const QUAD_VS = `${HEAD}
out vec2 uv;
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  uv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}`

/** 先把格子插成一张细的高度图：r 高矮，g 净盈亏（按尺归一），b 有成交没有，a 是不是空格（0 笔或跑不出）。 */
export const FIELD_FS = `${HEAD}
in vec2 uv;
uniform sampler2D land;
uniform ivec2 size;
out vec4 color;
vec4 at(ivec2 p) { return texelFetch(land, clamp(p, ivec2(0), size - 1), 0); }
float cubic(float a, float b, float c, float d, float t) {
  return b + 0.5 * t * (c - a + t * (2.0 * a - 5.0 * b + 4.0 * c - d + t * (3.0 * (b - c) + d - a)));
}
void main() {
  vec2 cell = uv * vec2(size - 1);
  ivec2 i = ivec2(floor(cell));
  vec2 f = cell - vec2(i);
  vec2 rows[4];
  for (int r = 0; r < 4; r++) {
    vec4 a = at(i + ivec2(-1, r - 1)); vec4 b = at(i + ivec2(0, r - 1));
    vec4 c = at(i + ivec2(1, r - 1)); vec4 d = at(i + ivec2(2, r - 1));
    rows[r] = vec2(cubic(a.r, b.r, c.r, d.r, f.x), cubic(a.g, b.g, c.g, d.g, f.x));
  }
  vec4 a = at(i); vec4 b = at(i + ivec2(1, 0)); vec4 c = at(i + ivec2(0, 1)); vec4 d = at(i + ivec2(1, 1));
  vec2 low = min(min(a.rg, b.rg), min(c.rg, d.rg));
  vec2 high = max(max(a.rg, b.rg), max(c.rg, d.rg));
  float h = clamp(cubic(rows[0].x, rows[1].x, rows[2].x, rows[3].x, f.y), low.x, high.x);
  float v = clamp(cubic(rows[0].y, rows[1].y, rows[2].y, rows[3].y, f.y), low.y, high.y);
  float traded = mix(mix(a.b, b.b, f.x), mix(c.b, d.b, f.x), f.y);
  float empty = mix(mix(a.a, b.a, f.x), mix(c.a, d.a, f.x), f.y);
  color = vec4(h, v, traded, empty);
}`

const FIELD = `
uniform sampler2D field;
uniform vec2 halfSize;
uniform float rise;
uniform float skirt;
vec4 land(vec2 at) { return textureLod(field, clamp(at, 0.0, 1.0), 0.0); }
float outside(vec2 at) {
  vec2 past = max(vec2(0.0), abs(at - 0.5) - 0.5) * 2.0 * halfSize;
  return clamp(length(past) / skirt, 0.0, 1.0);
}
float top(vec2 at) {
  float away = outside(at);
  float fall = pow(1.0 - away, 3.0);
  return land(at).r * rise * fall;
}
`

export const LAND_VS = `${HEAD}${CAMERA}${FIELD}
layout(location = 0) in vec2 place;
out vec2 at;
out vec3 world;
out vec3 normal;
void main() {
  vec2 wide = (place - 0.5) * 2.0 * (halfSize + skirt);
  at = wide / (2.0 * halfSize) + 0.5;
  float y = top(at);
  vec2 e = vec2(0.016);
  vec2 q = e / (2.0 * halfSize);
  float dx = (top(at + vec2(q.x, 0.0)) - top(at - vec2(q.x, 0.0))) / (2.0 * e.x);
  float dz = (top(at + vec2(0.0, q.y)) - top(at - vec2(0.0, q.y))) / (2.0 * e.y);
  normal = normalize(vec3(-dx, 1.0, dz));
  world = vec3(wide.x, y, -wide.y);
  gl_Position = seen(world);
}`

/** 山体。空格直接挖穿露底网；保本线用白线配暗边单独画清；occluded 遍只画被山挡住的深坑透视轮廓。 */
export const LAND_FS = `${HEAD}${CAMERA}${FIELD}
in vec2 at;
in vec3 world;
in vec3 normal;
uniform vec3 gold;
uniform vec3 pale;
uniform vec3 stone;
uniform vec3 dust;
uniform vec3 mark;
uniform vec3 ink;
uniform vec2 steps;
uniform float topMoney;
uniform float loss;
uniform float span;
uniform vec2 rich;
uniform vec2 cells;
uniform vec2 point;
uniform float pixel;
uniform float xray;
uniform float occluded;
out vec4 color;
float stroke(float value, float width) {
  return 1.0 - smoothstep(width - 0.6, width + 0.6, abs(value) / max(fwidth(value), 1e-6));
}
void main() {
  float away = outside(at);
  vec4 here = land(at);
  // Carve out zero-trade or failed cells so the sunken floor grid and sparse empty markers show through.
  if (away < 0.001 && here.a > 0.52 && here.b < 0.48) discard;
  float h = world.y / rise;
  float known = here.b * (1.0 - smoothstep(0.0, 0.55, away));
  float inside = 1.0 - step(0.001, away);
  float win = smoothstep(0.0, 0.012, here.g) * inside;
  float money = away > 0.0 ? here.g - (here.r - h) * span : here.g;
  vec2 gap = mix(steps, rich, win);
  float crowd = clamp(1.4 - fwidth(money) / gap.x * 2.2, 0.0, 1.0);
  float thin = (1.0 - smoothstep(0.0, 1.0, abs(fract(money / gap.x - 0.5) - 0.5) * gap.x / max(fwidth(money), 1e-7) / pixel)) * crowd;
  float bold = 1.0 - smoothstep(0.1, 1.2, abs(fract(money / gap.y - 0.5) - 0.5) * gap.y / max(fwidth(money), 1e-7) / pixel);
  bold *= step(0.5, abs(money / gap.y));

  // Second pass (depth > buffer): render X-ray contours for loss pits occluded behind foreground peaks.
  if (occluded > 0.5) {
    if (inside < 0.5 || here.g >= 0.0 || here.b < 0.5) discard;
    float pit = clamp(-here.g / max(loss, 1e-5), 0.0, 1.0);
    float gate = xray > 0.5 ? smoothstep(0.02, 0.18, pit) : smoothstep(0.35, 0.72, pit);
    if (gate < 0.01) discard;
    vec2 g = at * (cells - 1.0);
    float dash = step(0.38, fract((g.x + g.y) * 1.5));
    float pitRing = 1.0 - smoothstep(0.35 * pixel, 1.15 * pixel, abs(fract(pit * 4.0 - 0.5) - 0.5) / max(fwidth(pit * 4.0), 1e-5));
    float contour = max(pitRing * 0.95, max(bold * 0.8, thin * 0.4)) * mix(dash, 1.0, xray * 0.65);
    float body = mix(0.14 * pit * pit, 0.42 * pit, xray);
    float strength = mix(0.55, 1.15, xray);
    vec3 ghost = mix(dust, pale, 0.25 * pit) * (contour + body) * gate * strength * smoothstep(0.45, 0.85, here.b);
    color = vec4(min(ghost, vec3(2.4)), 1.0);
    return;
  }

  vec3 n = normalize(normal);
  vec3 v = normalize(eye() - world);
  float rim = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 2.6);
  // Break-even contour (net PnL = 0): crisp chalk-white line matching the left Altitude bar with dark halo.
  float validZero = inside * smoothstep(0.5, 0.82, here.b);
  float zeroDist = abs(here.g) / max(fwidth(here.g), 1e-6);
  float zeroHalo = (1.0 - smoothstep(1.0 * pixel, 2.4 * pixel, zeroDist)) * validZero;
  float zeroCore = (1.0 - smoothstep(0.45 * pixel, 1.1 * pixel, zeroDist)) * validZero;
  thin *= 1.0 - zeroHalo * 0.9;
  bold *= 1.0 - zeroHalo * 0.9;

  float deep = smoothstep(0.02, 0.62, h);
  float crest = clamp(here.g / topMoney, 0.0, 1.0);
  vec3 warm = mix(gold, pale, crest * crest);
  vec3 glow = warm * (bold * (0.9 + 1.5 * crest) + thin * (0.3 + 0.5 * crest));
  glow += warm * rim * (0.35 + 1.2 * crest);
  glow += gold * (0.03 + 0.09 * crest);
  // In X-ray mode, soften foreground profit faces so occluded loss pits behind them read clearly.
  glow *= mix(1.0, 0.44, xray);
  vec3 cold = stone * (bold * (0.1 + 0.62 * deep * deep) + thin * (0.02 + 0.2 * deep * deep));
  cold += mix(dust, stone, deep) * rim * (0.05 + 0.4 * deep);
  vec3 light = mix(cold, glow, win);
  light *= 1.0 - zeroHalo * 0.76;
  light += ink * zeroCore * 1.05;
  vec2 grid = at * (cells - 1.0);
  vec2 cut = vec2(stroke(grid.x - point.x, 0.7 * pixel), cells.y > 1.0 ? stroke(grid.y - point.y, 0.7 * pixel) : 0.0);
  vec2 dash = step(0.42, fract(grid.yx * 1.5));
  light += mark * max(cut.x * dash.x, cut.y * dash.y) * 0.85 * inside;
  float show = smoothstep(0.1, 0.9, known);
  light *= away > 0.0 ? show * 0.55 * pow(1.0 - away, 2.5) : show;
  bool bad = any(isnan(light)) || any(isinf(light));
  color = vec4(bad ? vec3(0.0) : min(light, vec3(12.0)), 1.0);
}`

/** 地面：参数坐标网，每格一点，每五格一个十字，一直铺到画面外。 */
export const FLOOR_VS = `${HEAD}${CAMERA}
out vec2 ground;
void main() {
  vec2 p = vec2(gl_VertexID % 2 == 0 ? -1.0 : 1.0, gl_VertexID < 2 ? -1.0 : 1.0) * 5.0;
  ground = p;
  gl_Position = seen(vec3(p.x, -0.004, p.y));
}`

export const FLOOR_FS = `${HEAD}
in vec2 ground;
uniform sampler2D field;
uniform vec2 halfSize;
uniform vec2 cells;
uniform vec3 stone;
uniform float pixel;
out vec4 color;
void main() {
  vec2 unit = 2.0 * halfSize / max(cells - 1.0, vec2(1.0));
  if (cells.y < 2.0) unit.y = unit.x;
  vec2 grid = (ground + halfSize) / unit;
  vec2 px = fwidth(grid);
  vec2 near = (fract(grid + 0.5) - 0.5) / px;
  float distPx = length(near);
  float dot_ = 1.0 - smoothstep(0.5 * pixel, 1.3 * pixel, distPx);
  vec2 five = (fract(grid / 5.0 + 0.5) - 0.5) * 5.0 / px;
  vec2 a = abs(five);
  float arm = 4.5 * pixel;
  float plus = max(step(a.x, 0.6 * pixel) * step(a.y, arm), step(a.y, 0.6 * pixel) * step(a.x, arm));
  float far = length(ground / (halfSize + 0.9));
  float fade = exp(-far * far * 1.1);
  vec3 outColor = stone * (dot_ * 0.22 + plus * 0.75) * fade;

  // Inside the grid, render sparse recessed hollow dots and rim outline across carved empty-cell cavities.
  vec2 at = vec2(ground.x / (2.0 * halfSize.x) + 0.5, 0.5 - ground.y / (2.0 * halfSize.y));
  if (at.x >= 0.0 && at.x <= 1.0 && at.y >= 0.0 && at.y <= 1.0) {
    vec4 here = textureLod(field, at, 0.0);
    float voidArea = smoothstep(0.45, 0.72, here.a) * (1.0 - smoothstep(0.42, 0.65, here.b));
    float ring = 1.0 - smoothstep(0.35 * pixel, 0.95 * pixel, abs(distPx - 1.8 * pixel));
    float rimLine = 1.0 - smoothstep(0.55 * pixel, 1.4 * pixel, abs(here.a - 0.52) / max(fwidth(here.a), 1e-5));
    float rimMask = smoothstep(0.1, 0.6, here.a) * (1.0 - smoothstep(0.75, 0.95, here.a));
    outColor += stone * (ring * 0.15 * voidArea + dot_ * 0.06 * voidArea + rimLine * rimMask * 0.26);
  }
  color = vec4(outColor, 1.0);
}`

/** 点阵：亏的地方，每格中间那颗是真跑过的一组，四周的细点只是把它铺开。occluded 遍透出山后深坑。 */
export const DUST_VS = `${HEAD}${CAMERA}${FIELD}
uniform ivec2 dots;
uniform float now;
uniform float pixel;
uniform float loss;
uniform float xray;
uniform float occluded;
uniform vec3 dust;
uniform vec3 pale;
out vec3 tint;
float chance(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  ivec2 i = ivec2(gl_VertexID % dots.x, gl_VertexID / dots.x);
  vec2 at = vec2(i) / vec2(max(dots - 1, ivec2(1)));
  bool real = i.x % 5 == 0 && i.y % 5 == 0;
  vec4 here = land(at);
  float bad = clamp(-here.g / max(loss, 1e-5), 0.0, 1.0);
  float traded = smoothstep(0.55, 0.85, here.b);
  float seed = chance(vec2(i));
  float wave = sin(now * 0.9 + at.x * 9.0 - at.y * 7.0 + seed * 2.5) * 0.5 + 0.5;
  float y = top(at) + 0.006 + (0.012 + 0.05 * bad) * wave * (0.3 + 0.7 * seed);
  gl_Position = seen(vec3((at.x - 0.5) * 2.0 * halfSize.x, y, (0.5 - at.y) * 2.0 * halfSize.y));
  float show = step(0.0001, bad) * traded * smoothstep(1.02, 0.0, seed * (1.0 - 0.75 * bad));
  if (occluded > 0.5) {
    float pitGate = xray > 0.5 ? smoothstep(0.02, 0.2, bad) : smoothstep(0.35, 0.75, bad);
    show *= pitGate * mix(0.42, 0.92, xray);
  }
  float size = (0.9 + 0.9 * bad) * pixel * (real ? 1.9 : 1.0) * (occluded > 0.5 && real ? 1.2 : 1.0);
  gl_PointSize = max(1.0, size * 4.2 / gl_Position.w);
  tint = mix(dust, pale, (occluded > 0.5 ? 0.28 : 0.12) * wave * bad) * show * (0.06 + 0.62 * bad * bad + 0.28 * wave * bad) * (real ? 1.5 : 1.0);
}`

export const DUST_FS = `${HEAD}
in vec3 tint;
out vec4 color;
void main() { color = vec4(tint, 0.0); }`

/** 光柱和脚下的圈。part 0 是光柱，1 是圈。 */
export const BEAM_VS = `${HEAD}${CAMERA}
uniform vec3 foot;
uniform float part;
uniform float aspect;
out vec2 uv;
void main() {
  vec2 p = vec2(gl_VertexID % 2 == 0 ? -1.0 : 1.0, gl_VertexID < 2 ? 0.0 : 1.0);
  if (part < 0.5) {
    vec4 low = seen(foot);
    vec4 high = seen(foot + vec3(0.0, 0.85, 0.0));
    gl_Position = mix(low, high, p.y);
    gl_Position.x += p.x * 0.05 * gl_Position.w / aspect;
    gl_Position.z -= 0.02 * gl_Position.w;
    uv = p;
  } else {
    vec2 q = vec2(p.x, p.y * 2.0 - 1.0);
    vec4 at = seen(foot);
    gl_Position = at;
    gl_Position.xy += vec2(q.x / aspect, q.y * 0.62) * 0.11 * at.w;
    gl_Position.z -= 0.03 * at.w;
    uv = q;
  }
}`

export const BEAM_FS = `${HEAD}
in vec2 uv;
uniform vec3 mark;
uniform float part;
uniform float pulse;
out vec4 color;
void main() {
  float light;
  if (part < 0.5) {
    float side = abs(uv.x);
    float wide = mix(0.1, 0.035, uv.y);
    float core = 1.0 - smoothstep(wide * 0.5, wide, side);
    float haze = exp(-side * side * 16.0) * 0.28;
    light = (core * 2.2 + haze) * pow(clamp(1.0 - uv.y, 0.0, 1.0), 1.5);
  } else {
    float r = length(uv);
    float soft = fwidth(r);
    float ring = 1.0 - smoothstep(0.02, 0.02 + soft * 1.5, abs(r - 0.4));
    float dot_ = 1.0 - smoothstep(0.11, 0.11 + soft * 1.5, r);
    float wave = fract(pulse);
    float ripple = (1.0 - smoothstep(0.0, soft * 2.0, abs(r - 0.4 - 0.5 * wave))) * (1.0 - wave) * step(0.001, pulse);
    light = ring * 1.8 + dot_ * 2.4 + ripple * 0.9 + exp(-r * r * 5.0) * 0.35 * step(r, 1.0);
  }
  color = vec4(mark * light, 0.0);
}`

export const BLUR_FS = `${HEAD}
in vec2 uv;
uniform sampler2D image;
uniform vec2 way;
out vec4 color;
void main() {
  vec3 sum = textureLod(image, uv, 0.0).rgb * 0.1964;
  sum += (textureLod(image, uv + way * 1.4117, 0.0).rgb + textureLod(image, uv - way * 1.4117, 0.0).rgb) * 0.2969;
  sum += (textureLod(image, uv + way * 3.2941, 0.0).rgb + textureLod(image, uv - way * 3.2941, 0.0).rgb) * 0.0945;
  sum += (textureLod(image, uv + way * 5.1765, 0.0).rgb + textureLod(image, uv - way * 5.1765, 0.0).rgb) * 0.0104;
  color = vec4(sum, 1.0);
}`

/** 收尾：叠辉光，压暗四角。shift 大于 0 时画面按方块错位，是换一片地时的过场。 */
export const FINISH_FS = `${HEAD}
in vec2 uv;
uniform sampler2D image;
uniform sampler2D close_;
uniform sampler2D wide;
uniform vec3 under;
uniform vec2 screen;
uniform float shift;
uniform float beat;
out vec4 color;
float chance(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  vec2 at = uv;
  float cut = 1.0;
  if (shift > 0.001) {
    vec2 tile = floor(uv * screen / vec2(112.0, 56.0));
    float luck = chance(tile + floor(beat * 14.0));
    float hit = step(1.0 - shift * 0.75, luck);
    at.x += hit * (chance(tile.yx + 3.0) - 0.5) * 0.16 * shift;
    cut = 1.0 - hit * step(0.72, chance(tile * 1.7 + 9.0)) * 0.9;
  }
  vec3 light = textureLod(image, at, 0.0).rgb + textureLod(close_, at, 0.0).rgb * 0.75 + textureLod(wide, at, 0.0).rgb * 0.7;
  light = 1.0 - exp(-light * 1.25);
  vec2 off = (uv - 0.5) * vec2(1.0, 0.86);
  light *= cut * (1.0 - 0.75 * smoothstep(0.34, 0.78, length(off)));
  light += (chance(gl_FragCoord.xy) - 0.5) * 0.012;
  color = vec4(under + light, 1.0);
}`
