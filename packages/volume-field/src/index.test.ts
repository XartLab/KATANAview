// SPDX-License-Identifier: MIT
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'
import { loadVolumeField, type VolumeFieldBar } from './index'

const wasm = readFileSync(fileURLToPath(new URL('../wasm/volume_field.wasm', import.meta.url)))
const OPTIONS = { step: 1, wickWeight: 0.5, window: 3, valueArea: 0.7 }
const bar = (open: number, high: number, low: number, close: number, volume: number, time = 0): VolumeFieldBar => ({
  time,
  open,
  high,
  low,
  close,
  volume,
})

describe('成交量场的加载器（wasm）', () => {
  it('实体 [10, 11]、影线各 1 格，影线权重 0.5：中间一格是两边的两倍，总量守恒', async () => {
    const field = (await loadVolumeField(wasm)).create(OPTIONS)!
    const { column, levels } = field.push(bar(10, 12, 9, 11, 400))
    expect(column.first).toBe(9)
    expect([...column.masses]).toEqual([100, 200, 100])
    expect(levels.poc).toBe(10)
    // 70% 要 280：POC 200 加上下并列时取上面那格 100 = 300。
    expect(levels.valueArea).toEqual([10, 11])
  })

  it('交回的量是拷出来的：下一根 push 之后上一根的还在', async () => {
    const field = (await loadVolumeField(wasm)).create(OPTIONS)!
    const first = field.push(bar(10, 12, 9, 11, 400)).column
    field.push(bar(50, 50, 50, 50, 7))
    expect([...first.masses]).toEqual([100, 200, 100])
  })

  it('replace 换掉最后一根：跟直接推最终那根的分摊与剖面一样', async () => {
    const module = await loadVolumeField(wasm)
    const streamed = module.create(OPTIONS)!
    const direct = module.create(OPTIONS)!
    streamed.push(bar(5, 6, 4, 5.5, 10))
    direct.push(bar(5, 6, 4, 5.5, 10))
    streamed.push(bar(5.5, 5.6, 5.4, 5.5, 3))
    const a = streamed.push(bar(5.5, 8, 5, 7, 90), true)
    const b = direct.push(bar(5.5, 8, 5, 7, 90))
    expect(a).toEqual(b)
  })

  it('格宽不合法建不出场；坏数据（NaN、负量、无穷）不崩，分摊是空的', async () => {
    const module = await loadVolumeField(wasm)
    expect(module.create({ ...OPTIONS, step: 0 })).toBeNull()
    expect(module.create({ ...OPTIONS, step: Number.NaN })).toBeNull()
    const field = module.create(OPTIONS)!
    for (const bad of [bar(Number.NaN, 1, 0, 1, 10), bar(1, 1, 0, 1, -5), bar(1, 1, 0, 1, Number.POSITIVE_INFINITY)]) {
      const { column, levels } = field.push(bad)
      expect(column.masses).toHaveLength(0)
      expect(levels).toEqual({ poc: null, valueArea: null })
    }
    field.dispose()
    expect(() => field.push(bar(1, 1, 1, 1, 1))).toThrow()
  })

  it('一根跨过 4096 格整根不收、不撑内存；之后照常', async () => {
    const field = (await loadVolumeField(wasm)).create({ ...OPTIONS, step: 0.5 })!
    for (const high of [100.1 + 0.5 * 4096, 1e7, 1e9, 1e300]) {
      const { column } = field.push(bar(100, high, 100, 100, 10))
      expect(column.masses).toHaveLength(0)
    }
    expect(field.push(bar(100, 100.1 + 0.5 * 4095, 100, 100, 10)).column.masses).toHaveLength(4096)
    expect(field.push(bar(100, 101, 99, 100.5, 10), true).column.masses).toHaveLength(4)
  })
})
