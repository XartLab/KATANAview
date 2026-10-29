// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { barDirections, buildProfile, profileLevels, type LtfBar } from './vbp-engine'

// 画图工具（固定区间、锚定成交量分布）的分布：一段手算过的柱上的 POC 与价值区上下沿（#679）。
// 价值区照 TradingView 帮助页的算法（https://www.tradingview.com/support/solutions/43000502040-volume-profile/，2026-10-26 读）：
// 从 POC 起每次加上下两行里量大的那行，加到目标量为止（引擎的规则：第一行加进去会超过目标就停）。

// 最小价位 1，每行 1 个最小价位，网格从最低价 10 起：行 0 是 [10, 11)、行 1 [11, 12)、行 2 [12, 13)、行 3 [13, 14)。
const bars: LtfBar[] = [
  // 涨（收 > 开），20 摊在 10–12 上：行 0、行 1 各 10。
  { time: 0, open: 10, high: 12, low: 10, close: 12, volume: 20 },
  // 跌，40 摊在 11–13 上：行 1、行 2 各 20。
  { time: 60, open: 12, high: 13, low: 11, close: 11, volume: 40 },
  // 没有振幅：10 全进行 1；收 = 开、跟上一根收盘一样，方向照上一根（跌）。
  { time: 120, open: 11, high: 11, low: 11, close: 11, volume: 10 },
  // 涨，6 全进行 3。
  { time: 180, open: 13, high: 14, low: 13, close: 14, volume: 6 },
]
const ticks = { layout: 'Ticks Per Row', rowSize: 1 } as const

describe('成交量分布引擎：POC 与价值区', () => {
  it('每根的量按跟每行重叠的长短摊开，涨的进 up、跌的进 down', () => {
    expect(barDirections(bars)).toEqual([true, false, false, true])
    const p = buildProfile(bars, barDirections(bars), 0, 3, 1, ticks, 70)!
    expect([p.lo, p.step]).toEqual([10, 1])
    expect(p.up).toEqual([10, 10, 0, 6])
    expect(p.down).toEqual([0, 30, 20, 0])
  })

  it('量 10、40、20、6（共 76）：POC 是行 1；70% 要 53.2，加上面的 20 就超了，价值区只有 POC 那一行', () => {
    const p = buildProfile(bars, barDirections(bars), 0, 3, 1, ticks, 70)!
    expect([p.poc, p.vaLo, p.vaHi]).toEqual([1, 1, 1])
    expect(profileLevels(p)).toEqual({ poc: 11.5, vah: 12, val: 11 })
  })

  it('80% 要 60.8：先加上面的 20（比下面的 10 大）到 60，再加下面的 10 就超了，价值区是行 1–2', () => {
    const p = buildProfile(bars, barDirections(bars), 0, 3, 1, ticks, 80)!
    expect([p.poc, p.vaLo, p.vaHi]).toEqual([1, 1, 2])
    expect(profileLevels(p)).toEqual({ poc: 11.5, vah: 13, val: 11 })
  })

  it('按行数分：10–14 共 4 档分 2 行，每行 2 个最小价位；POC 是下面那行（10 + 30 + 10 = 50 对 20 + 6）', () => {
    const p = buildProfile(bars, barDirections(bars), 0, 3, 1, { layout: 'Number Of Rows', rowSize: 2 }, 70)!
    expect([p.lo, p.step, p.up.length]).toEqual([10, 2, 2])
    expect(p.up.map((u, i) => u + p.down[i])).toEqual([50, 26])
    expect(profileLevels(p)).toEqual({ poc: 11, vah: 12, val: 10 })
  })
})
