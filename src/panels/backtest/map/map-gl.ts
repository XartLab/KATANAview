// SPDX-License-Identifier: AGPL-3.0-only
import { isSoftwareRenderer } from '../../kit/gpu-info'
import {
  BEAM_FS,
  BEAM_VS,
  BLUR_FS,
  DUST_FS,
  DUST_VS,
  FIELD_FS,
  FINISH_FS,
  FLOOR_FS,
  FLOOR_VS,
  LAND_FS,
  LAND_VS,
  QUAD_VS,
} from './map-shaders'
import { FAR, groundOf, NEAR, RISE, SKIRT, type Land, type View } from './map-view'

export type Rgb = readonly [number, number, number]
export type MapColors = Record<'under' | 'gold' | 'pale' | 'stone' | 'dust' | 'mark' | 'ink', Rgb>

export type Frame = {
  view: View
  /** 每格四个数：高矮（0 到 1）、净盈亏、有成交没有、是不是空格。 */
  data: Float32Array
  /** 细线和粗线各隔多少钱。 */
  steps: readonly [number, number]
  /** 赚钱那一片另用细一号的线距，看得出坡。 */
  rich: readonly [number, number]
  /** 高矮从 0 到 1 一共是多少钱。 */
  span: number
  /** 最多赚多少。 */
  best: number
  /** 亏到多少算最重。 */
  loss: number
  point: readonly [number, number]
  /** 点那儿的高矮。 */
  lift: number
  now: number
  pulse: number
  shift: number
  ratio: number
  /** 透视模式：让前面山峰变通透，山后深坑完整透出。 */
  xray: boolean
}

export type MapGl = {
  /** 没显卡，由处理器画。 */ readonly software: boolean
  resize(width: number, height: number): void
  draw(frame: Frame): void
  dispose(): void
}

const FIELD_SIZE = 512
const MESH = [280, 240] as const
/** 每格之间铺几颗点。 */
const DOTS = 5

function programOf(gl: WebGL2RenderingContext, vertex: string, fragment: string) {
  const program = gl.createProgram()
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'shader')
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'program')
  const seats = new Map<string, WebGLUniformLocation | null>()
  return {
    program,
    at(name: string) {
      if (!seats.has(name)) seats.set(name, gl.getUniformLocation(program, name))
      return seats.get(name) ?? null
    },
  }
}

/** 开不出 WebGL2 或浮点画布，交 null。 */
export function mapGl(canvas: HTMLCanvasElement, land: Land, colors: MapColors): MapGl | null {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' })
  if (!gl || !gl.getExtension('EXT_color_buffer_float')) return null
  const programs = {
    field: programOf(gl, QUAD_VS, FIELD_FS),
    land: programOf(gl, LAND_VS, LAND_FS),
    floor: programOf(gl, FLOOR_VS, FLOOR_FS),
    dust: programOf(gl, DUST_VS, DUST_FS),
    beam: programOf(gl, BEAM_VS, BEAM_FS),
    blur: programOf(gl, QUAD_VS, BLUR_FS),
    finish: programOf(gl, QUAD_VS, FINISH_FS),
  }
  type Part = (typeof programs)[keyof typeof programs]
  const empty = gl.createVertexArray()
  const mesh = gl.createVertexArray()
  const buffers = [gl.createBuffer(), gl.createBuffer()]
  const [across, along] = MESH
  {
    const places = new Float32Array((across + 1) * (along + 1) * 2)
    for (let z = 0, n = 0; z <= along; z++)
      for (let x = 0; x <= across; x++) {
        places[n++] = x / across
        places[n++] = z / along
      }
    const faces = new Uint32Array(across * along * 6)
    for (let z = 0, n = 0; z < along; z++)
      for (let x = 0; x < across; x++) {
        const a = z * (across + 1) + x
        const b = a + across + 1
        faces.set([a, a + 1, b, a + 1, b + 1, b], n)
        n += 6
      }
    gl.bindVertexArray(mesh)
    gl.bindBuffer(gl.ARRAY_BUFFER, buffers[0]!)
    gl.bufferData(gl.ARRAY_BUFFER, places, gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffers[1]!)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, faces, gl.STATIC_DRAW)
  }
  const textureOf = (smooth: boolean) => {
    const texture = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, texture)
    const filter = smooth ? gl.LINEAR : gl.NEAREST
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    return texture
  }
  const targetOf = () => ({ texture: textureOf(true), frame: gl.createFramebuffer(), width: 1, height: 1 })
  const sizeTarget = (target: ReturnType<typeof targetOf>, width: number, height: number) => {
    target.width = Math.max(1, Math.round(width))
    target.height = Math.max(1, Math.round(height))
    gl.bindTexture(gl.TEXTURE_2D, target.texture)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, target.width, target.height, 0, gl.RGBA, gl.HALF_FLOAT, null)
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.frame)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.texture, 0)
  }
  const cellsTexture = textureOf(false)
  const field = targetOf()
  sizeTarget(field, land.cols > 1 ? FIELD_SIZE : 1, land.rows > 1 ? FIELD_SIZE : 1)
  const scene = targetOf()
  const blurs = [targetOf(), targetOf(), targetOf(), targetOf()] as const
  const soft = { frame: gl.createFramebuffer(), color: gl.createRenderbuffer(), depth: gl.createRenderbuffer() }
  // 没显卡时全由处理器画：不抗锯齿，画布也减半，省出来的留给图表和回测。
  const debug = gl.getExtension('WEBGL_debug_renderer_info')
  const software = isSoftwareRenderer(String(gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER)))
  const samples = software ? 0 : Math.min(4, gl.getParameter(gl.MAX_SAMPLES) as number)

  const use = (part: Part, textures: readonly (readonly [string, WebGLTexture])[] = []) => {
    gl.useProgram(part.program)
    textures.forEach(([name, texture], unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit)
      gl.bindTexture(gl.TEXTURE_2D, texture)
      gl.uniform1i(part.at(name), unit)
    })
  }
  const paint = (part: Part, names: readonly (keyof MapColors)[]) => {
    for (const name of names) gl.uniform3f(part.at(name), ...colors[name])
  }
  const aim = (part: Part, view: View) => {
    const { yaw, pitch, dist, focal, width, height, drop } = view
    gl.uniform4f(part.at('turn'), Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch))
    gl.uniform4f(part.at('lens'), (2 * focal) / width, (2 * focal) / height, dist, (2 * drop) / height)
    gl.uniform2f(part.at('planes'), NEAR, FAR)
  }
  const shape = (part: Part) => {
    gl.uniform2f(part.at('halfSize'), land.halfX, land.halfZ)
    gl.uniform1f(part.at('rise'), RISE)
    gl.uniform1f(part.at('skirt'), SKIRT)
  }
  const onto = (target: { frame: WebGLFramebuffer | null; width: number; height: number }) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.frame)
    gl.viewport(0, 0, target.width, target.height)
  }
  const blur = (from: WebGLTexture, to: (typeof blurs)[number], x: number, y: number) => {
    onto(to)
    use(programs.blur, [['image', from]])
    gl.uniform2f(programs.blur.at('way'), x / to.width, y / to.height)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  return {
    software,
    resize(width, height) {
      sizeTarget(scene, width, height)
      blurs.forEach((target, index) => sizeTarget(target, width / (index < 2 ? 2 : 8), height / (index < 2 ? 2 : 8)))
      gl.bindRenderbuffer(gl.RENDERBUFFER, soft.color)
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA16F, scene.width, scene.height)
      gl.bindRenderbuffer(gl.RENDERBUFFER, soft.depth)
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, scene.width, scene.height)
      gl.bindFramebuffer(gl.FRAMEBUFFER, soft.frame)
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, soft.color)
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, soft.depth)
    },
    draw({ view, data, steps, rich, span, best, loss, point, lift, now, pulse, shift, ratio, xray }) {
      gl.bindVertexArray(empty)
      gl.disable(gl.BLEND)
      gl.disable(gl.DEPTH_TEST)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, cellsTexture)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, land.cols, land.rows, 0, gl.RGBA, gl.FLOAT, data)
      onto(field)
      use(programs.field, [['land', cellsTexture]])
      gl.uniform2i(programs.field.at('size'), land.cols, land.rows)
      gl.drawArrays(gl.TRIANGLES, 0, 3)

      onto({ frame: soft.frame, width: scene.width, height: scene.height })
      gl.clearColor(0, 0, 0, 1)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      gl.enable(gl.DEPTH_TEST)
      gl.depthMask(true)
      const xrayFlag = xray ? 1 : 0
      gl.depthFunc(gl.LEQUAL)
      use(programs.land, [['field', field.texture]])
      aim(programs.land, view)
      shape(programs.land)
      paint(programs.land, ['gold', 'pale', 'stone', 'dust', 'mark', 'ink'])
      gl.uniform2f(programs.land.at('steps'), ...steps)
      gl.uniform1f(programs.land.at('topMoney'), best)
      gl.uniform1f(programs.land.at('loss'), loss)
      gl.uniform1f(programs.land.at('span'), span)
      gl.uniform2f(programs.land.at('rich'), ...rich)
      gl.uniform2f(programs.land.at('cells'), land.cols, land.rows)
      gl.uniform2f(programs.land.at('point'), ...point)
      gl.uniform1f(programs.land.at('pixel'), ratio)
      gl.uniform1f(programs.land.at('xray'), xrayFlag)
      gl.uniform1f(programs.land.at('occluded'), 0)
      gl.bindVertexArray(mesh)
      gl.drawElements(gl.TRIANGLES, across * along * 6, gl.UNSIGNED_INT, 0)

      // 下面都是光：只加亮，不挡后面的。
      gl.bindVertexArray(empty)
      gl.depthMask(false)
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE)
      use(programs.floor, [['field', field.texture]])
      aim(programs.floor, view)
      paint(programs.floor, ['stone'])
      gl.uniform2f(programs.floor.at('halfSize'), land.halfX, land.halfZ)
      gl.uniform2f(programs.floor.at('cells'), land.cols, land.rows)
      gl.uniform1f(programs.floor.at('pixel'), ratio)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)

      const wide = (land.cols - 1) * DOTS + 1
      const long = (land.rows - 1) * DOTS + 1
      use(programs.dust, [['field', field.texture]])
      aim(programs.dust, view)
      shape(programs.dust)
      paint(programs.dust, ['dust', 'pale'])
      gl.uniform2i(programs.dust.at('dots'), wide, long)
      gl.uniform1f(programs.dust.at('now'), now / 1000)
      gl.uniform1f(programs.dust.at('pixel'), ratio * Math.min(1, view.focal / 1150))
      gl.uniform1f(programs.dust.at('loss'), loss)
      gl.uniform1f(programs.dust.at('xray'), xrayFlag)
      gl.uniform1f(programs.dust.at('occluded'), 0)
      gl.drawArrays(gl.POINTS, 0, wide * long)

      // 被前面山峰挡住的深坑：深度 GREATER 遍把山后的深坑轮廓与点阵透出来，不干扰没被挡的地方。
      gl.depthFunc(gl.GREATER)
      use(programs.land, [['field', field.texture]])
      gl.uniform1f(programs.land.at('occluded'), 1)
      gl.bindVertexArray(mesh)
      gl.drawElements(gl.TRIANGLES, across * along * 6, gl.UNSIGNED_INT, 0)
      gl.bindVertexArray(empty)
      use(programs.dust, [['field', field.texture]])
      gl.uniform1f(programs.dust.at('occluded'), 1)
      gl.drawArrays(gl.POINTS, 0, wide * long)
      gl.depthFunc(gl.LEQUAL)

      const foot = groundOf(land, ...point)
      use(programs.beam)
      aim(programs.beam, view)
      paint(programs.beam, ['mark'])
      gl.uniform3f(programs.beam.at('foot'), foot.x, lift * RISE, foot.z)
      gl.uniform1f(programs.beam.at('aspect'), view.width / view.height)
      gl.uniform1f(programs.beam.at('pulse'), pulse)
      for (const part of [0, 1]) {
        gl.uniform1f(programs.beam.at('part'), part)
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      }
      gl.disable(gl.BLEND)
      gl.disable(gl.DEPTH_TEST)
      gl.depthMask(true)
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, soft.frame)
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, scene.frame)
      const { width, height } = scene
      gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST)

      blur(scene.texture, blurs[0], 1, 0)
      blur(blurs[0].texture, blurs[1], 0, 1)
      blur(blurs[1].texture, blurs[2], 1.4, 0)
      blur(blurs[2].texture, blurs[3], 0, 1.4)
      onto({ frame: null, width, height })
      use(programs.finish, [
        ['image', scene.texture],
        ['close_', blurs[1].texture],
        ['wide', blurs[3].texture],
      ])
      paint(programs.finish, ['under'])
      gl.uniform2f(programs.finish.at('screen'), width / ratio, height / ratio)
      gl.uniform1f(programs.finish.at('shift'), shift)
      gl.uniform1f(programs.finish.at('beat'), now / 1000)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    },
    dispose() {
      for (const { program } of Object.values(programs)) gl.deleteProgram(program)
      for (const buffer of buffers) gl.deleteBuffer(buffer)
      for (const target of [field, scene, ...blurs]) {
        gl.deleteTexture(target.texture)
        gl.deleteFramebuffer(target.frame)
      }
      gl.deleteTexture(cellsTexture)
      gl.deleteFramebuffer(soft.frame)
      gl.deleteRenderbuffer(soft.color)
      gl.deleteRenderbuffer(soft.depth)
      gl.deleteVertexArray(mesh)
      gl.deleteVertexArray(empty)
    },
  }
}
