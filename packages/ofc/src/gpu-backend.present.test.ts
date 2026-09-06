// gpu-backend.present.test.ts —— CERE-353：GPU 输出上屏后，被吸收的 op 必须停止双写 Canvas2D。
//
// 改造前 GpuBackend 是「双写」：每次 fillRect 既压一个 GPU 实例，又照旧调一次 Canvas2D，
// 而 GPU 那一遍只画进离屏纹理、从不合成上屏。净效果是比改造前更慢——Canvas2D 一次没少，
// 反而多了整条 GPU 路径。Phase 3 的收益全部来自「GPU 吸收的调用不再落到 Canvas2D」，
// 所以这条分支必须有测试钉住，不能只靠浏览器里目测。
//
// 呈现面通过 GpuBackendOptions.createPresent 注入：node 下没有 document，用 vgpu 的离屏纹理
// 冒充 surface，canvas 用一个只需要能被 drawImage 记录下来的哑对象。被测的是分支行为
// （吸收 vs 双写、合成次数），不是像素——像素等价由 CERE-373 的浏览器装置负责。

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { init, target, type Gpu, type Target } from 'vgpu/node'
import { Canvas2DBackend } from './draw-backend'
import { tryCreateGpuBackend, type GpuBackend, type PresentSurface } from './gpu-backend'
import { makeRecorder, type RecordedCall } from './testing/record-harness'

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

/** 哑呈现面：目标是真的 vgpu 纹理（pass 能画进去），canvas 只是 drawImage 的可识别实参 */
function fakePresent(g: Gpu, size: readonly [number, number]): PresentSurface {
  const t = target(g, { size, format: 'rgba8unorm', clearColor: [0, 0, 0, 0], label: 'present-stub' }) as PresentSurface['target']
  const canvas = { __present: true, width: size[0], height: size[1] } as unknown as HTMLCanvasElement
  return { canvas, target: t }
}

type Made = { backend: GpuBackend; calls: RecordedCall[] }

function make(g: Gpu, presenting: boolean): Made {
  const rec = makeRecorder()
  const backend = tryCreateGpuBackend(g, new Canvas2DBackend(rec.ctx as unknown as CanvasRenderingContext2D), [SIZE, SIZE], {
    createPresent: presenting ? fakePresent : () => null,
  })
  expect(backend).not.toBeNull()
  return { backend: backend!, calls: rec.calls }
}

const count = (calls: RecordedCall[], fn: string) => calls.filter((c) => c.fn === fn).length

describe('GpuBackend 上屏后停止双写', () => {
  it('能上屏时 fillRect 不再落到 Canvas2D；纹理模式仍然落', ({ skip }) => {
    if (!gpu) {
      skip()
      return
    }
    const on = make(gpu, true)
    on.backend.fillStyle = '#ff0000'
    on.backend.fillRect(0, 0, 8, 8)
    on.backend.fillRect(8, 0, 8, 8)
    expect(count(on.calls, 'fillRect')).toBe(0)
    on.backend.dispose()

    const off = make(gpu, false)
    off.backend.fillStyle = '#ff0000'
    off.backend.fillRect(0, 0, 8, 8)
    off.backend.fillRect(8, 0, 8, 8)
    expect(count(off.calls, 'fillRect')).toBe(2)
    off.backend.dispose()
  })

  it('能上屏时 strokeRect 与折线 stroke 不再落到 Canvas2D', ({ skip }) => {
    if (!gpu) {
      skip()
      return
    }
    const { backend, calls } = make(gpu, true)
    backend.strokeStyle = '#00ff00'
    backend.lineWidth = 2
    backend.strokeRect(4, 4, 16, 16)
    backend.beginPath()
    backend.moveTo(2, 2)
    backend.lineTo(30, 30)
    backend.stroke()
    expect(count(calls, 'strokeRect')).toBe(0)
    expect(count(calls, 'stroke')).toBe(0)
    backend.dispose()
  })

  it('颜色解析不出来时仍旧兜底走 Canvas2D，绝不丢像素', ({ skip }) => {
    if (!gpu) {
      skip()
      return
    }
    const { backend, calls } = make(gpu, true)
    // 渐变对象不是可解析的颜色字符串：GPU 压不了实例，必须回落
    const gradient = backend.createRadialGradient(4, 4, 1, 4, 4, 8)
    gradient.addColorStop(0, '#ffffff')
    backend.fillStyle = gradient as unknown as string
    backend.fillRect(0, 0, 8, 8)
    expect(count(calls, 'fillRect')).toBe(1)
    backend.dispose()
  })

  it('虚线 stroke 不被 GPU 吸收，仍走 Canvas2D（GPU 侧虚线属 CERE-372）', ({ skip }) => {
    if (!gpu) {
      skip()
      return
    }
    const { backend, calls } = make(gpu, true)
    backend.strokeStyle = '#00ff00'
    backend.setLineDash([4, 3])
    backend.beginPath()
    backend.moveTo(2, 2)
    backend.lineTo(30, 2)
    backend.stroke()
    expect(count(calls, 'stroke')).toBe(1)
    backend.dispose()
  })

  it('合成次数等于 GPU 段与非 GPU 段的交替次数，不是调用次数', ({ skip }) => {
    if (!gpu) {
      skip()
      return
    }
    const { backend, calls } = make(gpu, true)
    backend.fillStyle = '#ff0000'
    // 第一段：连续三次 fillRect，只应合成一次
    backend.fillRect(0, 0, 4, 4)
    backend.fillRect(4, 0, 4, 4)
    backend.fillRect(8, 0, 4, 4)
    backend.font = '10px sans-serif'
    backend.fillText('A', 1, 1) // 文字前先 flush → 合成 #1
    expect(count(calls, 'drawImage')).toBe(1)
    // 第二段：又两次 fillRect，帧末 flush → 合成 #2
    backend.fillRect(0, 8, 4, 4)
    backend.fillRect(4, 8, 4, 4)
    backend.flushFrame()
    expect(count(calls, 'drawImage')).toBe(2)
    // 五次 fillRect 只换来两次合成——这正是收益来源
    expect(count(calls, 'fillRect')).toBe(0)
    backend.dispose()
  })

  it('没有累积实例时 flush 不产生空合成', ({ skip }) => {
    if (!gpu) {
      skip()
      return
    }
    const { backend, calls } = make(gpu, true)
    backend.flushFrame()
    backend.flushFrame()
    expect(count(calls, 'drawImage')).toBe(0)
    backend.dispose()
  })

  it('合成时把 globalAlpha 归 1 并还原——alpha 已烘进实例颜色，再乘一次会双重变淡', ({ skip }) => {
    if (!gpu) {
      skip()
      return
    }
    const { backend, calls } = make(gpu, true)
    backend.globalAlpha = 0.5
    backend.fillStyle = '#ff0000'
    backend.fillRect(0, 0, 8, 8)
    backend.flushFrame()
    const blit = calls.find((c) => c.fn === 'drawImage')
    expect(blit).toBeDefined()
    expect(blit!.globalAlpha).toBe(1)
    expect(backend.globalAlpha).toBe(0.5)
    backend.dispose()
  })
})
