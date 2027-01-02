// SPDX-License-Identifier: AGPL-3.0-only
import { RISE, type Land, type View } from './terrain-view'

// 参数地形的画面，照 style-assets 的 endfield/halftone-band：受光的白模，山是赚；低处铺方点，是亏，点越大亏得越多。
// 山的样子全是算出来的高度，不加假的碎石和褶皱。

export type Rgb = readonly [number, number, number]
/** 白模、墨点、现在这组的标记色。 */
export type TerrainColors = { clay: Rgb; ink: Rgb; mark: Rgb }

const DETAIL = 7

const VERTEX = `#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec3 place;
uniform sampler2D land;
uniform ivec2 size;
uniform vec2 halfSize;
uniform vec4 turn;
uniform vec2 zoom;
uniform float floorAt;
out vec2 cell;
out float lift;
out float known;
out float wall;
out vec3 normal;
vec2 at(ivec2 p) { return texelFetch(land, clamp(p, ivec2(0), size - 1), 0).rg; }
float cubic(float a, float b, float c, float d, float t) {
  return b + 0.5 * t * (c - a + t * (2.0 * a - 5.0 * b + 4.0 * c - d + t * (3.0 * (b - c) + d - a)));
}
float height(vec2 p) {
  ivec2 i = ivec2(floor(p));
  vec2 f = p - vec2(i);
  float rows[4];
  for (int r = 0; r < 4; r++)
    rows[r] = cubic(at(i + ivec2(-1, r - 1)).x, at(i + ivec2(0, r - 1)).x, at(i + ivec2(1, r - 1)).x, at(i + ivec2(2, r - 1)).x, f.x);
  float value = cubic(rows[0], rows[1], rows[2], rows[3], f.y);
  float a = at(i).x; float b = at(i + ivec2(1, 0)).x; float c = at(i + ivec2(0, 1)).x; float d = at(i + ivec2(1, 1)).x;
  return clamp(value, min(min(a, b), min(c, d)), max(max(a, b), max(c, d)));
}
void main() {
  vec2 span = vec2(max(size - 1, ivec2(1)));
  cell = place.xy * vec2(size - 1);
  lift = height(cell);
  vec2 f = fract(cell);
  ivec2 i = ivec2(floor(cell));
  known = mix(mix(at(i).y, at(i + ivec2(1, 0)).y, f.x), mix(at(i + ivec2(0, 1)).y, at(i + ivec2(1, 1)).y, f.x), f.y);
  float e = 0.35;
  vec2 unit = 2.0 * halfSize / span;
  float dx = (height(cell + vec2(e, 0.0)) - height(cell - vec2(e, 0.0))) / (2.0 * e * unit.x);
  float dz = size.y > 1 ? (height(cell + vec2(0.0, e)) - height(cell - vec2(0.0, e))) / (2.0 * e * unit.y) : 0.0;
  normal = normalize(vec3(-dx, 1.0, -dz));
  wall = place.z;
  float y = mix(lift, floorAt, place.z);
  vec2 ground = (place.xy - 0.5) * 2.0 * halfSize;
  float side = ground.x * turn.x - ground.y * turn.y;
  float near = ground.x * turn.y + ground.y * turn.x;
  gl_Position = vec4(side * zoom.x, (y * turn.z - near * turn.w) * zoom.y, -(near * turn.z + y * turn.w) * 0.3, 1.0);
}`

// openness：四周比自己高，光就进不来。sunlight：朝太阳走几步，被山挡住就在影子里。
// loss 大于 0 的地方铺方点，亏得越多点越大；赚的地方是干净的白。
const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
in vec2 cell;
in float lift;
in float known;
in float wall;
in vec3 normal;
uniform sampler2D land;
uniform ivec2 size;
uniform vec2 halfSize;
uniform vec3 clay;
uniform vec3 ink;
uniform vec3 mark;
uniform vec2 point;
uniform float rise;
uniform float floorAt;
uniform vec2 grain;
uniform float fine;
out vec4 color;
const vec3 SUN = normalize(vec3(-0.62, 0.62, 0.34));
float line(float value, float width) {
  float away = abs(fract(value - 0.5) - 0.5) / max(fwidth(value), 1e-5);
  return 1.0 - smoothstep(width - 0.5, width + 0.5, away);
}
float stroke(float value, float width) {
  return 1.0 - smoothstep(width - 0.5, width + 0.5, abs(value) / max(fwidth(value), 1e-5));
}
float ground(vec2 p) {
  vec2 q = clamp(p, vec2(0.0), vec2(size - 1));
  ivec2 i = min(ivec2(q), max(size - 2, ivec2(0)));
  vec2 f = smoothstep(0.0, 1.0, q - vec2(i));
  ivec2 j = min(i + 1, size - 1);
  return mix(mix(texelFetch(land, i, 0).r, texelFetch(land, ivec2(j.x, i.y), 0).r, f.x),
    mix(texelFetch(land, ivec2(i.x, j.y), 0).r, texelFetch(land, j, 0).r, f.x), f.y);
}
float openness(vec2 unit) {
  float shut = 0.0;
  for (int k = 0; k < 8; k++) {
    float a = float(k) * 0.7854 + 0.39;
    float reach = k % 2 == 0 ? 0.09 : 0.2;
    shut += clamp((ground(cell + vec2(cos(a), sin(a)) * reach / unit) - lift) / reach, 0.0, 1.0);
  }
  return 1.0 - shut / 8.0;
}
float sunlight(vec2 unit) {
  float clear = 1.0;
  vec2 way = SUN.xz / unit;
  for (int k = 1; k <= 12; k++) {
    float far = 0.045 * float(k);
    clear = min(clear, 0.5 + 9.0 * (lift + 0.012 + SUN.y * far - ground(cell + way * far)) / far * 0.12);
  }
  return smoothstep(0.0, 1.0, clear);
}
void main() {
  vec2 unit = 2.0 * halfSize / vec2(max(size - 1, ivec2(1)));
  float alpha = mix(0.1, 1.0, smoothstep(0.15, 0.85, known));
  if (wall > 0.0) {
    float deep = mix(lift, floorAt, wall);
    vec3 cut = clay * (0.5 - 0.3 * wall);
    cut = mix(cut, ink, line(deep / rise * 10.0, 0.5) * 0.22);
    alpha *= 1.0 - smoothstep(0.5, 1.0, wall);
    color = vec4(cut * alpha, alpha);
    return;
  }
  vec3 up = normalize(normal);
  float open = openness(unit);
  float lit = max(0.0, dot(up, SUN)) * sunlight(unit);
  vec3 shade = clay * (0.34 * open + 0.16 * up.y * open + 0.66 * lit);
  float slope = 1.0 - up.y;
  shade = mix(shade, ink, line(lift / rise * 20.0, 0.35) * (0.1 + 0.3 * smoothstep(0.02, 0.3, slope)) * known);
  vec2 place = cell * unit;
  vec2 mesh = mat2(0.7986, -0.6018, 0.6018, 0.7986) * place / fine;
  float loss = clamp(-lift / rise, 0.0, 1.0);
  float half_ = loss <= 0.0 ? 0.0 : 0.05 + 0.3 * loss;
  vec2 off = abs(fract(mesh) - 0.5);
  vec2 soft = max(fwidth(mesh), vec2(1e-5));
  vec2 inside = clamp((vec2(half_) - off) / soft + 0.5, 0.0, 1.0);
  float dot_ = inside.x * inside.y * step(1e-3, half_) * known;
  shade = mix(shade, ink, dot_ * 0.94);
  shade = mix(shade, ink, stroke(lift, 0.9) * 0.8 * known);
  float cross_ = max(stroke(cell.x - point.x, 0.8), stroke(cell.y - point.y, 0.8) * grain.y);
  shade = mix(shade, mark, cross_);
  color = vec4(shade * alpha, alpha);
}`

function compile(gl: WebGL2RenderingContext, type: number, source: string) {
  const shader = gl.createShader(type)!
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'shader')
  return shader
}

/** 地面一张细网，四边各一道往下垂的墙。 */
function meshOf({ cols, rows }: Land) {
  const across = Math.max(1, (cols - 1) * DETAIL)
  const along = Math.max(1, (rows - 1) * DETAIL)
  const points: number[] = []
  const faces: number[] = []
  for (let z = 0; z <= along; z++) for (let x = 0; x <= across; x++) points.push(x / across, z / along, 0)
  for (let z = 0; z < along; z++)
    for (let x = 0; x < across; x++) {
      const a = z * (across + 1) + x
      faces.push(a, a + 1, a + across + 1, a + 1, a + across + 2, a + across + 1)
    }
  const surface = faces.length
  const wall = (count: number, spot: (t: number) => readonly [number, number]) => {
    for (let step = 0; step <= count; step++) {
      const from = points.length / 3
      const [x, z] = spot(step / count)
      points.push(x, z, 0, x, z, 1)
      if (step < count) faces.push(from, from + 1, from + 2, from + 1, from + 3, from + 2)
    }
  }
  wall(across, (t) => [t, 0])
  wall(across, (t) => [t, 1])
  wall(along, (t) => [0, t])
  wall(along, (t) => [1, t])
  return { points: new Float32Array(points), faces: new Uint32Array(faces), surface }
}

export type TerrainGl = {
  draw(
    view: View,
    data: Float32Array,
    point: readonly [number, number],
    colors: TerrainColors,
    pixels: readonly [number, number],
  ): void
  dispose(): void
}

/** 开不出 WebGL2 交 null。 */
export function terrainGl(canvas: HTMLCanvasElement, land: Land): TerrainGl | null {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: true, premultipliedAlpha: true })
  if (!gl) return null
  const program = gl.createProgram()
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX))
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT))
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'program')
  const mesh = meshOf(land)
  const array = gl.createVertexArray()
  gl.bindVertexArray(array)
  const points = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, points)
  gl.bufferData(gl.ARRAY_BUFFER, mesh.points, gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0)
  const faces = gl.createBuffer()
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, faces)
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.faces, gl.STATIC_DRAW)
  const texture = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
  const seat = (name: string) => gl.getUniformLocation(program, name)
  const seats = {
    size: seat('size'),
    halfSize: seat('halfSize'),
    turn: seat('turn'),
    zoom: seat('zoom'),
    floorAt: seat('floorAt'),
    clay: seat('clay'),
    ink: seat('ink'),
    mark: seat('mark'),
    fine: seat('fine'),
    point: seat('point'),
    rise: seat('rise'),
    grain: seat('grain'),
  }
  return {
    draw(view, data, point, colors, [width, height]) {
      gl.viewport(0, 0, width, height)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      gl.useProgram(program)
      gl.bindVertexArray(array)
      gl.bindTexture(gl.TEXTURE_2D, texture)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, land.cols, land.rows, 0, gl.RG, gl.FLOAT, data)
      gl.uniform2i(seats.size, land.cols, land.rows)
      gl.uniform2f(seats.halfSize, land.halfX, land.halfZ)
      gl.uniform4f(seats.turn, Math.cos(view.yaw), Math.sin(view.yaw), Math.cos(view.pitch), Math.sin(view.pitch))
      gl.uniform2f(seats.zoom, (view.scale * 2) / view.width, (view.scale * 2) / view.height)
      gl.uniform1f(seats.floorAt, -RISE * 1.5)
      gl.uniform3f(seats.clay, ...colors.clay)
      gl.uniform3f(seats.ink, ...colors.ink)
      gl.uniform3f(seats.mark, ...colors.mark)
      // 点距按屏幕上的大小定：面板再小，点也看得清。
      gl.uniform1f(seats.fine, 15 / view.scale)
      gl.uniform2f(seats.point, ...point)
      gl.uniform1f(seats.rise, RISE)
      gl.uniform2f(seats.grain, 1, land.rows > 1 ? 1 : 0)
      gl.enable(gl.DEPTH_TEST)
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      gl.drawElements(gl.TRIANGLES, mesh.surface, gl.UNSIGNED_INT, 0)
      gl.drawElements(gl.TRIANGLES, mesh.faces.length - mesh.surface, gl.UNSIGNED_INT, mesh.surface * 4)
    },
    dispose() {
      gl.deleteTexture(texture)
      gl.deleteBuffer(points)
      gl.deleteBuffer(faces)
      gl.deleteVertexArray(array)
      gl.deleteProgram(program)
    },
  }
}
