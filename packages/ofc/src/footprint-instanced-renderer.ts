import { draw, effect, sampler, storage, target, timer, type Draw, type Effect, type Gpu, type StorageBuffer, type Surface, type Target, type Timer, type TimerSpan } from 'vgpu'
import { GpuRasterCompositor } from './gpu-raster-compositor'
import { GpuDeviceManager } from './gpu-runtime'
import { GPU_COMPOSITE_SHADER, GPU_GLOW_SHADER } from './gpu-vfx'

/** A footprint cell in CSS-pixel coordinates. Side is 1 for ask/up, 0 for bid/down. */
export type InstancedFootprintCell = readonly [
  x: number,
  y: number,
  width: number,
  height: number,
  side: 0 | 1,
  opacity: number,
  activity?: number,
  phase?: number,
]

export type FootprintGpuTheme = {
  up: string
  down: string
}

type Rgb = readonly [number, number, number]

const MAX_CELLS = 65_536
const FLOATS_PER_CELL = 8
const TAU = Math.PI * 2

const FOOTPRINT_SHADER = /* wgsl */ `
struct Params {
  viewportWidth: f32,
  viewportHeight: f32,
  dpr: f32,
  time: f32,
  vfxIntensity: f32,
  upR: f32,
  upG: f32,
  upB: f32,
  downR: f32,
  downG: f32,
  downB: f32,
}

struct VertexOut {
  @builtin(position) position: vec4f,
  @location(0) side: f32,
  @location(1) opacity: f32,
  @location(2) activity: f32,
  @location(3) phase: f32,
}

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> cells: array<vec4f>;

@vertex fn vs_main(
  @builtin(vertex_index) vertexIndex: u32,
  @builtin(instance_index) instanceIndex: u32,
) -> VertexOut {
  let geometry = cells[instanceIndex * 2u];
  let style = cells[instanceIndex * 2u + 1u];
  let minPx = geometry.xy * params.dpr;
  let maxPx = minPx + geometry.zw * params.dpr;
  let corners = array<vec2f, 6>(
    vec2f(minPx.x, minPx.y), vec2f(maxPx.x, minPx.y), vec2f(minPx.x, maxPx.y),
    vec2f(minPx.x, maxPx.y), vec2f(maxPx.x, minPx.y), vec2f(maxPx.x, maxPx.y),
  );
  let px = corners[vertexIndex];
  var out: VertexOut;
  out.position = vec4f(
    px.x / params.viewportWidth * 2.0 - 1.0,
    1.0 - px.y / params.viewportHeight * 2.0,
    0.0,
    1.0,
  );
  out.side = style.x;
  out.opacity = style.y;
  out.activity = style.z;
  out.phase = style.w;
  return out;
}

@fragment fn fs_main(input: VertexOut) -> @location(0) vec4f {
  let down = vec3f(params.downR, params.downG, params.downB);
  let up = vec3f(params.upR, params.upG, params.upB);
  let color = select(down, up, input.side > 0.5);
  let pulse = 1.0 + sin(params.time * 3.0 + input.phase * 6.2831853) *
    input.activity * params.vfxIntensity * 0.12;
  return vec4f(color * pulse, clamp(input.opacity, 0.0, 1.0));
}
`


function parseColor(value: string, fallback: Rgb): Rgb {
  const hex = /^#([\da-f]{6})$/i.exec(value.trim())
  if (hex) {
    const packed = Number.parseInt(hex[1], 16)
    return [(packed >> 16 & 255) / 255, (packed >> 8 & 255) / 255, (packed & 255) / 255]
  }

  const shortHex = /^#([\da-f]{3})$/i.exec(value.trim())
  if (shortHex) {
    const channels = shortHex[1]
    return [
      Number.parseInt(channels[0] + channels[0], 16) / 255,
      Number.parseInt(channels[1] + channels[1], 16) / 255,
      Number.parseInt(channels[2] + channels[2], 16) / 255,
    ]
  }

  const rgb = /^rgba?\(\s*([\d.]+)(%?)\s*[, ]\s*([\d.]+)(%?)\s*[, ]\s*([\d.]+)(%?)/i.exec(
    value.trim(),
  )
  if (rgb) {
    const channels: Rgb = [
      Number.parseFloat(rgb[1]) / (rgb[2] ? 100 : 255),
      Number.parseFloat(rgb[3]) / (rgb[4] ? 100 : 255),
      Number.parseFloat(rgb[5]) / (rgb[6] ? 100 : 255),
    ]
    return channels
  }

  return fallback
}

/** GPU-first dense footprint fill with offscreen VFX passes; callers retain a Canvas2D fallback. */
export class FootprintInstancedRenderer {
  private readonly compositor: GpuRasterCompositor
  private gpu: Gpu | null = null
  private target: Surface | null = null
  private baseTarget: Target | null = null
  private glowTarget: Target | null = null
  private pipeline: Draw | null = null
  private glowEffect: Effect | null = null
  private compositeEffect: Effect | null = null
  private cells: StorageBuffer | null = null
  private gpuTimer: Timer | null = null
  private gpuTimerSpan: TimerSpan | null = null
  private unsubscribeGpuTimer: (() => void) | null = null
  private lastGpuTimeMs: number | null = null
  private lastCpuTimeMs = 0
  private packed = new Float32Array(MAX_CELLS * FLOATS_PER_CELL)
  private gpuCanvas: HTMLCanvasElement | null = null
  private failed = false
  private readonly onGpuTime?: (gpuTimeMs: number) => void

  constructor(onGpuTime?: (gpuTimeMs: number) => void, deviceManager?: GpuDeviceManager) {
    this.compositor = new GpuRasterCompositor(deviceManager)
    this.onGpuTime = onGpuTime
  }

  async attach(): Promise<boolean> {
    if (this.target) return true
    if (this.failed || typeof document === 'undefined') return false
    try {

      const gpuCanvas = document.createElement('canvas')
      gpuCanvas.setAttribute('aria-hidden', 'true')
      gpuCanvas.style.display = 'none'
      this.gpuCanvas = gpuCanvas
      const ready = await this.compositor.attach(gpuCanvas, {
        clearColor: [0, 0, 0, 0],
        label: 'KATANAview footprint cells',
      })
      if (!ready || !this.compositor.device || !this.compositor.renderTarget) return false
      this.gpu = this.compositor.device
      this.target = this.compositor.renderTarget
      this.baseTarget = target(this.gpu, { size: [1, 1], format: 'rgba8unorm', clearColor: [0, 0, 0, 0], label: 'KATANAview footprint base' })
      this.glowTarget = target(this.gpu, { size: [1, 1], format: 'rgba8unorm', clearColor: [0, 0, 0, 0], label: 'KATANAview footprint glow' })
      this.cells = storage(this.gpu, MAX_CELLS * FLOATS_PER_CELL * Float32Array.BYTES_PER_ELEMENT, 'read')
      const linearSampler = sampler(this.gpu, { minFilter: 'linear', magFilter: 'linear' })
      this.pipeline = draw(this.gpu, {
        shader: FOOTPRINT_SHADER,
        vertices: 6,
        blend: 'alpha',
        depth: false,
        set: {
          params: {
            viewportWidth: 1,
            viewportHeight: 1,
            dpr: 1,
            time: 0,
            vfxIntensity: 1,
            upR: 0.149,
            upG: 0.651,
            upB: 0.604,
            downR: 0.937,
            downG: 0.325,
            downB: 0.314,
          },
          cells: this.cells,
        },
        label: 'KATANAview footprint instanced cells',
      })
      this.glowEffect = effect(this.gpu, GPU_GLOW_SHADER, {
        set: { source: this.baseTarget, sourceSampler: linearSampler },
        label: 'KATANAview footprint glow',
      })
      this.compositeEffect = effect(this.gpu, GPU_COMPOSITE_SHADER, {
        set: {
          base: this.baseTarget,
          glow: this.glowTarget,
          baseSampler: linearSampler,
          glowSampler: linearSampler,
        },
        label: 'KATANAview footprint composite',
      })
      if (this.compositor.capabilities.timestampQuery) {
        try {
          this.gpuTimer = timer(this.gpu)
          this.gpuTimerSpan = this.gpuTimer.span('footprint')
          this.unsubscribeGpuTimer = this.gpuTimer.onResults((spans) => {
            const gpuTimeMs = spans.footprint
            if (typeof gpuTimeMs === 'number' && Number.isFinite(gpuTimeMs)) {
              this.lastGpuTimeMs = gpuTimeMs
              this.onGpuTime?.(gpuTimeMs)
            }
          })
        } catch {
          this.gpuTimer = null
          this.gpuTimerSpan = null
        }
      }
      return true
    } catch {
      this.failed = true
      this.detach()
      return false
    }
  }

  get isReady(): boolean {
    return this.target !== null &&
      this.baseTarget !== null &&
      this.glowTarget !== null &&
      this.pipeline !== null &&
      this.glowEffect !== null &&
      this.compositeEffect !== null &&
      this.cells !== null &&
      !this.failed
  }

  get canvas(): HTMLCanvasElement | null {
    return this.gpuCanvas
  }

  get cpuTimeMs(): number {
    return this.lastCpuTimeMs
  }

  get gpuTimeMs(): number | null {
    return this.lastGpuTimeMs
  }

  render(
    cells: readonly InstancedFootprintCell[],
    width: number,
    height: number,
    dpr: number,
    theme: FootprintGpuTheme,
  ): boolean {
    if (!this.isReady || cells.length > MAX_CELLS) return false
    const start = performance.now()

    try {
      const targetWidth = Math.max(1, Math.round(width * dpr))
      const targetHeight = Math.max(1, Math.round(height * dpr))
      if (this.baseTarget!.size[0] !== targetWidth || this.baseTarget!.size[1] !== targetHeight) {
        this.baseTarget!.resize([targetWidth, targetHeight])
        this.glowTarget!.resize([targetWidth, targetHeight])
      }

      const count = Math.min(cells.length, MAX_CELLS)
      const up = parseColor(theme.up, [0.149, 0.651, 0.604])
      const down = parseColor(theme.down, [0.937, 0.325, 0.314])
      for (let index = 0; index < count; index += 1) {
        const cell = cells[index]
        const offset = index * FLOATS_PER_CELL
        this.packed[offset] = cell[0]
        this.packed[offset + 1] = cell[1]
        this.packed[offset + 2] = cell[2]
        this.packed[offset + 3] = cell[3]
        this.packed[offset + 4] = cell[4]
        this.packed[offset + 5] = cell[5]
        this.packed[offset + 6] = cell[6] ?? 0
        this.packed[offset + 7] = cell[7] ?? ((cell[0] + cell[1]) % TAU + TAU) % TAU / TAU
      }
      this.cells!.write(this.packed)
      this.pipeline!.set({
        params: {
          viewportWidth: targetWidth,
          viewportHeight: targetHeight,
          dpr,
          time: performance.now() / 1000,
          vfxIntensity: 1,
          upR: up[0],
          upG: up[1],
          upB: up[2],
          downR: down[0],
          downG: down[1],
          downB: down[2],
        },
      })
      this.compositor.resize(width, height, dpr)
      this.compositor.submitFrame((currentFrame) => {
        currentFrame.pass(
          { target: this.baseTarget!, clear: [0, 0, 0, 0], timer: this.gpuTimerSpan ?? undefined },
          (pass) => pass.draw(this.pipeline!, { instances: count }),
        )
        currentFrame.pass({ target: this.glowTarget!, clear: [0, 0, 0, 0] }, this.glowEffect!)
        currentFrame.pass({ target: this.target!, clear: [0, 0, 0, 0] }, this.compositeEffect!)
      })
      this.lastCpuTimeMs = performance.now() - start
      return true
    } catch {
      this.failed = true
      this.detach()
      return false
    }
  }

  detach(): void {
    this.unsubscribeGpuTimer?.()
    this.unsubscribeGpuTimer = null
    this.gpuTimer?.dispose()
    this.gpuTimer = null
    this.gpuTimerSpan = null
    this.pipeline = null
    this.glowEffect = null
    this.compositeEffect = null
    this.cells = null
    this.baseTarget = null
    this.glowTarget = null
    this.compositor.detach()
    this.target = null
    this.gpuCanvas = null
    this.gpu = null
    this.lastGpuTimeMs = null
  }
}
