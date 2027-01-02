// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { loadPine, type PineEngine } from '@katanaview/pine-wasm'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { toBacktest } from './strategy'
import { declaresStrategy } from './declaration'
import { TV_STRATEGIES, type TvStrategyId } from './tv-strategies'

type Bar = [open: number, high: number, low: number, close: number]

const MINUTE = 60_000
const START = 1.7e12

let pine: PineEngine
beforeAll(async () => {
  pine = await loadPine(readFileSync(new URL('../../../packages/pine-wasm/wasm/pine.wasm', import.meta.url)))
})

const sourceOf = (id: TvStrategyId) => TV_STRATEGIES.find((item) => item.id === id)!.source

/** 跑一遍：K 线是 [开, 高, 低, 收]，每根一分钟、量 10；inputs 按输入参数的名字给。 */
function run(id: TvStrategyId, bars: readonly Bar[], inputs?: Record<string, number>, tick = 0.01) {
  const packed = new Float64Array(bars.length * 6)
  bars.forEach(([open, high, low, close], index) =>
    packed.set([START + index * MINUTE, open, high, low, close, 10], index * 6),
  )
  const out = pine.run({
    source: sourceOf(id),
    bars: packed,
    intervalMs: MINUTE,
    ticker: 'T',
    tick,
    ...(inputs ? { inputs } : {}),
  })
  if (!out.ok || !out.strategy) throw new Error(JSON.stringify(out))
  return { ...toBacktest(out.strategy), run: out }
}

/** 开盘 = 前一根收盘、高低各比开收多 0.5：只看收盘就能手算的 K 线。 */
const fromCloses = (closes: number[]): Bar[] =>
  closes.map((close, index) => {
    const open = index === 0 ? close : closes[index - 1]!
    return [open, Math.max(open, close) + 0.5, Math.min(open, close) - 0.5, close]
  })

const first = (id: TvStrategyId, bars: readonly Bar[], inputs?: Record<string, number>) =>
  run(id, bars, inputs).result.trades[0]

describe('TradingView 内置策略：手算第一笔', () => {
  it('BarUpDn：阳线且开盘高于前收进多（下一根开盘成交），阴线且开盘低于前收反手', () => {
    // 第 1 根 开 100.5 > 前收 100 且收 101.5 > 开 → 进多；第 2 根 开 101 < 前收 101.5 且收 99.5 < 开 → 进空。
    // 多单在第 2 根开盘 101 进，第 3 根开盘 99 被反手平掉（亏 2%，权益的 10% 仓位只亏 0.2%，不碰单日 1% 的线）。
    const bars: Bar[] = [
      [100, 101, 99, 100],
      [100.5, 102, 100, 101.5],
      [101, 101.5, 99, 99.5],
      [99, 100, 98.5, 99.8],
    ]
    expect(first('tv-bar-up-dn', bars)).toMatchObject({
      side: 'long',
      entryBar: 2,
      entryPrice: 101,
      exitBar: 3,
      exitPrice: 99,
    })
  })

  it('BarUpDn：当天亏损超过权益的 1%，持仓当场平掉（不等下一根开盘）', () => {
    // 同样的进场，但跌得多：10% 仓位、价格跌 13% 以上就是权益的 1.3%，超过「单日最大亏损 1%」。
    const bars: Bar[] = [
      [10, 11, 9, 10],
      [10.5, 12, 10, 11.5],
      [11, 11.5, 9, 9.5],
      [9, 10, 8.5, 9.8],
    ]
    expect(first('tv-bar-up-dn', bars)).toMatchObject({ side: 'long', entryBar: 2, exitBar: 2 })
  })

  it('布林带定向（长 2、倍数 1）：收盘下穿上轨挂卖出止损单，下一根开盘已在止损价之下，按开盘价成交；上穿下轨反手', () => {
    // 长 2、倍数 1 时上轨 = 两根收盘的大者、下轨 = 小者。收盘 10,12,11,13：
    // 第 2 根收 11：上轨 12，收盘 11 < 12 且前收 12 ≥ 前上轨 12 → 下穿，挂卖出止损 12；第 3 根开 11.5，已在 12 之下，按开盘价 11.5 进空；
    // 第 3 根收 13：下轨 11，13 > 11 且前收 11 ≤ 前下轨 11 → 上穿，挂买入止损 11；第 4 根开 12.5 ≥ 11，按开盘价 12.5 平空反手进多。
    const bars: Bar[] = [
      [10, 10.5, 9.5, 10],
      [10, 12.5, 9.8, 12],
      [12, 12.2, 10.8, 11],
      [11.5, 13.5, 11.2, 13],
      [12.5, 13, 12, 12.8],
    ]
    expect(first('tv-bollinger-directed', bars, { length: 2, mult: 1 })).toMatchObject({
      side: 'short',
      entryBar: 3,
      entryPrice: 11.5,
      exitBar: 4,
      exitPrice: 12.5,
    })
  })

  for (const id of ['tv-bollinger-directed', 'tv-bollinger'] as const) {
    it(`${id}：收盘已穿过买入止损，反向跳空仍在开盘买入`, () => {
      const bars: Bar[] = [10, 10, 9, 12, 7].map((c) => [c, c + 0.5, c - 0.5, c])
      expect(run(id, bars, { length: 2, mult: 1 }).result.trades).toContainEqual(
        expect.objectContaining({ entryBar: 4, entryPrice: 7, side: 'long' }),
      )
    })
  }

  it('通道突破（长 2）：最高价越过前两根最高价 + 1 个最小价位才进多，成交价就是止损价；最低价越过下沿 − 1 个最小价位反手', () => {
    // 第 2 根收盘时：前两根（第 1、2 根）最高 12、最低 9.5 → 买入止损 12.01、卖出止损 9.49。
    // 第 3 根最高 12.5 ≥ 12.01（开 10.5 在止损价下，不跳空）→ 按 12.01 成交；
    // 第 3 根收盘：前两根（第 2、3 根）最低 10 → 卖出止损 9.99；第 4 根最低 9.5 ≤ 9.99（开 12.2 在上）→ 按 9.99 平多反手。
    const bars: Bar[] = [
      [10, 11, 9, 10],
      [10, 12, 9.5, 11],
      [11, 11.5, 10, 10.5],
      [10.5, 12.5, 10.2, 12.2],
      [12.2, 12.4, 9.5, 9.8],
      [9.8, 10.2, 9.4, 10],
    ]
    expect(first('tv-channel-breakout', bars, { length: 2 })).toMatchObject({
      side: 'long',
      entryBar: 3,
      entryPrice: 12.01,
      exitBar: 4,
      exitPrice: 9.99,
    })
  })

  it('价格通道（长 2）：最高价越过前两根最高价 + 1 个最小价位进多，最低价越过下沿 − 1 个最小价位反手', () => {
    // 同一组 K 线：第 2 根收盘时上沿 12，第 3 根最高 12.5 ≥ 12 + 0.01 → 按 12.01 进多；第 3 根收盘下沿 10，第 4 根最低 9.5 ≤ 10 − 0.01 → 按 9.99 平多反手。
    const bars: Bar[] = [
      [10, 11, 9, 10],
      [10, 12, 9.5, 11],
      [11, 11.5, 10, 10.5],
      [10.5, 12.5, 10.2, 12.2],
      [12.2, 12.4, 9.5, 9.8],
      [9.8, 10.2, 9.4, 10],
    ]
    expect(first('tv-price-channel', bars, { length: 2 })).toMatchObject({
      side: 'long',
      entryBar: 3,
      entryPrice: 12.01,
      exitBar: 4,
      exitPrice: 9.99,
    })
  })

  it('连涨 / 连跌：收盘连续 3 根高于前收才进多，连续 3 根低于前收才反手进空', () => {
    // 收盘 10,11,12,13：第 3 根是第 3 个连涨 → 进多，下一根（第 4 根）开盘 = 前收 13。
    // 之后 12.5,12,11.5：第 6 根是第 3 个连跌 → 进空，第 7 根开盘 = 11.5 平多。
    expect(first('tv-consecutive', fromCloses([10, 11, 12, 13, 12.5, 12, 11.5, 11]))).toMatchObject({
      side: 'long',
      entryBar: 4,
      entryPrice: 13,
      exitBar: 7,
      exitPrice: 11.5,
    })
  })

  it('贪婪：开盘高于前高挂前高的买入止损，成交后止盈止损各 10 个最小价位（均价 ± 0.10）', () => {
    // 第 1 根开 11.5 > 前高 11 → 跳空，挂买入止损 11；第 2 根开 11.9 ≥ 11，按开盘价 11.9 进多（收 11.9 = 开，不再加仓）；
    // 第 2 根收盘挂止盈 12.0、止损 11.8；第 3 根最高 12.3 ≥ 12.0（开 11.9 在下）→ 按 12.0 止盈。
    const bars: Bar[] = [
      [10, 11, 9, 10],
      [11.5, 12, 11.2, 11.8],
      [11.9, 12.05, 11.85, 11.9],
      [11.9, 12.3, 11.95, 12.2],
      [12.2, 12.3, 12.1, 12.2],
    ]
    expect(first('tv-greedy', bars)).toMatchObject({
      side: 'long',
      entryBar: 2,
      entryPrice: 11.9,
      exitBar: 3,
      exitPrice: 12,
    })
  })

  it('贪婪：加仓后两笔都按均价 11.93 止盈止损', () => {
    const bars: Bar[] = [
      [10, 11, 9, 10],
      [11.5, 12, 11.2, 11.8],
      [11.9, 11.98, 11.85, 11.95],
      [11.96, 11.98, 11.91, 11.96],
      [11.96, 12.01, 11.88, 11.96],
    ]
    for (const target of [12.03, 11.83]) {
      const last: Bar = [11.96, Math.max(11.96, target + 0.01), Math.min(11.96, target - 0.01), target]
      const trades = run('tv-greedy', [...bars, last]).result.trades
      expect(trades.map((trade) => trade.entryPrice)).toEqual([11.9, 11.96])
      for (const trade of trades) {
        expect(trade.exitBar).toBe(5)
        expect(trade.exitPrice).toBeCloseTo(target)
      }
    }
  })

  it('MACD（2 / 3 / 2）：柱状图第 4 根起算，第 5 根由 0 转正进多、第 7 根转负反手', () => {
    // 收盘 10,10,10,10,12,14,12：下标 3 MACD = 0、信号 = 0、柱 0；
    // 下标 4：快 10 + 2 × 2/3 = 11.3333、慢 10 + 2 × 1/2 = 11，MACD 0.3333，信号 0.2222，柱 0.1111 > 0 → 进多；
    // 下标 6：快 12.3704、慢 12.25，MACD 0.1204，信号 0.2407，柱 -0.1204 < 0 → 进空。
    const bars = fromCloses([10, 10, 10, 10, 12, 14, 12, 8, 6])
    // 进、出场那两根开盘跳一下，成交价才和收盘分得开。
    bars[5]![0] = 12.5
    bars[7]![0] = 11
    expect(first('tv-macd', bars, { fastLength: 2, slowLength: 3, signalLength: 2 })).toMatchObject({
      side: 'long',
      entryBar: 5,
      entryPrice: 12.5,
      exitBar: 7,
      exitPrice: 11,
    })
  })

  it('动量（2）：低点下一跳进空，高点上一跳反手', () => {
    // 收盘 10,11,12,11,9,7,8,12,15；下标 4：动量 9 − 12 = −3、变化 −3 − 0 → 进空；
    // 下标 7：动量 12 − 7 = 5、变化 5 − (−1) = 6 → 进多。
    expect(first('tv-momentum', fromCloses([10, 11, 12, 11, 9, 7, 8, 12, 15]), { length: 2 })).toMatchObject({
      side: 'short',
      entryBar: 5,
      entryPrice: 8.49,
      exitBar: 8,
      exitPrice: 12.51,
    })
  })

  for (const [side, initial, close, extreme, target] of [
    ['long', 15.1, 15.6, 16.1, 16.2],
    ['short', 17.1, 16.6, 16.2, 16.1],
  ] as const) {
    it(`动量 ${side}：恰好突破 0.1 一跳就成交`, () => {
      const bars: Bar[] = Array<Bar>(3).fill([initial, initial, initial, initial])
      for (const end of [extreme, target]) bars.push([close, Math.max(close, end), Math.min(close, end), close])
      expect(run('tv-momentum', bars, { length: 2 }, 0.1).result.trades[0]).toMatchObject({
        side,
        entryBar: 4,
        entryPrice: target,
      })
    })
  }

  it('动量：未突破挂价且条件消失就撤单，之后越价也不成交', () => {
    const bars = fromCloses([10, 10, 10, 12, 11.9, 14])
    bars[4]![1] = 12.5
    expect(run('tv-momentum', bars, { length: 2 }, 0.25).result.trades).toEqual([])
  })

  it('外包线：高点更高且低点更低，阳线进多、阴线反手进空，内包线不动', () => {
    const bars: Bar[] = [
      [10, 11, 9, 10],
      [10, 10.5, 9.5, 10],
      [9.8, 12, 8, 11],
      [11, 11.5, 10, 10.5],
      [10.5, 13, 7, 8],
      [8, 9, 7.5, 8.5],
    ]
    expect(first('tv-outside-bar', bars)).toMatchObject({
      side: 'long',
      entryBar: 3,
      entryPrice: 11,
      exitBar: 5,
      exitPrice: 8,
    })
  })

  it('抛物线转向：SAR 翻到价格上方进空、翻回下方反手进多', () => {
    // 下标 5 低点 7 穿过上升中的 SAR → 翻到价格上方（SAR = 原最高点 13.5），第 6 根开盘 7.5 进空；
    // 下标 7 高点 14 穿过下降中的 SAR（13.5 附近）→ 翻回下方，第 8 根开盘 13.8 平空反手进多。
    const bars: Bar[] = [
      [9.2, 10, 9, 9.5],
      [9.6, 11, 10, 10.5],
      [10.5, 12, 11, 11.5],
      [11.5, 13, 12, 12.5],
      [12.5, 13.5, 12.2, 13],
      [13, 13, 7, 7.5],
      [7.5, 8, 6, 6.5],
      [6.5, 14, 6.5, 13.8],
      [13.8, 14.5, 13, 14],
    ]
    expect(first('tv-parabolic-sar', bars)).toMatchObject({
      side: 'short',
      entryBar: 6,
      entryPrice: 7.5,
      exitBar: 8,
      exitPrice: 13.8,
    })
  })

  it('枢轴延伸（左 2 右 1）：高点枢轴晚 1 根认出、进空；低点枢轴认出后反手进多', () => {
    // 下标 2 的高点 13 高于左 11、10 与右 12 → 第 3 根收盘认出，进空，第 4 根开盘 11 成交；
    // 下标 5 的低点 8 低于左 9、10.4 与右 8.8 → 第 6 根收盘认出，进多，第 7 根开盘 10.2 平空。
    const bars: Bar[] = [
      [10, 10, 9, 9.5],
      [9.5, 11, 9.2, 10.5],
      [10.5, 13, 10, 12],
      [12, 12, 10.4, 11],
      [11, 11.5, 9, 9.5],
      [9.5, 10.5, 8, 10],
      [10, 10.8, 8.8, 10.2],
      [10.2, 10.9, 9.5, 10.6],
    ]
    expect(first('tv-pivot-extension', bars, { leftBars: 2, rightBars: 1 })).toMatchObject({
      side: 'short',
      entryBar: 4,
      entryPrice: 11,
      exitBar: 7,
      exitPrice: 10.2,
    })
  })

  it('RSI（2 / 30 / 70）：从上往下穿过超买线进空，从下往上穿过超卖线反手进多', () => {
    // 收盘 10,11,12,11,9,10,12：RSI 下标 2 = 100，下标 3 = 50（均涨 0.5、均跌 0.5），下标 4 = 16.67，下标 5 = 50。
    // 下标 3 由 100 跌破 70 → 进空，第 4 根开盘 11；下标 5 由 16.67 升破 30 → 进多，第 6 根开盘 10 平空。
    expect(
      first('tv-rsi', fromCloses([10, 11, 12, 11, 9, 10, 12]), { length: 2, overSold: 30, overBought: 70 }),
    ).toMatchObject({
      side: 'short',
      entryBar: 4,
      entryPrice: 11,
      exitBar: 6,
      exitPrice: 10,
    })
  })

  it('超级趋势（ATR 1 / 倍数 1）：线从上方翻到下方进多，翻回进空', () => {
    // 下标 0：ATR 2，上轨 12、下轨 8，算下降；下标 2：收 13.5 > 上轨 12 → 转上升，进多（第 3 根开盘 13.5）；
    // 下标 4：ATR 3.8，下轨仍是 11，收 9.5 < 11 → 转下降，进空（第 5 根开盘 9.5 平多）。
    const bars: Bar[] = [
      [10, 11, 9, 10],
      [10, 12, 10, 11.5],
      [11.5, 14, 11, 13.5],
      [13.5, 14, 12, 12.5],
      [12.5, 12.8, 9, 9.5],
      [9.5, 10, 9, 9.8],
    ]
    expect(first('tv-supertrend', bars, { atrLength: 1, factor: 1 })).toMatchObject({
      side: 'long',
      entryBar: 3,
      entryPrice: 13.5,
      exitBar: 5,
      exitPrice: 9.5,
    })
  })

  it('布林带（长 2、倍数 1）：收盘下穿上轨挂卖出止损，下一根开盘已在止损之下，按开盘成交进空', () => {
    // 长 2、倍数 1 时上轨 = 两根收盘的较大值、下轨 = 较小值。收盘 10,10,9：下标 2 收 9 < 上轨 10，且上一根收 10 ≥ 上一根上轨 10 → 下穿，
    // 挂卖出止损 10；下标 3 开盘 9 已低于 10 → 按开盘 9 成交。
    const bars = fromCloses([10, 10, 9, 9.5])
    expect(first('tv-bollinger', bars, { length: 2, mult: 1 })).toMatchObject({
      side: 'short',
      entryBar: 3,
      entryPrice: 9,
    })
  })

  it('内包线：收阳的内包线下一根开盘进多，收阴的进空', () => {
    // 下标 0 高 12 低 8；下标 1 高 11 < 12、低 9 > 8 是内包线，收 10.8 > 开 10 → 下标 2 开盘 10.8 进多。
    const long: Bar[] = [
      [10, 12, 8, 10],
      [10, 11, 9, 10.8],
      [10.8, 11.5, 10.5, 11],
    ]
    expect(first('tv-inside-bar', long)).toMatchObject({ side: 'long', entryBar: 2, entryPrice: 10.8 })
    // 同一根收 9.2 < 开 10 → 进空，开盘 9.2。
    const short: Bar[] = [
      [10, 12, 8, 10],
      [10, 11, 9, 9.2],
      [9.2, 9.8, 8.5, 9],
    ]
    expect(first('tv-inside-bar', short)).toMatchObject({ side: 'short', entryBar: 2, entryPrice: 9.2 })
  })

  it('慢速随机（长 3、K 平滑 1、D 平滑 2）：%K 在 20 以下上穿 %D，下一根开盘进多', () => {
    // 每根高 20 低 0，%K = 5 × 收盘：收盘 10,10,10,3,2,3.5 → %K 从下标 2 起 50,15,10,17.5；%D = 两根平均，下标 3 起 32.5,12.5,13.75；
    // 下标 5：%K 17.5 > %D 13.75 且上一根 10 ≤ 12.5 → 上穿，17.5 < 20 → 下标 6 开盘 3.5 进多。
    const closes = [10, 10, 10, 3, 2, 3.5, 3.5]
    const bars: Bar[] = closes.map((close, i) => [i === 0 ? close : closes[i - 1]!, 20, 0, close])
    expect(first('tv-stochastic-slow', bars, { length: 3, smoothK: 1, smoothD: 2 })).toMatchObject({
      side: 'long',
      entryBar: 6,
      entryPrice: 3.5,
    })
  })

  it('肯特纳（长 2、倍数 0.1、ATR 2）：收盘上穿上轨，在那根高点 + 1 个最小价位挂买入止损，下一根碰到就成交', () => {
    // 收盘 10,10,10,10.4（开 = 前收，高低各多 0.5）：真实波幅 1,1,1,1.4，ATR(2) = 1,1,1.2（下标 1 起）；EMA(2) 下标 2 为 10、下标 3 为 10.2667；
    // 下标 3：上轨 10.2667 + 0.12 = 10.3867，收 10.4 > 它，上一根收 10 ≤ 上一根上轨 10.1 → 上穿；高点 10.9 + 0.01 → 买入止损 10.91；
    // 下标 4 开 10.4、高 11.7 ≥ 10.91 → 按 10.91 成交。
    const bars = fromCloses([10, 10, 10, 10.4, 11.2, 11.2])
    expect(first('tv-keltner', bars, { length: 2, mult: 0.1, atrLength: 2 })).toMatchObject({
      side: 'long',
      entryBar: 4,
      entryPrice: 10.91,
    })
  })

  it('波动扩张收盘（长 2、倍数 1）：每根收盘在收盘价上下各挂一张止损，上方那张先被碰到', () => {
    // 收盘 10,10,10,12：ta.tr 第一根没有前收，是空值（TradingView 参考手册：等于 ta.tr(handle_na = false)），
    // 之后是 1,1,3；下标 2 起两根平均 = 1 → 买入止损 11、卖出止损 9；
    // 下标 3 开 10、高 12.5 ≥ 11 → 按 11 进多（最低 9.5 > 9，卖出那张没碰到）。
    const bars = fromCloses([10, 10, 10, 12, 12])
    expect(first('tv-volty-expan-close', bars, { length: 2, numATRs: 1 })).toMatchObject({
      side: 'long',
      entryBar: 3,
      entryPrice: 11,
    })
  })

  it('枢轴反转（左 2 右 1）：高点枢轴认出后在其上 + 1 个最小价位挂买入止损，下一根碰到就成交', () => {
    // 下标 2 高 13 比左边两根（10.5、11）和右边一根（12.6）都高 → 下标 3 收盘认出；买入止损 13.01；
    // 下标 4 开 11.5、高 13.2 ≥ 13.01 → 按 13.01 成交。（低点枢轴在这段里没有。）
    const bars: Bar[] = [
      [10, 10.5, 9.5, 10],
      [10, 11, 9.8, 10.8],
      [10.8, 13, 10.7, 12.5],
      [12.5, 12.6, 11, 11.5],
      [11.5, 13.2, 11.4, 13.1],
      [13.1, 13.3, 12.8, 13],
    ]
    expect(first('tv-pivot-reversal', bars, { leftBars: 2, rightBars: 1 })).toMatchObject({
      side: 'long',
      entryBar: 4,
      entryPrice: 13.01,
    })
  })
})

/** 固定的伪随机行情：带趋势与周期的游走，开盘有跳空，高低点在开收外随机多出一截。 */
function series(count: number): Bar[] {
  let seed = 12345
  const random = () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
    return seed / 2_147_483_648
  }
  const bars: Bar[] = []
  let price = 100
  for (let i = 0; i < count; i++) {
    const open = price + (random() - 0.5) * 2
    const close = Math.max(1, open + (random() - 0.5) * 6 + Math.sin(i / 9) * 1.5)
    bars.push([open, Math.max(open, close) + random() * 2, Math.min(open, close) - random() * 2, close])
    price = close
  }
  return bars
}

describe('TradingView 内置策略：通用性质', () => {
  it('十九个都声明了 strategy()、编译得过、在 400 根上出得了成交', () => {
    expect(TV_STRATEGIES).toHaveLength(19)
    for (const { id, source } of TV_STRATEGIES) {
      expect(declaresStrategy(source), id).toBe(true)
      expect(run(id, series(400)).result.trades.length, id).toBeGreaterThan(0)
    }
  })

  it('不偷看未来：截掉后面的 K 线，前面成交的进场与已平的出场一笔不变', () => {
    const bars = series(240)
    for (const { id } of TV_STRATEGIES) {
      const full = run(id, bars).result.trades
      for (const cut of [30, 90, 160]) {
        const head = run(id, bars.slice(0, cut)).result.trades
        // 截点之前（含截点那根）发生的成交：进场在 cut 之前、出场在 cut 之前的，两边必须一模一样。
        const key = (trade: (typeof full)[number]) => [
          trade.side,
          trade.entryBar,
          trade.entryPrice,
          trade.exitBar,
          trade.exitPrice,
        ]
        const before = (list: typeof full) =>
          list.filter((trade) => trade.exitBar !== null && trade.exitBar < cut - 1).map(key)
        expect(before(head), `${id} 截到 ${cut} 根`).toEqual(before(full))
        const entries = (list: typeof full) =>
          list
            .filter((trade) => trade.entryBar < cut - 1)
            .map((trade) => [trade.side, trade.entryBar, trade.entryPrice])
        expect(entries(head), `${id} 截到 ${cut} 根的进场`).toEqual(entries(full))
      }
    }
  })

  it('数据太短不崩：0、1、2、3 根都能跑完', () => {
    for (const { id } of TV_STRATEGIES) {
      for (const count of [0, 1, 2, 3]) {
        const { result } = run(id, series(count))
        expect(result.equity, `${id} ${count} 根`).toHaveLength(count)
      }
    }
  })

  it('参数取最小值、最大值都不崩，K 线全平（高 = 低）也不崩', () => {
    const bars = series(260)
    const flat: Bar[] = Array.from({ length: 80 }, () => [50, 50, 50, 50])
    for (const { id, source } of TV_STRATEGIES) {
      const out = pine.run({ source, bars: new Float64Array(0), intervalMs: MINUTE, ticker: 'T', tick: 0.01 })
      const table = out.ok ? out.inputs : []
      for (const pick of ['min', 'max'] as const) {
        const inputs = Object.fromEntries(
          table.flatMap((input) => {
            if (input.kind !== 'int' && input.kind !== 'float') return []
            const whole = input.kind === 'int'
            const value = pick === 'min' ? (input.min ?? (whole ? 1 : 0.01)) : (input.max ?? (whole ? 300 : 100))
            return [[input.id, value]]
          }),
        )
        for (const data of [bars, flat]) {
          const { result } = run(id, data, inputs)
          expect(result.equity, `${id} ${pick}`).toHaveLength(data.length)
          expect(result.equity.every(Number.isFinite), `${id} ${pick}`).toBe(true)
        }
      }
    }
  })
})
