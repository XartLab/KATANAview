// SPDX-License-Identifier: AGPL-3.0-only
import { CELL_STRIDE, GLYPH_STRIDE, type Atlas, type Built, type View } from './instances'

// B' 臂：ChartGPU 的外推，不是 ChartGPU 本身（ChartGPU 0.4.0 没有自定义系列的扩展点，见票上的可行性说明）。
// 画法跟 A 完全一样（同一份实例数据、同一张图集、同样的两次绘制），只是后端换成 WebGPU 原生：一个 WGSL 管线画格子、一个画数字。
// 它量的是「把足迹做成 ChartGPU 的一个系列」时，足迹这部分的 GPU 画法在 WebGPU 上的成本；ChartGPU 自己的坐标轴、网格、dataZoom 不在里面。

// GPUBufferUsage / GPUTextureUsage 的值（WebGPU 规范，2026-11-14 读）；这个包的类型里没有这两个全局。
const USAGE = { COPY_DST: 0x08, VERTEX: 0x20, UNIFORM: 0x40 }
const TEXTURE_USAGE = { COPY_DST: 0x02, TEXTURE_BINDING: 0x04, RENDER_ATTACHMENT: 0x10 }

const SHARED = /* wgsl */ `
struct U {
  view: vec2f, dpr: f32, x0: f32,
  spacing: f32, barW: f32, y0: f32, dy: f32,
  half: f32, size: f32, gap: f32, pad: f32,
  cell: vec2f, rowY: f32, _p: f32,
  atlas: vec2f, _q: vec2f,
}
@group(0) @binding(0) var<uniform> u: U;
fn snap(v: f32) -> f32 { return floor(v + 0.5); }
fn corner(i: u32) -> vec2f {
  var c = array<vec2f, 6>(vec2f(0, 0), vec2f(1, 0), vec2f(0, 1), vec2f(0, 1), vec2f(1, 0), vec2f(1, 1));
  return c[i];
}
fn clip(p: vec2f) -> vec4f { return vec4f(p.x / u.view.x * 2.0 - 1.0, 1.0 - p.y / u.view.y * 2.0, 0.0, 1.0); }
`

const CELL = /* wgsl */ `${SHARED}
struct VOut { @builtin(position) pos: vec4f, @location(0) color: vec4f }
@vertex fn vs(@builtin(vertex_index) vi: u32, @location(0) bar: f32, @location(1) top: f32, @location(2) bot: f32, @location(3) color: vec4f) -> VOut {
  let c = corner(vi);
  let left = snap((u.x0 + bar * u.spacing) * u.dpr) - floor(u.barW * 0.5);
  let ya = snap((u.y0 + top * u.dy) * u.dpr);
  let yb = snap((u.y0 + bot * u.dy) * u.dpr);
  var gap = 0.0;
  if (abs(yb - ya) > 4.0 * u.dpr) { gap = snap(u.dpr); }
  let t = min(ya, yb);
  let h = max(1.0, abs(yb - ya) - gap);
  var o: VOut;
  o.pos = clip(vec2f(left + c.x * u.barW, t + c.y * h));
  o.color = color;
  return o;
}
@fragment fn fs(@location(0) color: vec4f) -> @location(0) vec4f { return color; }
`

const GLYPH = /* wgsl */ `${SHARED}
@group(0) @binding(1) var tex: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;
struct VOut { @builtin(position) pos: vec4f, @location(0) color: vec4f, @location(1) uv: vec2f }
@vertex fn vs(@builtin(vertex_index) vi: u32, @location(0) bar: f32, @location(1) price: f32, @location(2) off: f32, @location(3) glyph: f32, @location(4) side: f32, @location(5) color: vec4f) -> VOut {
  var o: VOut;
  if (glyph < 0.0) { o.pos = vec4f(2.0, 2.0, 2.0, 1.0); o.color = color; o.uv = vec2f(0); return o; }
  let c = corner(vi);
  let left = snap((u.x0 + bar * u.spacing) * u.dpr) - floor(u.barW * 0.5);
  let ya = snap((u.y0 + (price + u.half) * u.dy) * u.dpr);
  let yb = snap((u.y0 + (price - u.half) * u.dy) * u.dpr);
  var gap = 0.0;
  if (abs(yb - ya) > 4.0 * u.dpr) { gap = snap(u.dpr); }
  let cy = min(ya, yb) + max(1.0, abs(yb - ya) - gap) * 0.5;
  let ax = left + u.barW * 0.5 + side * u.gap + off * u.size;
  let origin = vec2f(snap(ax) - u.pad, snap(cy - u.cell.y * 0.5));
  o.pos = clip(origin + c * u.cell);
  o.uv = (vec2f(glyph * u.cell.x, u.rowY) + c * u.cell) / u.atlas;
  o.color = color;
  return o;
}
@fragment fn fs(@location(0) color: vec4f, @location(1) uv: vec2f) -> @location(0) vec4f {
  return vec4f(color.rgb, color.a * textureSampleLevel(tex, samp, uv, 0.0).a);
}
`

export async function createWebGpuRenderer(
  host: HTMLElement,
  width: number,
  height: number,
  dpr: number,
  built: Built,
  atlas: Atlas,
  background: [number, number, number],
) {
  const adapter = await navigator.gpu.requestAdapter()
  if (!adapter) throw new Error('没有 WebGPU 适配器')
  const device = await adapter.requestDevice({
    requiredLimits: { maxBufferSize: adapter.limits.maxBufferSize },
  })
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(width * dpr)
  canvas.height = Math.round(height * dpr)
  canvas.style.width = `${width}px`
  canvas.style.height = `${height}px`
  host.append(canvas)
  const context = canvas.getContext('webgpu') as unknown as GPUCanvasContext
  const format = navigator.gpu.getPreferredCanvasFormat()
  context.configure({ device, format, alphaMode: 'opaque' })

  const uniform = device.createBuffer({ size: 96, usage: USAGE.UNIFORM | USAGE.COPY_DST })
  const cellBuffer = device.createBuffer({
    size: built.cells.byteLength,
    usage: USAGE.VERTEX | USAGE.COPY_DST,
  })
  const glyphBuffer = device.createBuffer({
    size: built.glyphs.byteLength,
    usage: USAGE.VERTEX | USAGE.COPY_DST,
  })
  device.queue.writeBuffer(cellBuffer, 0, built.cells)
  device.queue.writeBuffer(glyphBuffer, 0, built.glyphs)

  const texture = device.createTexture({
    size: [atlas.canvas.width, atlas.canvas.height],
    format: 'rgba8unorm',
    usage: TEXTURE_USAGE.TEXTURE_BINDING | TEXTURE_USAGE.COPY_DST | TEXTURE_USAGE.RENDER_ATTACHMENT,
  })
  device.queue.copyExternalImageToTexture({ source: atlas.canvas }, { texture }, [
    atlas.canvas.width,
    atlas.canvas.height,
  ])
  const sampler = device.createSampler({ magFilter: 'nearest', minFilter: 'nearest' })

  const blend: GPUBlendState = {
    color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
  }
  const attrs = (formats: GPUVertexFormat[], sizes: number[]) => {
    let offset = 0
    return formats.map((fmt, i): GPUVertexAttribute => {
      const a = { shaderLocation: i, format: fmt, offset }
      offset += sizes[i]
      return a
    })
  }
  const cellPipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: {
      module: device.createShaderModule({ code: CELL }),
      buffers: [
        {
          arrayStride: CELL_STRIDE * 4,
          stepMode: 'instance',
          attributes: attrs(['float32', 'float32', 'float32', 'float32x4'], [4, 4, 4, 16]),
        },
      ],
    },
    fragment: { module: device.createShaderModule({ code: CELL }), targets: [{ format, blend }] },
    primitive: { topology: 'triangle-list' },
  })
  const glyphPipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: {
      module: device.createShaderModule({ code: GLYPH }),
      buffers: [
        {
          arrayStride: GLYPH_STRIDE * 4,
          stepMode: 'instance',
          attributes: attrs(['float32', 'float32', 'float32', 'float32', 'float32', 'float32x4'], [4, 4, 4, 4, 4, 16]),
        },
      ],
    },
    fragment: { module: device.createShaderModule({ code: GLYPH }), targets: [{ format, blend }] },
    primitive: { topology: 'triangle-list' },
  })
  const cellBind = device.createBindGroup({
    layout: cellPipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer: uniform } }],
  })
  const glyphBind = device.createBindGroup({
    layout: glyphPipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: uniform } },
      { binding: 1, resource: texture.createView() },
      { binding: 2, resource: sampler },
    ],
  })

  let cellCount = built.cellCount
  let glyphCount = built.glyphCount
  const data = new Float32Array(24)
  return {
    adapter: { vendor: adapter.info.vendor, architecture: adapter.info.architecture },
    canvas,
    draw(view: View) {
      data.set([
        view.width,
        view.height,
        view.dpr,
        view.x0,
        view.spacing,
        view.barWidth,
        view.y0,
        view.dy,
        view.half,
        view.sizeDev,
        view.gapDev,
        atlas.pad,
        atlas.cellW,
        atlas.cellH,
        view.level * atlas.cellH,
        0,
        atlas.canvas.width,
        atlas.canvas.height,
        0,
        0,
      ])
      device.queue.writeBuffer(uniform, 0, data)
      const encoder = device.createCommandEncoder()
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: context.getCurrentTexture().createView(),
            clearValue: { r: background[0], g: background[1], b: background[2], a: 1 },
            loadOp: 'clear',
            storeOp: 'store',
          },
        ],
      })
      pass.setPipeline(cellPipeline)
      pass.setBindGroup(0, cellBind)
      pass.setVertexBuffer(0, cellBuffer)
      pass.draw(6, cellCount)
      pass.setPipeline(glyphPipeline)
      pass.setBindGroup(0, glyphBind)
      pass.setVertexBuffer(0, glyphBuffer)
      pass.draw(6, glyphCount)
      pass.end()
      device.queue.submit([encoder.finish()])
    },
    upload(cellFrom: number, cellN: number, glyphFrom: number, glyphN: number, usedCells: number, usedGlyphs: number) {
      device.queue.writeBuffer(
        cellBuffer,
        cellFrom * CELL_STRIDE * 4,
        built.cells,
        cellFrom * CELL_STRIDE,
        cellN * CELL_STRIDE,
      )
      device.queue.writeBuffer(
        glyphBuffer,
        glyphFrom * GLYPH_STRIDE * 4,
        built.glyphs,
        glyphFrom * GLYPH_STRIDE,
        glyphN * GLYPH_STRIDE,
      )
      cellCount = usedCells
      glyphCount = usedGlyphs
    },
    done: () => device.queue.onSubmittedWorkDone(),
    dispose() {
      device.destroy()
      canvas.remove()
    },
  }
}
