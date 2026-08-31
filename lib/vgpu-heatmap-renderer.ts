'use client'

import { draw, init, storage, surface, type Draw, type Gpu, type Surface, type StorageBuffer } from 'vgpu'

const MAX_LEVELS = 8192
const HEATMAP_COLUMNS = 256
const HEATMAP_ROWS = 60

const HEATMAP_SHADER = /* wgsl */ `
struct Params {
  maxBid: f32,
  maxAsk: f32,
  columns: f32,
  rows: f32,
}

struct VertexOut {
  @builtin(position) position: vec4f,
  @location(0) bid: f32,
  @location(1) ask: f32,
}

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> levels: array<vec4f>;

@vertex fn vs_main(
  @builtin(vertex_index) vertexIndex: u32,
  @builtin(instance_index) instanceIndex: u32,
) -> VertexOut {
  let level = levels[instanceIndex];
  let cellMin = vec2f(level.x / params.columns, level.y / params.rows);
  let cellMax = cellMin + vec2f(1.0 / params.columns, 1.0 / params.rows);
  let corners = array<vec2f, 6>(
    vec2f(cellMin.x, cellMin.y), vec2f(cellMax.x, cellMin.y), vec2f(cellMin.x, cellMax.y),
    vec2f(cellMin.x, cellMax.y), vec2f(cellMax.x, cellMin.y), vec2f(cellMax.x, cellMax.y),
  );
  let uv = corners[vertexIndex];
  var out: VertexOut;
  out.position = vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0);
  out.bid = level.z;
  out.ask = level.w;
  return out;
}

@fragment fn fs_main(input: VertexOut) -> @location(0) vec4f {
  let bid = clamp(input.bid / max(params.maxBid, 0.0001), 0.0, 1.0);
  let ask = clamp(input.ask / max(params.maxAsk, 0.0001), 0.0, 1.0);
  let base = vec3f(0.025, 0.03, 0.04);
  let bidColor = vec3f(0.08, 0.72, 0.48);
  let askColor = vec3f(0.86, 0.2, 0.28);
  let side = select(bidColor, askColor, ask > bid);
  let intensity = max(bid, ask);
  return vec4f(mix(base, side, intensity), 1.0);
}
`

export type VgpuHeatLevel = readonly [column: number, row: number, bid: number, ask: number]

/** GPU-backed Level 3 renderer. The owner supplies already-normalized heatmap cells. */
export class VgpuHeatmapRenderer {
  private gpu: Gpu | null = null
  private target: Surface | null = null
  private pipeline: Draw | null = null
  private levels: StorageBuffer | null = null
  private packed = new Float32Array(MAX_LEVELS * 4)
  private attachedCanvas: HTMLCanvasElement | null = null

  async attach(canvas: HTMLCanvasElement): Promise<boolean> {
    if (this.target) return true
    if (!('gpu' in navigator)) return false
    try {
      this.gpu = await init()
      this.target = surface(this.gpu, canvas, { dpr: [1, 2], autoResize: true })
      this.levels = storage(this.gpu, this.packed.byteLength, 'read')
      this.pipeline = draw(this.gpu, {
        shader: HEATMAP_SHADER,
        vertices: 6,
        set: {
          params: { maxBid: 1, maxAsk: 1, columns: HEATMAP_COLUMNS, rows: HEATMAP_ROWS },
          levels: this.levels,
        },
        label: 'KATANAview liquidity heatmap',
      })
      this.attachedCanvas = canvas
      return true
    } catch {
      this.detach()
      return false
    }
  }

  render(cells: readonly VgpuHeatLevel[], maxBid: number, maxAsk: number): void {
    if (!this.target || !this.pipeline || !this.levels) return
    const count = Math.min(cells.length, MAX_LEVELS)
    for (let index = 0; index < count; index += 1) {
      this.packed.set(cells[index], index * 4)
    }
    this.levels.write(this.packed)
    this.pipeline.set({
      params: { maxBid, maxAsk, columns: HEATMAP_COLUMNS, rows: HEATMAP_ROWS },
    })
    this.pipeline.draw({ target: this.target, instances: count })
  }

  detach(): void {
    this.pipeline = null
    this.levels = null
    this.target?.dispose()
    this.target = null
    this.gpu?.dispose()
    this.gpu = null
    this.attachedCanvas = null
  }

  get canvas(): HTMLCanvasElement | null {
    return this.attachedCanvas
  }
}
