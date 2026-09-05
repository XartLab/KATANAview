// gpu-backend.ts —— CERE-353 Phase 3：DrawBackend 的 vgpu 实现。
//
// GPU 吸收 fillRect / strokeRect / 折线 stroke（beginPath/moveTo/lineTo/stroke）以及
// 开帧所需的 setTransform / clearRect。实例化 geometry（triangle-list + stepMode: instance）。
// 未实现的 op（文字、blit、clip、径向渐变、arc/fill 等）转发到内层 Canvas2DBackend，
// 避免 golden / 视觉被 no-op 成空白。Canvas2D 仍是呈现面：GPU 操作双写 2D，保证 clip 与
// 交错文字的合成顺序与今天一致；GPU target 供本叶验收像素。

import { draw, frame, geometry, target, type Draw, type Gpu, type Target } from 'vgpu'
import { Canvas2DBackend, type DrawBackend, type DrawGradient } from './draw-backend'

type GpuTarget = Target & { destroy(): void }
type Rgba = readonly [number, number, number, number]
type Affine = readonly [number, number, number, number, number, number]

const MAX_INSTANCES = 16_384
const FLOATS_PER_INSTANCE = 8
const UNIT_QUAD = new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1])

const QUAD_SHADER = /* wgsl */ `
struct Params {
  affine: vec4f,
  origin: vec4f,
}

struct VertexOut {
  @builtin(position) position: vec4f,
  @location(0) color: vec4f,
}

@group(0) @binding(0) var<uniform> params: Params;

@vertex fn vs_main(
  @location(0) corner: vec2f,
  @location(1) rect: vec4f,
  @location(2) color: vec4f,
) -> VertexOut {
  let pos = vec2f(rect.x + corner.x * rect.z, rect.y + corner.y * rect.w);
  let x = params.affine.x * pos.x + params.affine.z * pos.y + params.origin.x;
  let y = params.affine.y * pos.x + params.affine.w * pos.y + params.origin.y;
  var out: VertexOut;
  out.position = vec4f(
    x / max(params.origin.z, 1.0) * 2.0 - 1.0,
    1.0 - y / max(params.origin.w, 1.0) * 2.0,
    0.0,
    1.0,
  );
  out.color = color;
  return out;
}

@fragment fn fs_main(input: VertexOut) -> @location(0) vec4f {
  return input.color;
}
`

const LINE_SHADER = /* wgsl */ `
struct Params {
  affine: vec4f,
  origin: vec4f,
  stroke: vec4f,
}

struct VertexOut {
  @builtin(position) position: vec4f,
  @location(0) color: vec4f,
}

@group(0) @binding(0) var<uniform> params: Params;

@vertex fn vs_main(
  @builtin(vertex_index) vertexIndex: u32,
  @location(0) endpoints: vec4f,
  @location(1) color: vec4f,
) -> VertexOut {
  let p0 = endpoints.xy;
  let p1 = endpoints.zw;
  let raw = p1 - p0;
  let len = max(length(raw), 1e-6);
  let n = vec2f(-raw.y, raw.x) / len * params.stroke.x * 0.5;
  let corners = array<vec2f, 6>(
    p0 + n, p0 - n, p1 + n,
    p1 + n, p0 - n, p1 - n,
  );
  let pos = corners[vertexIndex];
  let x = params.affine.x * pos.x + params.affine.z * pos.y + params.origin.x;
  let y = params.affine.y * pos.x + params.affine.w * pos.y + params.origin.y;
  var out: VertexOut;
  out.position = vec4f(
    x / max(params.origin.z, 1.0) * 2.0 - 1.0,
    1.0 - y / max(params.origin.w, 1.0) * 2.0,
    0.0,
    1.0,
  );
  out.color = color;
  return out;
}

@fragment fn fs_main(input: VertexOut) -> @location(0) vec4f {
  return input.color;
}
`

type GpuStyle = {
  transform: Affine
  fill: Rgba | null
  stroke: Rgba | null
  lineWidth: number
  globalAlpha: number
  dash: readonly number[]
}

function parseColor(value: unknown): Rgba | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  const hex8 = /^#([\da-f]{8})$/i.exec(text)
  if (hex8) {
    const packed = Number.parseInt(hex8[1], 16)
    return [
      (packed >> 24 & 255) / 255,
      (packed >> 16 & 255) / 255,
      (packed >> 8 & 255) / 255,
      (packed & 255) / 255,
    ]
  }
  const hex = /^#([\da-f]{6})$/i.exec(text)
  if (hex) {
    const packed = Number.parseInt(hex[1], 16)
    return [(packed >> 16 & 255) / 255, (packed >> 8 & 255) / 255, (packed & 255) / 255, 1]
  }
  const shortHex = /^#([\da-f]{3})$/i.exec(text)
  if (shortHex) {
    const channels = shortHex[1]
    return [
      Number.parseInt(channels[0] + channels[0], 16) / 255,
      Number.parseInt(channels[1] + channels[1], 16) / 255,
      Number.parseInt(channels[2] + channels[2], 16) / 255,
      1,
    ]
  }
  const rgba = /^rgba?\(\s*([\d.]+)(%?)\s*[, ]\s*([\d.]+)(%?)\s*[, ]\s*([\d.]+)(%?)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)/i.exec(text)
  if (rgba) {
    const alpha = rgba[7] === undefined ? 1 : Number.parseFloat(rgba[7]) / (rgba[8] ? 100 : 1)
    return [
      Number.parseFloat(rgba[1]) / (rgba[2] ? 100 : 255),
      Number.parseFloat(rgba[3]) / (rgba[4] ? 100 : 255),
      Number.parseFloat(rgba[5]) / (rgba[6] ? 100 : 255),
      alpha,
    ]
  }
  return null
}

function withAlpha(color: Rgba, alpha: number): Rgba {
  return [color[0], color[1], color[2], color[3] * alpha]
}

/** 尝试用已拿到的 vgpu 设备构造 GpuBackend；失败返回 null，调用方继续 Canvas2D。 */
export function tryCreateGpuBackend(
  gpu: Gpu,
  fallback: Canvas2DBackend,
  size: readonly [number, number] = [1, 1],
): GpuBackend | null {
  try {
    return new GpuBackend(gpu, fallback, size)
  } catch {
    return null
  }
}

export function isGpuBackend(backend: DrawBackend | null | undefined): backend is GpuBackend {
  return backend instanceof GpuBackend
}

export function flushDrawBackend(backend: DrawBackend | null | undefined): void {
  if (backend instanceof GpuBackend) backend.flushFrame()
}

export class GpuBackend implements DrawBackend {
  readonly kind = 'gpu' as const

  private readonly gpu: Gpu
  private readonly fallback: Canvas2DBackend
  private readonly gpuTarget: GpuTarget
  private readonly quadGeo
  private readonly lineGeo
  private readonly quadDraw: Draw
  private readonly lineDraw: Draw
  private readonly quads = new Float32Array(MAX_INSTANCES * FLOATS_PER_INSTANCE)
  private readonly lines = new Float32Array(MAX_INSTANCES * FLOATS_PER_INSTANCE)
  private quadCount = 0
  private lineCount = 0
  private needClear = true
  private viewport: [number, number]
  private transform: Affine = [1, 0, 0, 1, 0, 0]
  private fillColor: Rgba | null = [0, 0, 0, 1]
  private strokeColor: Rgba | null = [0, 0, 0, 1]
  private strokeWidth = 1
  private alpha = 1
  private dash: readonly number[] = []
  private stack: GpuStyle[] = []
  private path: Array<{ x: number; y: number } | null> = []
  private pathGpuable = true
  private penX = 0
  private penY = 0
  private subStartX = 0
  private subStartY = 0
  private hasSub = false
  private disposed = false

  constructor(gpu: Gpu, fallback: Canvas2DBackend, size: readonly [number, number]) {
    this.gpu = gpu
    this.fallback = fallback
    this.viewport = [Math.max(1, Math.round(size[0])), Math.max(1, Math.round(size[1]))]
    this.gpuTarget = target(gpu, {
      size: this.viewport,
      format: 'rgba8unorm',
      clearColor: [0, 0, 0, 0],
      label: 'KATANAview GpuBackend',
    }) as GpuTarget
    this.quadGeo = geometry(gpu, {
      topology: 'triangle-list',
      vertexCount: 6,
      instanceCount: MAX_INSTANCES,
      buffers: [
        { attributes: { corner: 'float32x2' }, data: UNIT_QUAD, stepMode: 'vertex' },
        {
          attributes: { rect: 'float32x4', color: 'float32x4' },
          data: this.quads,
          stepMode: 'instance',
          stride: FLOATS_PER_INSTANCE * Float32Array.BYTES_PER_ELEMENT,
        },
      ],
      label: 'KATANAview GpuBackend quads',
    })
    this.lineGeo = geometry(gpu, {
      topology: 'triangle-list',
      vertexCount: 6,
      instanceCount: MAX_INSTANCES,
      buffers: [
        {
          attributes: { endpoints: 'float32x4', color: 'float32x4' },
          data: this.lines,
          stepMode: 'instance',
          stride: FLOATS_PER_INSTANCE * Float32Array.BYTES_PER_ELEMENT,
        },
      ],
      label: 'KATANAview GpuBackend lines',
    })
    this.quadDraw = draw(gpu, {
      shader: QUAD_SHADER,
      geometry: this.quadGeo,
      blend: 'alpha',
      depth: false,
      set: { params: this.params() },
      label: 'KATANAview GpuBackend fillRect',
    })
    this.lineDraw = draw(gpu, {
      shader: LINE_SHADER,
      geometry: this.lineGeo,
      vertices: 6,
      blend: 'alpha',
      depth: false,
      set: { params: this.lineParams() },
      label: 'KATANAview GpuBackend stroke',
    })
    this.quadDraw.compileSync(this.gpuTarget)
    this.lineDraw.compileSync(this.gpuTarget)
  }

  get gpuPixels(): Target {
    return this.gpuTarget
  }

  get fillStyle() {
    return this.fallback.fillStyle
  }
  set fillStyle(v) {
    this.fallback.fillStyle = v
    this.fillColor = parseColor(v)
  }
  get strokeStyle() {
    return this.fallback.strokeStyle
  }
  set strokeStyle(v) {
    this.fallback.strokeStyle = v
    this.strokeColor = parseColor(v)
  }
  get font() {
    return this.fallback.font
  }
  set font(v) {
    this.fallback.font = v
  }
  get textAlign() {
    return this.fallback.textAlign
  }
  set textAlign(v) {
    this.fallback.textAlign = v
  }
  get textBaseline() {
    return this.fallback.textBaseline
  }
  set textBaseline(v) {
    this.fallback.textBaseline = v
  }
  get lineWidth() {
    return this.fallback.lineWidth
  }
  set lineWidth(v) {
    this.fallback.lineWidth = v
    this.strokeWidth = v
  }
  get lineJoin() {
    return this.fallback.lineJoin
  }
  set lineJoin(v) {
    this.fallback.lineJoin = v
  }
  get lineCap() {
    return this.fallback.lineCap
  }
  set lineCap(v) {
    this.fallback.lineCap = v
  }
  get globalAlpha() {
    return this.fallback.globalAlpha
  }
  set globalAlpha(v) {
    this.fallback.globalAlpha = v
    this.alpha = v
  }

  setTransform(a: number, b: number, c: number, d: number, e: number, f: number) {
    this.flushFrame()
    this.transform = [a, b, c, d, e, f]
    this.fallback.setTransform(a, b, c, d, e, f)
  }

  clearRect(x: number, y: number, w: number, h: number) {
    this.quadCount = 0
    this.lineCount = 0
    this.needClear = true
    this.fallback.clearRect(x, y, w, h)
    this.flushFrame()
  }

  fillRect(x: number, y: number, w: number, h: number) {
    const color = this.fillColor
    if (color) this.pushQuad(x, y, w, h, withAlpha(color, this.alpha))
    this.fallback.fillRect(x, y, w, h)
  }

  strokeRect(x: number, y: number, w: number, h: number) {
    const color = this.strokeColor
    if (color) {
      const lw = Math.max(this.strokeWidth, 0)
      const hw = lw / 2
      const tint = withAlpha(color, this.alpha)
      this.pushQuad(x - hw, y - hw, w + lw, lw, tint)
      this.pushQuad(x - hw, y + h - hw, w + lw, lw, tint)
      this.pushQuad(x - hw, y + hw, lw, Math.max(0, h - lw), tint)
      this.pushQuad(x + w - hw, y + hw, lw, Math.max(0, h - lw), tint)
    }
    this.fallback.strokeRect(x, y, w, h)
  }

  fillText(text: string, x: number, y: number) {
    this.flushFrame()
    this.fallback.fillText(text, x, y)
  }

  measureText(text: string) {
    return this.fallback.measureText(text)
  }

  drawImage(image: CanvasImageSource, dx: number, dy: number, dw: number, dh: number) {
    this.flushFrame()
    this.fallback.drawImage(image, dx, dy, dw, dh)
  }

  beginPath() {
    this.path = []
    this.pathGpuable = true
    this.hasSub = false
    this.fallback.beginPath()
  }

  moveTo(x: number, y: number) {
    this.path.push(null)
    this.penX = x
    this.penY = y
    this.subStartX = x
    this.subStartY = y
    this.hasSub = true
    this.fallback.moveTo(x, y)
  }

  lineTo(x: number, y: number) {
    this.path.push({ x: this.penX, y: this.penY })
    this.path.push({ x, y })
    this.penX = x
    this.penY = y
    this.hasSub = true
    this.fallback.lineTo(x, y)
  }

  arc(x: number, y: number, radius: number, startAngle: number, endAngle: number) {
    this.pathGpuable = false
    this.fallback.arc(x, y, radius, startAngle, endAngle)
  }

  closePath() {
    if (this.hasSub) {
      this.path.push({ x: this.penX, y: this.penY })
      this.path.push({ x: this.subStartX, y: this.subStartY })
      this.penX = this.subStartX
      this.penY = this.subStartY
    }
    this.fallback.closePath()
  }

  rect(x: number, y: number, w: number, h: number) {
    this.pathGpuable = false
    this.fallback.rect(x, y, w, h)
  }

  clip() {
    this.flushFrame()
    this.pathGpuable = false
    this.fallback.clip()
  }

  stroke() {
    const color = this.strokeColor
    if (this.pathGpuable && this.dash.length === 0 && color) {
      const tint = withAlpha(color, this.alpha)
      for (let i = 0; i + 1 < this.path.length; i += 2) {
        const a = this.path[i]
        const b = this.path[i + 1]
        if (!a || !b) continue
        this.pushLine(a.x, a.y, b.x, b.y, tint)
      }
    }
    this.fallback.stroke()
  }

  fill() {
    this.flushFrame()
    this.pathGpuable = false
    this.fallback.fill()
  }

  setLineDash(segments: number[]) {
    this.dash = segments
    this.fallback.setLineDash(segments)
  }

  save() {
    this.stack.push({
      transform: this.transform,
      fill: this.fillColor,
      stroke: this.strokeColor,
      lineWidth: this.strokeWidth,
      globalAlpha: this.alpha,
      dash: this.dash,
    })
    this.fallback.save()
  }

  restore() {
    const top = this.stack.pop()
    if (top) {
      this.transform = top.transform
      this.fillColor = top.fill
      this.strokeColor = top.stroke
      this.strokeWidth = top.lineWidth
      this.alpha = top.globalAlpha
      this.dash = top.dash
    }
    this.fallback.restore()
  }

  createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number): DrawGradient {
    this.flushFrame()
    return this.fallback.createRadialGradient(x0, y0, r0, x1, y1, r1)
  }

  resize(width: number, height: number) {
    const next: [number, number] = [Math.max(1, Math.round(width)), Math.max(1, Math.round(height))]
    if (this.viewport[0] === next[0] && this.viewport[1] === next[1]) return
    this.flushFrame()
    this.viewport = next
    this.gpuTarget.resize(next)
  }

  flushFrame() {
    if (this.disposed) return
    if (!this.needClear && this.quadCount === 0 && this.lineCount === 0) return
    const clear = this.needClear
    if (this.quadCount) this.quadGeo.buffers[1]!.write(this.quads)
    if (this.lineCount) this.lineGeo.buffers[0]!.write(this.lines)
    this.quadDraw.set({ params: this.params() })
    this.lineDraw.set({ params: this.lineParams() })
    const quads = this.quadCount
    const lines = this.lineCount
    frame(this.gpu, (current) => {
      current.pass({ target: this.gpuTarget, clear }, (pass) => {
        if (quads) pass.draw(this.quadDraw, { instances: quads })
        if (lines) pass.draw(this.lineDraw, { instances: lines })
      })
    })
    this.quadCount = 0
    this.lineCount = 0
    this.needClear = false
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.quadCount = 0
    this.lineCount = 0
    this.quadGeo.destroy()
    this.lineGeo.destroy()
    this.gpuTarget.destroy()
  }

  private params() {
    const [a, b, c, d, e, f] = this.transform
    return {
      affine: [a, b, c, d],
      origin: [e, f, this.viewport[0], this.viewport[1]],
    }
  }

  private lineParams() {
    return {
      ...this.params(),
      stroke: [Math.max(this.strokeWidth, 1), 0, 0, 0],
    }
  }

  private pushQuad(x: number, y: number, w: number, h: number, color: Rgba) {
    if (this.quadCount >= MAX_INSTANCES) this.flushFrame()
    const offset = this.quadCount * FLOATS_PER_INSTANCE
    this.quads[offset] = x
    this.quads[offset + 1] = y
    this.quads[offset + 2] = w
    this.quads[offset + 3] = h
    this.quads[offset + 4] = color[0]
    this.quads[offset + 5] = color[1]
    this.quads[offset + 6] = color[2]
    this.quads[offset + 7] = color[3]
    this.quadCount += 1
  }

  private pushLine(x0: number, y0: number, x1: number, y1: number, color: Rgba) {
    if (this.lineCount >= MAX_INSTANCES) this.flushFrame()
    const offset = this.lineCount * FLOATS_PER_INSTANCE
    this.lines[offset] = x0
    this.lines[offset + 1] = y0
    this.lines[offset + 2] = x1
    this.lines[offset + 3] = y1
    this.lines[offset + 4] = color[0]
    this.lines[offset + 5] = color[1]
    this.lines[offset + 6] = color[2]
    this.lines[offset + 7] = color[3]
    this.lineCount += 1
  }
}
