import { draw, storage, type Draw, type Gpu, type StorageBuffer, type Surface } from 'vgpu'
import { GpuRasterCompositor } from '@katana/ofc'

const MAX_LINES = 32
const FLOATS_PER_LINE = 8

const OVERLAY_SHADER = /* wgsl */ `
struct Params {
  viewportWidth: f32,
  viewportHeight: f32,
  dpr: f32,
  time: f32,
}

struct VertexOut {
  @builtin(position) position: vec4f,
  @location(0) color: vec3f,
  @location(1) opacity: f32,
  @location(2) pulse: f32,
  @location(3) phase: f32,
}

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> lines: array<vec4f>;

@vertex fn vs_main(
  @builtin(vertex_index) vertexIndex: u32,
  @builtin(instance_index) instanceIndex: u32,
) -> VertexOut {
  let geometry = lines[instanceIndex * 2u];
  let style = lines[instanceIndex * 2u + 1u];
  let y = geometry.x * params.viewportHeight;
  let thickness = max(1.0, geometry.y * params.dpr);
  let minY = y - thickness * 0.5;
  let maxY = y + thickness * 0.5;
  let corners = array<vec2f, 6>(
    vec2f(0.0, minY), vec2f(params.viewportWidth, minY), vec2f(0.0, maxY),
    vec2f(0.0, maxY), vec2f(params.viewportWidth, minY), vec2f(params.viewportWidth, maxY),
  );
  let px = corners[vertexIndex];
  var out: VertexOut;
  out.position = vec4f(px.x / params.viewportWidth * 2.0 - 1.0, 1.0 - px.y / params.viewportHeight * 2.0, 0.0, 1.0);
  out.color = style.xyz;
  out.opacity = geometry.z;
  out.pulse = geometry.w;
  out.phase = style.w;
  return out;
}

@fragment fn fs_main(input: VertexOut) -> @location(0) vec4f {
  let pulse = 1.0 + sin(params.time * 3.0 + input.phase * 6.2831853) * input.pulse * 0.08;
  return vec4f(input.color * pulse, clamp(input.opacity, 0.0, 1.0));
}
`

export type TvGpuOverlayLine = {
  /** Normalized chart-space Y coordinate: 0 is top, 1 is bottom. */
  readonly position: number
  readonly color: string
  readonly opacity?: number
  readonly thickness?: number
  readonly pulse?: number
  readonly phase?: number
}

export class TvGpuOverlayRenderer {
  private readonly compositor = new GpuRasterCompositor()
  private gpu: Gpu | null = null
  private target: Surface | null = null
  private pipeline: Draw | null = null
  private lines: StorageBuffer | null = null
  private packed = new Float32Array(MAX_LINES * 2 * 4)
  private currentLines: TvGpuOverlayLine[] = []

  setLines(lines: readonly TvGpuOverlayLine[]): void {
    this.currentLines = lines.slice(0, MAX_LINES)
  }
  async attach(canvas: HTMLCanvasElement): Promise<boolean> {
    if (this.pipeline) return true
    try {
      const ready = await this.compositor.attach(canvas, {
        clearColor: [0, 0, 0, 0],
        label: 'KATANAview TradingView overlay',
      })
      if (!ready || !this.compositor.device || !this.compositor.renderTarget) return false
      this.gpu = this.compositor.device
      this.target = this.compositor.renderTarget
      this.lines = storage(this.gpu, this.packed.byteLength, 'read')
      this.pipeline = draw(this.gpu, {
        shader: OVERLAY_SHADER,
        vertices: 6,
        blend: 'alpha',
        depth: false,
        set: { params: this.defaultParams(), lines: this.lines },
        label: 'KATANAview TradingView overlay lines',
      })
      return true
    } catch {
      this.detach()
      return false
    }
  }

  render(lines: readonly TvGpuOverlayLine[] | undefined, width: number, height: number, dpr: number): void {
    if (!this.pipeline || !this.lines || !this.target) return
    const activeLines = lines ?? this.currentLines
    this.packed.fill(0)
    const count = Math.min(activeLines.length, MAX_LINES)
    for (let index = 0; index < count; index += 1) {
      const line = activeLines[index]
      const geometry = index * FLOATS_PER_LINE
      const color = parseColor(line.color)
      this.packed[geometry] = clamp(line.position)
      this.packed[geometry + 1] = Math.max(1, line.thickness ?? 1)
      this.packed[geometry + 2] = clamp(line.opacity ?? 0.75)
      this.packed[geometry + 3] = clamp(line.pulse ?? 0)
      this.packed[geometry + 4] = color[0]
      this.packed[geometry + 5] = color[1]
      this.packed[geometry + 6] = color[2]
      this.packed[geometry + 7] = clamp(line.phase ?? index / Math.max(1, count))
    }
    this.lines.write(this.packed as unknown as BufferSource)
    this.pipeline.set({
      params: {
        viewportWidth: Math.max(1, width * dpr),
        viewportHeight: Math.max(1, height * dpr),
        dpr,
        time: performance.now() / 1000,
      },
    })
    this.compositor.resize(width, height, dpr)
    this.compositor.submit((pass) => pass.draw(this.pipeline!, { instances: count }))
  }

  detach(): void {
    this.pipeline = null
    this.lines = null
    this.compositor.detach()
    this.target = null
    this.gpu = null
  }

  private defaultParams() {
    return { viewportWidth: 1, viewportHeight: 1, dpr: 1, time: 0 }
  }
}

function clamp(value: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0))
}

function parseColor(value: string): readonly [number, number, number] {
  const hex = /^#([\da-f]{6})$/i.exec(value.trim())
  if (!hex) return [0.96, 0.65, 0.2]
  const packed = Number.parseInt(hex[1], 16)
  return [(packed >> 16 & 255) / 255, (packed >> 8 & 255) / 255, (packed & 255) / 255]
}
