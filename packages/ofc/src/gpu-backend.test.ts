// gpu-backend.test.ts —— CERE-353：有设备才跑 GPU 像素；没设备 skip，不假绿。
// 文字等未实现 op 必须打到内层 Canvas2D，不能 no-op。
// vgpu/node 是 Node/Dawn 入口；init 失败则 skip，不改用 mock 充绿。

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { init, type Gpu } from 'vgpu/node'
import { Canvas2DBackend } from './draw-backend'
import { tryCreateGpuBackend, type GpuBackend } from './gpu-backend'
import { makeRecorder } from './testing/record-harness'

const SIZE = 32

let gpu: Gpu | null = null

beforeAll(async () => {
  try {
    gpu = await init()
  } catch {
    gpu = null
  }
})

afterAll(() => {
  gpu?.dispose()
  gpu = null
})

function sample(pixels: Uint8Array, x: number, y: number): [number, number, number, number] {
  const i = (y * SIZE + x) * 4
  return [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!, pixels[i + 3]!]
}

function paintFill(backend: GpuBackend, color: string) {
  backend.setTransform(1, 0, 0, 1, 0, 0)
  backend.clearRect(0, 0, SIZE, SIZE)
  backend.fillStyle = color
  backend.fillRect(0, 0, SIZE, SIZE)
  backend.flushFrame()
}

describe('GpuBackend', () => {
  it('fillRect writes the fill color onto the vgpu target', async ({ skip }) => {
    if (!gpu) {
      skip()
      return
    }
    const rec = makeRecorder()
    const backend = tryCreateGpuBackend(
      gpu,
      new Canvas2DBackend(rec.ctx as unknown as CanvasRenderingContext2D),
      [SIZE, SIZE],
    )
    expect(backend).not.toBeNull()
    paintFill(backend!, '#ff0000')
    const pixels = await backend!.gpuPixels.read()
    const [r, g, b, a] = sample(pixels, 16, 16)
    expect(r).toBeGreaterThan(200)
    expect(g).toBeLessThan(40)
    expect(b).toBeLessThan(40)
    expect(a).toBeGreaterThan(200)
    expect(rec.calls.some((c) => c.fn === 'fillRect')).toBe(true)
    backend!.dispose()
  })

  it('strokeRect and path line submit without wiping Canvas2D text', async ({ skip }) => {
    if (!gpu) {
      skip()
      return
    }
    const rec = makeRecorder()
    const backend = tryCreateGpuBackend(
      gpu,
      new Canvas2DBackend(rec.ctx as unknown as CanvasRenderingContext2D),
      [SIZE, SIZE],
    )
    expect(backend).not.toBeNull()
    backend!.fillStyle = '#000000'
    backend!.fillRect(0, 0, SIZE, SIZE)
    backend!.strokeStyle = '#00ff00'
    backend!.lineWidth = 2
    backend!.strokeRect(4, 4, 24, 24)
    backend!.beginPath()
    backend!.moveTo(2, 2)
    backend!.lineTo(30, 30)
    backend!.stroke()
    backend!.fillStyle = '#ffffff'
    backend!.font = '10px sans-serif'
    backend!.fillText('A', 8, 8)
    backend!.measureText('A')
    backend!.flushFrame()
    await backend!.gpuPixels.read()
    expect(rec.calls.some((c) => c.fn === 'fillText')).toBe(true)
    expect(rec.calls.some((c) => c.fn === 'measureText')).toBe(true)
    expect(rec.calls.some((c) => c.fn === 'strokeRect')).toBe(true)
    backend!.dispose()
  })

  it('unimplemented clip / gradient / drawImage go to Canvas2D', ({ skip }) => {
    if (!gpu) {
      skip()
      return
    }
    const rec = makeRecorder()
    const backend = tryCreateGpuBackend(
      gpu,
      new Canvas2DBackend(rec.ctx as unknown as CanvasRenderingContext2D),
      [SIZE, SIZE],
    )
    expect(backend).not.toBeNull()
    backend!.beginPath()
    backend!.rect(0, 0, SIZE, SIZE)
    backend!.clip()
    const gradient = backend!.createRadialGradient(5, 5, 1, 5, 5, 8)
    gradient.addColorStop(0, '#ffffff')
    backend!.drawImage({} as CanvasImageSource, 0, 0, 4, 4)
    const names = rec.calls.map((c) => c.fn)
    expect(names).toContain('clip')
    expect(names).toContain('createRadialGradient')
    expect(names).toContain('drawImage')
    backend!.dispose()
  })
})
