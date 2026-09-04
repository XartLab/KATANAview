'use client'

import { draw, storage, type Draw, type Gpu, type StorageBuffer, type Surface } from 'vgpu'
import { GpuRasterCompositor } from '@katana/ofc'

const MAX_ROWS = 64
const INSTANCES_PER_ROW = 3
const FLOATS_PER_INSTANCE = 8
const MAX_INSTANCES = MAX_ROWS * INSTANCES_PER_ROW

const DOM_BACKGROUND_SHADER = /* wgsl */ `
struct Params {
  viewportWidth: f32,
  viewportHeight: f32,
  dpr: f32,
  time: f32,
  bidR: f32,
  bidG: f32,
  bidB: f32,
  askR: f32,
  askG: f32,
  askB: f32,
  accentR: f32,
  accentG: f32,
  accentB: f32,
}

struct VertexOut {
  @builtin(position) position: vec4f,
  @location(0) side: f32,
  @location(1) ratio: f32,
  @location(2) kind: f32,
  @location(3) best: f32,
  @location(4) activity: f32,
  @location(5) phase: f32,
}

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> rows: array<vec4f>;

@vertex fn vs_main(
  @builtin(vertex_index) vertexIndex: u32,
  @builtin(instance_index) instanceIndex: u32,
) -> VertexOut {
  let geometry = rows[instanceIndex * 2u];
  let style = rows[instanceIndex * 2u + 1u];
  let y = geometry.x * params.dpr;
  let h = geometry.y * params.dpr;
  let kind = geometry.z;
  let ratio = clamp(geometry.w, 0.0, 1.0);
  let side = style.x;
  let best = style.y;
  let minX = select(0.0, select(1.0 - ratio * 0.46, 0.0, side < 0.5), kind > 0.5);
  let maxX = select(1.0, select(1.0, ratio * 0.46, side < 0.5), kind > 0.5);
  let corners = array<vec2f, 6>(
    vec2f(minX, y), vec2f(maxX, y), vec2f(minX, y + h),
    vec2f(minX, y + h), vec2f(maxX, y), vec2f(maxX, y + h),
  );
  let px = corners[vertexIndex];
  var out: VertexOut;
  out.position = vec4f(
    px.x / params.viewportWidth * 2.0 - 1.0,
    1.0 - px.y / params.viewportHeight * 2.0,
    0.0,
    1.0,
  );
  out.side = side;
  out.ratio = ratio;
  out.kind = kind;
  out.best = best;
  out.activity = style.z;
  out.phase = style.w;
  return out;
}

@fragment fn fs_main(input: VertexOut) -> @location(0) vec4f {
  let bid = vec3f(params.bidR, params.bidG, params.bidB);
  let ask = vec3f(params.askR, params.askG, params.askB);
  let accent = vec3f(params.accentR, params.accentG, params.accentB);
  let sideColor = select(bid, ask, input.side > 0.5);
  let baseColor = select(sideColor, accent, input.best > 0.5);
  let baseAlpha = select(0.014, 0.085, input.best > 0.5);
  let barAlpha = select(0.0, 0.28 + input.ratio * 0.12, input.kind > 0.5);
  let pulse = 1.0 + sin(params.time * 3.0 + input.phase * 6.2831853) * input.activity * 0.08;
  return vec4f(baseColor * pulse, max(baseAlpha, barAlpha));
}
`

export type VgpuDomBackgroundRow = {
  readonly top: number
  readonly height?: number
  readonly side: 'ask' | 'bid'
  readonly ratio: number
  readonly best?: boolean
  readonly activity?: number
  readonly phase?: number
}

export type VgpuDomBackgroundTheme = {
  readonly bid: string
  readonly ask: string
  readonly accent: string
}

export function packDomBackgroundRows(rows: readonly VgpuDomBackgroundRow[]): Float32Array {
  const packed = new Float32Array(MAX_INSTANCES * FLOATS_PER_INSTANCE)
  const count = Math.min(rows.length, MAX_ROWS)
  for (let index = 0; index < count; index += 1) {
    const row = rows[index]
    for (let pass = 0; pass < INSTANCES_PER_ROW; pass += 1) {
      const instance = index * INSTANCES_PER_ROW + pass
      const offset = instance * FLOATS_PER_INSTANCE
      packed[offset] = row.top
      packed[offset + 1] = row.height ?? 19
      packed[offset + 2] = pass
      packed[offset + 3] = Math.min(1, Math.max(0, row.ratio))
      packed[offset + 4] = row.side === 'ask' ? 1 : 0
      packed[offset + 5] = row.best ? 1 : 0
      packed[offset + 6] = Math.min(1, Math.max(0, row.activity ?? row.ratio))
      packed[offset + 7] = row.phase ?? ((row.top / 19) % 1 + 1) % 1
    }
  }
  return packed
}

function parseColor(value: string, fallback: readonly [number, number, number]): readonly [number, number, number] {
  const hex = /^#([\da-f]{6})$/i.exec(value.trim())
  if (!hex) return fallback
  const packed = Number.parseInt(hex[1], 16)
  return [(packed >> 16 & 255) / 255, (packed >> 8 & 255) / 255, (packed & 255) / 255]
}

/** GPU background layer for DOM rows; DOM text and interaction remain authoritative above it. */
export class VgpuDomBackgroundRenderer {
  private readonly compositor = new GpuRasterCompositor()
  private gpu: Gpu | null = null
  private target: Surface | null = null
  private pipeline: Draw | null = null
  private rows: StorageBuffer | null = null
  async attach(canvas: HTMLCanvasElement): Promise<boolean> {
    if (this.pipeline) return true
    try {
      const ready = await this.compositor.attach(canvas, {
        clearColor: [0, 0, 0, 0],
        label: 'KATANAview DOM background',
      })
      if (!ready || !this.compositor.device || !this.compositor.renderTarget) {
        this.compositor.detach()
        return false
      }
      this.gpu = this.compositor.device
      this.target = this.compositor.renderTarget
      this.rows = storage(this.gpu, MAX_INSTANCES * FLOATS_PER_INSTANCE * Float32Array.BYTES_PER_ELEMENT, 'read')
      this.pipeline = draw(this.gpu, {
        shader: DOM_BACKGROUND_SHADER,
        vertices: 6,
        blend: 'alpha',
        depth: false,
        set: {
          params: this.defaultParams(),
          rows: this.rows,
        },
        label: 'KATANAview DOM rows',
      })
      return true
    } catch {
      this.detach()
      return false
    }
  }

  render(rows: readonly VgpuDomBackgroundRow[], width: number, height: number, dpr: number, theme: VgpuDomBackgroundTheme): void {
    if (!this.pipeline || !this.rows || !this.target) return
    const packed = packDomBackgroundRows(rows)
    this.rows.write(packed as unknown as BufferSource)
    const bid = parseColor(theme.bid, [0.15, 0.65, 0.6])
    const ask = parseColor(theme.ask, [0.93, 0.32, 0.31])
    const accent = parseColor(theme.accent, [0.49, 0.42, 0.96])
    this.pipeline.set({
      params: {
        viewportWidth: Math.max(1, width * dpr),
        viewportHeight: Math.max(1, height * dpr),
        dpr,
        time: performance.now() / 1000,
        bidR: bid[0], bidG: bid[1], bidB: bid[2],
        askR: ask[0], askG: ask[1], askB: ask[2],
        accentR: accent[0], accentG: accent[1], accentB: accent[2],
      },
    })
    this.compositor.resize(width, height, dpr)
    this.compositor.submit((pass) => pass.draw(this.pipeline!, { instances: Math.min(rows.length, MAX_ROWS) * INSTANCES_PER_ROW }))
  }

  detach(): void {
    this.pipeline = null
    this.rows = null
    this.compositor.detach()
    this.gpu = null
    this.target = null
  }

  private defaultParams() {
    return {
      viewportWidth: 1,
      viewportHeight: 1,
      dpr: 1,
      time: 0,
      bidR: 0.15, bidG: 0.65, bidB: 0.6,
      askR: 0.93, askG: 0.32, askB: 0.31,
      accentR: 0.49, accentG: 0.42, accentB: 0.96,
    }
  }
}
