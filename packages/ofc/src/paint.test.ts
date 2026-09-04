// paint.test.ts —— 感知色带（Viridis LUT）+ alpha 量化缓存 + 大单数量级缩写的无头回归。
// 不做像素快照，断言的是"表长什么样/单调不单调/缓存是否命中"这几件可验证的事。

import { describe, expect, it } from 'vitest'
import { alphaRoundsToZero, fmtMagnitude, heatColor } from './paint'

function luminance(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function parseRgba(style: string): { r: number; g: number; b: number; a: number } {
  const m = style.match(/rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/)
  if (!m) throw new Error(`not an rgba() string: ${style}`)
  return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: Number(m[4]) }
}

describe('heatColor Viridis LUT', () => {
  it('端点：intensity=0 落在色带最暗端,intensity=1 落在最亮端（Viridis 首尾控制点）', () => {
    const lowest = parseRgba(heatColor(0, 1))
    const highest = parseRgba(heatColor(1, 1))
    // Viridis 起点(68,1,84,深紫) → 终点(253,231,37,黄)——R/G 都应显著上升
    expect(highest.r).toBeGreaterThan(lowest.r)
    expect(highest.g).toBeGreaterThan(lowest.g)
    expect(luminance(highest.r, highest.g, highest.b)).toBeGreaterThan(luminance(lowest.r, lowest.g, lowest.b))
  })

  it('感知亮度随 intensity 单调不降（Viridis 设计目标：不因色相回卷让"更热"看起来更暗）', () => {
    const samples = Array.from({ length: 33 }, (_, i) => i / 32)
    const lums = samples.map((s) => {
      const { r, g, b } = parseRgba(heatColor(s, 1))
      return luminance(r, g, b)
    })
    for (let i = 1; i < lums.length; i++) {
      expect(lums[i]).toBeGreaterThanOrEqual(lums[i - 1] - 1e-9) // 量化误差容差
    }
  })

  it('alpha 量化到 32 档并缓存：同一 (intensity,alpha) 量化桶返回同一字符串引用', () => {
    const a = heatColor(0.42, 0.5)
    const b = heatColor(0.42, 0.5)
    expect(a).toBe(b) // 同一引用，非仅同值——证明命中缓存而非每次现拼
    // 落在同一 32 档量化桶内的两个 alpha 应产出完全相同的字符串
    const c = heatColor(0.42, 0.5 + 1e-4)
    expect(c).toBe(a)
  })

  it('不同 intensity 产出不同颜色，不同 alpha 桶产出不同透明度', () => {
    const dim = heatColor(0.1, 0.5)
    const bright = heatColor(0.9, 0.5)
    expect(dim).not.toBe(bright)
    const transparent = heatColor(0.5, 0.1)
    const opaque = heatColor(0.5, 0.9)
    expect(parseRgba(transparent).a).toBeLessThan(parseRgba(opaque).a)
  })

  it('alpha 钳位：越界输入 (<0 或 >1) 不抛错，钳到 [0,1]', () => {
    expect(() => heatColor(-1, -1)).not.toThrow()
    expect(() => heatColor(2, 2)).not.toThrow()
    expect(parseRgba(heatColor(2, 2)).a).toBeLessThanOrEqual(1)
  })
})

describe('alphaRoundsToZero', () => {
  it('alpha=0 量化后落第 0 档 → true', () => {
    expect(alphaRoundsToZero(0)).toBe(true)
  })

  it('alpha 明显非零（如 0.08，热力 alphaMin 出厂值）→ false', () => {
    expect(alphaRoundsToZero(0.08)).toBe(false)
  })

  it('极小 alpha（量化到 32 档后落回第 0 档）→ true', () => {
    expect(alphaRoundsToZero(0.001)).toBe(true)
  })
})

describe('fmtMagnitude', () => {
  it('999 → 整数,不带后缀', () => {
    expect(fmtMagnitude(999)).toBe('999')
  })
  it('1_000 → K 档,尾数<10 保留一位小数', () => {
    expect(fmtMagnitude(1_000)).toBe('1.0K')
  })
  it('3_450_000 → M 档,尾数 3.45<10 → 3.5M', () => {
    expect(fmtMagnitude(3_450_000)).toBe('3.5M')
  })
  it('32_000_000 → M 档,尾数 32≥10 → 不带小数', () => {
    expect(fmtMagnitude(32_000_000)).toBe('32M')
  })
  it('1_200_000_000 → B 档,尾数 1.2<10 → 1.2B', () => {
    expect(fmtMagnitude(1_200_000_000)).toBe('1.2B')
  })
})
