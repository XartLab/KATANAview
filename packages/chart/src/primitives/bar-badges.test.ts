// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import type { MarkBadge } from '../studies/types'
import { layoutBadges } from './bar-badges'

// 徽标排布的纯计算。手搭的坐标：第 i 根中线 x = (i + 0.5) × spacing；价格 1 元 = 10 像素，y = (100 − 价) × 10。
// 字宽按每个字符 6 像素量（「首板」2 字 → 12，加左右内边距各 4 → 框宽 20）；字号 11，框高 11 + 3 × 2 = 17。

const bar = (high: number, low: number): Bar => ({ time: 0, open: low, high, low, close: high, volume: 0 })

function scopeOf(bars: Bar[], spacing: number, patch: Partial<Parameters<typeof layoutBadges>[0]> = {}) {
  return {
    bars,
    barSpacing: spacing,
    width: 800,
    height: 1000,
    x: (index: number) => (index + 0.5) * spacing,
    logicalAt: (x: number) => x / spacing - 0.5,
    y: (price: number) => (100 - price) * 10,
    legend: null,
    shapes: [],
    lastY: null,
    fontSize: 11,
    ...patch,
  }
}

const badge = (index: number, rank: number, text = '首板', position: MarkBadge['position'] = 'above'): MarkBadge => ({
  index,
  position,
  text: { text },
  color: '#ff0000',
  style: 'solid',
  rank,
  id: `${index}`,
})
const width = (text: string) => text.length * 6
const items = (...badges: MarkBadge[]) => badges.map((one) => ({ owner: 'lb', badge: one }))

describe('K 线徽标的排布', () => {
  it('柱距宽时都写字，贴在高点之上 4 像素', () => {
    const bars = [bar(50, 40), bar(55, 45), bar(60, 50)]
    const placed = layoutBadges(scopeOf(bars, 40), items(badge(1, 1), badge(2, 2)), width)
    expect(placed.map((one) => one.dot)).toEqual([false, false])
    // 第 2 根高点 60 → y = 400；框底在 400 − 4 = 396，框高 17。
    const top = placed.find((one) => one.item.badge.index === 2)!.box
    expect(top.bottom).toBe(396)
    expect(top.top).toBe(379)
    // 贴着自己那根，不画引线。
    expect(placed.every((one) => one.stem === null)).toBe(true)
  })

  it('柱距窄时同一边只有 rank 大的写字，其余退成点；连板的最后一板写字', () => {
    const bars = [bar(50, 40), bar(55, 45), bar(60, 50)]
    const placed = layoutBadges(
      scopeOf(bars, 8),
      items(badge(0, 101), badge(1, 102, '2板'), badge(2, 103, '3板')),
      width,
    )
    const byIndex = (index: number) => placed.find((one) => one.item.badge.index === index)!
    expect(byIndex(2).dot).toBe(false)
    expect(byIndex(1).dot).toBe(true)
    expect(byIndex(0).dot).toBe(true)
  })

  it('文字框横跨邻根时贴在邻根更高的高点（再让出邻根的点）之外，不压 K 线', () => {
    // 柱距 8：「3板」框宽 20，横跨第 1、2、3 根。第 3 根高点 63 比第 2 根的 60 高。
    const bars = [bar(50, 40), bar(55, 45), bar(60, 50), bar(63, 50)]
    const placed = layoutBadges(scopeOf(bars, 8), items(badge(1, 50), badge(2, 103, '3板')), width)
    const label = placed.find((one) => !one.dot)!
    // 第 3 根高点 63 → y = 370，框底 366；第 1 根带点（点在 y 450 − 4 − 6 之外），不比 366 更靠外。
    expect(label.box.bottom).toBe(366)
    // 离开了自己那根（第 2 根高点 60 → y 400）：引线连回高点之上 2 像素处。
    expect(label.stem).toBe(398)
  })

  it('被高邻根顶出 3 个框高（51 像素）以外就退成点，不拉长引线', () => {
    // 第 3 根高点 70 → y 300；第 2 根高点 60 → y 400：框底 296，离自己那根 398 有 102 像素。
    const far = [bar(50, 40), bar(55, 45), bar(60, 50), bar(70, 50)]
    expect(layoutBadges(scopeOf(far, 8), items(badge(2, 1, '3板')), width)[0].dot).toBe(true)
  })

  it('压到现价线就挪到线外', () => {
    const bars = [bar(50, 40), bar(60, 50)]
    // 框本来在 [379, 396]；现价线在 y = 390。
    const placed = layoutBadges(scopeOf(bars, 40, { lastY: 390 }), items(badge(1, 1)), width)
    expect(placed[0].box.bottom).toBe(388)
    expect(placed[0].dot).toBe(false)
  })

  it('撞到指标的形状标注或图例时退成点', () => {
    const bars = [bar(50, 40), bar(60, 50)]
    const shape = { left: 50, right: 70, top: 380, bottom: 392 }
    expect(layoutBadges(scopeOf(bars, 40, { shapes: [shape] }), items(badge(1, 1)), width)[0].dot).toBe(true)
    expect(layoutBadges(scopeOf(bars, 40, { legend: shape }), items(badge(1, 1)), width)[0].dot).toBe(true)
  })

  it('价格轴反转时徽标仍在 K 线之外（上方的贴屏幕上沿、下方的贴屏幕下沿）', () => {
    // 反转：y = (价 − 0) × 10，高点在下。第 1 根高 60 低 50 → 占 y 500–600。
    const bars = [bar(55, 45), bar(60, 50), bar(55, 45)]
    const inverted = { y: (price: number) => price * 10 }
    const up = layoutBadges(scopeOf(bars, 40, inverted), items(badge(1, 1)), width)
    expect(up[0].dot).toBe(false)
    expect(up[0].box.bottom).toBe(496)
    const down = layoutBadges(scopeOf(bars, 40, inverted), items(badge(1, 1, '跌停', 'below')), width)
    expect(down[0].box.top).toBe(604)
    // 窄柱退成点时也在外面。
    const dots = layoutBadges(scopeOf(bars, 8, inverted), items(badge(0, 1), badge(1, 2), badge(2, 3)), width)
    for (const one of dots.filter((item) => item.item.badge.index === 1))
      expect(one.box.bottom).toBeLessThanOrEqual(500)
  })

  it('跌的一侧贴在低点之下；点的直径随柱距缩小，最小 3', () => {
    const bars = [bar(60, 50), bar(55, 45)]
    const placed = layoutBadges(scopeOf(bars, 40), items(badge(1, 1, '跌停', 'below')), width)
    // 低点 45 → y = 550，框顶 554。
    expect(placed[0].box.top).toBe(554)
    const tight = layoutBadges(scopeOf(bars, 2), items(badge(0, 2), badge(1, 1)), width)
    const dot = tight.find((one) => one.dot)!.box
    expect(dot.right - dot.left).toBe(3)
  })
})
