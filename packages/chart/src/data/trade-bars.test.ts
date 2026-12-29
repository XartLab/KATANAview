// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { priceVolumeRows, type Bar } from '../model/types'
import type { Trade } from './datafeed'
import { orderTally } from './order-tally'
import { tradeBars, type TradeBarRule } from './trade-bars'

const DAY = 86_400_000
let serial = 0
const trade = (time: number, price: number, amount = 1, side: Trade['side'] = 'buy'): Trade => ({
  id: String(serial++),
  time,
  price,
  amount,
  side,
})
/** 同一毫秒、价格依次给出的一串成交。 */
const prints = (prices: readonly number[], time = 0) => prices.map((price) => trade(time, price))
/** 一秒一笔、价格依次给出的一串成交（Line break 每笔就是一根 1 秒时间柱的收盘价）。 */
const seconds = (prices: readonly number[]) => prices.map((price, index) => trade(index * 1000, price))
const build = (rule: TradeBarRule, trades: readonly Trade[], tickSize = 1) => {
  const builder = tradeBars(rule, tickSize)
  builder.push(trades)
  return builder.bars
}
const ohlc = (bars: readonly Bar[]) => bars.map((bar) => [bar.open, bar.high, bar.low, bar.close])

/** 可复现的随机数（mulberry32）。 */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), seed | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 一段随机游走的逐笔：跨过一个 UTC 日界，有同一毫秒的几笔、跳空、方向不明的成交。 */
function stream(seed: number, count = 4000): Trade[] {
  const next = random(seed)
  const out: Trade[] = []
  let time = DAY - 30 * 60_000
  let tick = 4000
  for (let i = 0; i < count; i++) {
    if (next() > 0.3) time += Math.floor(next() * 900)
    tick += next() < 0.03 ? Math.round((next() - 0.5) * 30) : Math.round((next() - 0.5) * 3)
    const roll = next()
    out.push(
      trade(
        time,
        tick * 0.25,
        Math.round(next() * 50) / 10 + 0.1,
        roll < 0.47 ? 'buy' : roll < 0.94 ? 'sell' : 'unknown',
      ),
    )
  }
  return out
}

const RULES: TradeBarRule[] = [
  { type: 'time', ms: 60_000 },
  { type: 'tick', trades: 37 },
  { type: 'volume', volume: 90 },
  { type: 'delta', delta: 25 },
  { type: 'range', ticks: 8 },
  { type: 'renko', ticks: 6 },
  { type: 'reversal', probe: 8, value: 4 },
  { type: 'lineBreak', lines: 3, ms: 20_000 },
  { type: 'kagi', ticks: 6 },
  { type: 'pointFigure', ticks: 4, reversal: 3 },
  { type: 'renko', ticks: 1, percent: 0.2 },
  { type: 'kagi', ticks: 1, percent: 0.2 },
  { type: 'pointFigure', ticks: 1, reversal: 3, percent: 0.2 },
]

describe('逐笔建柱：收柱规则', () => {
  it('Tick：每 N 笔一根，同一毫秒也照样分成几根', () => {
    const bars = build({ type: 'tick', trades: 3 }, prints([1, 2, 3, 4, 5, 6, 7]))
    expect(bars.map((bar) => priceVolumeRows(bar.priceVolumes!).reduce((sum, row) => sum + row.trades, 0))).toEqual([
      3, 3, 1,
    ])
    expect(bars.map((bar) => bar.time)).toEqual([0, 0, 0])
    expect(ohlc(bars)).toEqual([
      [1, 3, 1, 3],
      [4, 6, 4, 6],
      [7, 7, 7, 7],
    ])
  })

  it('Volume：量攒到 N 收，一笔不拆开', () => {
    const bars = build(
      { type: 'volume', volume: 10 },
      [4, 4, 4, 1, 9, 2].map((amount) => trade(0, 100, amount)),
    )
    expect(bars.map((bar) => bar.volume)).toEqual([12, 10, 2])
  })

  it('Delta：柱内 Delta 的绝对值到 N 收；方向不明的不动 Delta', () => {
    const bars = build({ type: 'delta', delta: 5 }, [
      trade(0, 100, 3, 'buy'),
      trade(1, 100, 1, 'sell'),
      trade(2, 100, 9, 'unknown'),
      trade(3, 101, 4, 'buy'),
      trade(4, 101, 2, 'sell'),
      trade(5, 100, 3, 'sell'),
    ])
    expect(bars.map((bar) => [bar.volume, bar.buyVolume])).toEqual([
      [17, 7],
      [5, 0],
    ])
    expect(bars.map((bar) => [bar.maxDelta, bar.minDelta])).toEqual([
      [6, 2],
      [-2, -5],
    ])
    // 最后一笔成交的时间（集群统计的 Duration、Volume/sec 用）
    expect(bars.map((bar) => bar.lastTime)).toEqual([3, 5])
  })

  it('时间柱：time 是这一段的开头，lastTime 是这一段里最后一笔的时间', () => {
    const bars = build({ type: 'time', ms: 60_000 }, [trade(5_000, 100), trade(42_000, 101), trade(61_000, 100)])
    expect(bars.map((bar) => [bar.time, bar.lastTime])).toEqual([
      [0, 42_000],
      [60_000, 61_000],
    ])
  })

  it('Range：最高最低差到 N 个最小价位收；跳空的那笔开下一根', () => {
    const bars = build({ type: 'range', ticks: 4 }, prints([100, 101, 99, 103, 102, 101, 110, 108, 106]))
    expect(ohlc(bars)).toEqual([
      [100, 103, 99, 103],
      [102, 102, 101, 101],
      [110, 110, 106, 106],
    ])
  })

  it('Range 数的是品种的最小价位：最小价位 0.25 时 4 跳是 1 块钱（不从价格精度推成 0.01）', () => {
    const bars = build({ type: 'range', ticks: 4 }, prints([100, 100.5, 99.75, 100.75, 100.5, 102, 101.25]), 0.25)
    expect(ohlc(bars)).toEqual([
      [100, 100.75, 99.75, 100.75],
      [100.5, 100.5, 100.5, 100.5],
      [102, 102, 101.25, 101.25],
    ])
  })

  it('Renko：顺着走一块砖、反转两块砖，带影线；跳过几块砖时其余是空砖', () => {
    const bars = build({ type: 'renko', ticks: 10 }, prints([103, 108, 110, 112, 95, 90, 125, 121]))
    expect(ohlc(bars)).toEqual([
      [100, 110, 100, 110],
      [100, 112, 90, 90],
      [100, 125, 100, 110],
      [110, 120, 110, 120],
      [121, 121, 121, 121],
    ])
    expect(bars.map((bar) => bar.volume)).toEqual([3, 3, 1, 0, 1])
    expect(priceVolumeRows(bars[3].priceVolumes!)).toEqual([])
  })

  it('按价格百分比定格子：每个 UTC 日用当天第一笔换算，盖过 ticks，换日重算', () => {
    const day = (start: number, at: number) => prints([start, start * 1.25, start * 1.35], at)
    const bars = build({ type: 'renko', ticks: 1, percent: 10 }, [...day(100, 0), ...day(1000, DAY)])
    const bricks = bars.filter((bar) => bar.open !== bar.close).map((bar) => [bar.open, bar.close])
    expect(bricks).toEqual([
      [100, 110],
      [110, 120],
      [120, 130],
      [1000, 1100],
      [1100, 1200],
      [1200, 1300],
    ])
    // 百分比小到不足一个最小价位时按一个最小价位。
    const tiny = build({ type: 'renko', ticks: 50, percent: 0.001 }, prints([100, 101, 102]))
    expect(tiny.slice(0, 2).map((bar) => bar.close - bar.open)).toEqual([1, 1])
  })

  it('Reversal：往一边走出 Probe 之后回撤 Value 收，两个方向都算', () => {
    const bars = build(
      { type: 'reversal', probe: 3, value: 2 },
      prints([100, 101, 103, 102, 101, 100, 98, 97, 98, 99, 98]),
    )
    expect(ohlc(bars)).toEqual([
      [100, 103, 100, 101],
      [100, 100, 97, 99],
      [98, 98, 98, 98],
    ])
  })

  it('Line break（3 线、1 秒一根时间柱）：收盘价高过前 3 根线的最高、低于最低才画新线；反转的线从上一根线的开价起', () => {
    // 手算（最小价位 1，参照是第一个收盘价 100，一秒一笔所以每笔都是一个收盘价）：
    // 101 > 100 画 100→101；102 > 101 画 101→102；101 在 [100,102] 里不画；103 画 102→103；104 画 103→104；
    // 102、101 在前三根（101→102、102→103、103→104）的 [101,104] 里不画（101 不低于 101）；
    // 100 < 101 反转，从上一根的实体底 103 起画 103→100；99 < 100 画 100→99；
    // 104 在前三根（103→104、103→100、100→99）的 [99,104] 里不画（不高于 104）；105 > 104 反转，从上一根的实体顶 100 起画 100→105。
    const bars = build(
      { type: 'lineBreak', lines: 3, ms: 1000 },
      seconds([100, 101, 102, 101, 103, 104, 102, 101, 100, 99, 104, 105]),
    )
    expect(ohlc(bars)).toEqual([
      [100, 101, 100, 101],
      [101, 102, 101, 102],
      [102, 103, 102, 103],
      [103, 104, 103, 104],
      [103, 103, 100, 100],
      [100, 100, 99, 99],
      [100, 105, 100, 105],
    ])
    // 没画新线的成交归当前那根；第一根之前的第一笔成交也算进第一根。
    expect(bars.map((bar) => bar.volume)).toEqual([2, 2, 1, 3, 1, 2, 1])
  })

  it('Line break：线数是 1 时每次比上一根的收盘价高（低）就画新线', () => {
    const bars = build({ type: 'lineBreak', lines: 1, ms: 1000 }, seconds([100, 102, 101, 99, 99, 103]))
    // 参照 100：102 画 100→102；101 在 [100,102] 里不画；99 < 100 反转，从实体底 100 起画 100→99；99 不画（不低于 99）；
    // 103 > 100 反转，从实体顶 100 起画 100→103。
    expect(ohlc(bars)).toEqual([
      [100, 102, 100, 102],
      [100, 100, 99, 99],
      [100, 103, 100, 103],
    ])
  })

  it('Line break：只看每根时间柱的收盘价，柱里的尖刺不算；还没收的那根按现在的收盘价画暂定的线，价格变了线跟着变', () => {
    // 手算（3 线、1 分钟一根）：第 0 分钟收 101，作参照；第 1 分钟收 103 > 101，第一根线 101→103（两分钟的 6 笔都算进它）；
    // 第 2 分钟收 104 > 103，画 103→104（中间那笔 90 不算）；第 3 分钟收 99 < 101（前三根的最低），反转，从上一根的实体底 103 起画 103→99（中间那笔 120 不算）。
    const minute = (n: number, prices: number[]) => prices.map((price, i) => trade(n * 60_000 + i * 1000, price))
    const trades = [
      ...minute(0, [100, 105, 101]),
      ...minute(1, [102, 99, 103]),
      ...minute(2, [104, 90, 104]),
      ...minute(3, [100, 120, 99]),
    ]
    const bars = build({ type: 'lineBreak', lines: 3, ms: 60_000 }, trades)
    expect(ohlc(bars)).toEqual([
      [101, 103, 101, 103],
      [103, 104, 103, 104],
      [103, 103, 99, 99],
    ])
    expect(bars.map((bar) => bar.volume)).toEqual([6, 3, 3])

    // 第 3 分钟进行中：收 100 时暂定一根 103→100，120 来了变成向上的 104→120，99 来了再变回 103→99；前两根不动。
    const builder = tradeBars({ type: 'lineBreak', lines: 3, ms: 60_000 }, 1)
    builder.push(trades.slice(0, 9))
    const settled = builder.bars
    expect(ohlc(settled)).toEqual([
      [101, 103, 101, 103],
      [103, 104, 103, 104],
    ])
    builder.push([trades[9]])
    expect(ohlc(builder.bars).at(-1)).toEqual([103, 103, 100, 100])
    builder.push([trades[10]])
    expect(ohlc(builder.bars).at(-1)).toEqual([104, 120, 104, 120])
    builder.push([trades[11]])
    expect(ohlc(builder.bars).at(-1)).toEqual([103, 103, 99, 99])
    expect(builder.bars.slice(0, 2)).toEqual(settled)

    // 第 4 分钟来了一笔收 100：第 3 分钟的收盘 99 定下这根线；100 在前三根的 [99,104] 里，归这根线（它的量加一笔）。
    builder.push([trade(4 * 60_000, 100)])
    expect(ohlc(builder.bars).at(-1)).toEqual([103, 103, 99, 99])
    expect(builder.bars.at(-1)!.volume).toBe(4)
  })

  it('Kagi（反转量 5）：顺着走延长当前线，回头够 5 才换方向，新线从上一条的极值起', () => {
    // 手算：参照 100，103 不够 5；105 走出 5，画上涨线 100→105；108 延长到 108；104（回头 4）不换；103（回头 5）换方向，108→103；
    // 99 延长下跌线到 99；101（回头 2）不换；106（回头 7）换方向，99→106；110 延长到 110。
    const bars = build({ type: 'kagi', ticks: 5 }, prints([100, 103, 105, 108, 104, 103, 99, 101, 106, 110]))
    expect(ohlc(bars)).toEqual([
      [100, 108, 100, 108],
      [108, 108, 99, 99],
      [99, 110, 99, 110],
    ])
    // 换方向的那一笔归新的一条线；第一条线之前攒的成交归第一条。
    expect(bars.map((bar) => bar.volume)).toEqual([5, 3, 2])
  })

  it('Kagi 阴阳：往上过前肩变阳、往下破前腰变阴，从突破的那个价位起换；没突破就保持', () => {
    // 手算（反转量 5，价格即最小价位）：
    // 100 是参照，104 不够；110 走出反转量，第 1 条上涨线 100→110，第一条按方向定阳。
    // 104（回头 6）换方向，肩 = 110；第 2 条下跌线延长到 95，前腰还没有，保持阳。
    // 100（回头 5）换方向，腰 = 95；第 3 条上涨线 95→103，没过肩 110，仍是阳。
    // 98（回头 5）换方向，肩 = 103；第 4 条下跌线延长到 92：跌破腰 95，从 95 起变阴；98 在腰之上、没破 —— 先是阳。
    // 97（回头 5）换方向，腰 = 92；第 5 条上涨线 97 → 101 都没过肩 103，保持阴；105 过了 103，从 103 起变阳。
    // 100（回头 5）换方向，肩 = 105；第 6 条下跌线 105→99，没破腰 92，保持阳。
    const bars = build(
      { type: 'kagi', ticks: 5 },
      prints([100, 104, 110, 104, 95, 100, 103, 98, 92, 97, 101, 105, 100, 99]),
    )
    expect(ohlc(bars)).toEqual([
      [100, 110, 100, 110],
      [110, 110, 95, 95],
      [95, 103, 95, 103],
      [103, 103, 92, 92],
      [92, 105, 92, 105],
      [105, 105, 99, 99],
    ])
    expect(bars.map((bar) => bar.yang)).toEqual([true, true, true, false, true, true])
    expect(bars.map((bar) => bar.turn)).toEqual([undefined, undefined, undefined, 95, 103, undefined])
  })

  it('Kagi 阴阳：第一条往下是阴；往上没过前肩一直保持细', () => {
    // 手算（反转量 5）：100 为参照，94 走出反转量，第 1 条下跌线 100→94，按方向定阴；99（回头 5）换方向，腰 = 94，上涨线延长到 101，
    // 前肩还没有，保持阴；95（回头 6）换方向，肩 = 101，下跌线延长到 88（本来就是阴）；93（回头 5）换方向，腰 = 88，上涨线延长到 98，
    // 没过肩 101，仍是阴，一条线里没有换粗细。
    const bars = build({ type: 'kagi', ticks: 5 }, prints([100, 94, 99, 101, 95, 88, 93, 98]))
    expect(ohlc(bars)).toEqual([
      [100, 100, 94, 94],
      [94, 101, 94, 101],
      [101, 101, 88, 88],
      [88, 98, 88, 98],
    ])
    expect(bars.map((bar) => bar.yang)).toEqual([false, false, false, false])
    expect(bars.map((bar) => bar.turn)).toEqual([undefined, undefined, undefined, undefined])
  })

  it('Kagi：第一条线可以向下', () => {
    expect(ohlc(build({ type: 'kagi', ticks: 5 }, prints([100, 98, 95, 94])))).toEqual([[100, 100, 94, 94]])
  })

  it('Point & figure（格子 10、反转 3 格）：X 列涨、O 列跌，格子对齐在 10 的整数倍，新列从旧列顶（底）往里缩一格', () => {
    // 手算：参照 105 在第 10 格（[100,110)）；112（第 11 格）走出一格，X 列 10–11 格；125 加到第 12 格；121、108（第 10 格）不到反转线（第 9 格）；
    // 99（第 9 格）反转，O 列从第 11 格画到第 9 格；85 延长到第 8 格；95（第 9 格）不到 8+3；112（第 11 格）反转，X 列从第 9 格画到第 11 格；131 加到第 13 格。
    // 列的上下沿是格的边：第 a 到第 b 格是 [a×10, (b+1)×10]。
    const bars = build(
      { type: 'pointFigure', ticks: 10, reversal: 3 },
      prints([105, 112, 125, 121, 108, 99, 85, 95, 112, 131]),
    )
    expect(ohlc(bars)).toEqual([
      [100, 130, 100, 130],
      [120, 120, 80, 80],
      [90, 140, 90, 140],
    ])
    expect(bars.map((bar) => bar.box)).toEqual([10, 10, 10])
    expect(bars.map((bar) => bar.volume)).toEqual([5, 3, 2])
  })

  it('Point & figure：反转 1 格时一格就换列；最小价位 0.25 时格子数的是跳数', () => {
    // 格子 2 跳 = 0.5 元：100.25 在第 200 格（[100,100.5)）；100.75（第 201 格）X 列 200–201；100.5（第 201 格）不变；
    // 99.75（第 199 格）≤ 201 − 1 换成 O 列，从第 200 格画到第 199 格。
    const bars = build({ type: 'pointFigure', ticks: 2, reversal: 1 }, prints([100.25, 100.75, 100.5, 99.75]), 0.25)
    expect(ohlc(bars)).toEqual([
      [100, 101, 100, 101],
      [100.5, 100.5, 99.5, 99.5],
    ])
    expect(bars.map((bar) => bar.box)).toEqual([0.5, 0.5])
  })

  it('价格型柱每个 UTC 日开头断开、重新起算；一天里没出第一根线的成交不进任何柱', () => {
    const bars = build({ type: 'kagi', ticks: 5 }, [
      trade(DAY - 3, 100),
      trade(DAY - 2, 106),
      trade(DAY - 1, 102),
      trade(DAY, 200),
      trade(DAY + 1, 204),
      trade(DAY + 2, 205),
    ])
    expect(ohlc(bars)).toEqual([
      [100, 106, 100, 106],
      [200, 205, 200, 205],
    ])
    expect(bars.map((bar) => bar.volume)).toEqual([3, 3])
    expect(build({ type: 'kagi', ticks: 5 }, prints([100, 101, 102]))).toEqual([])
  })

  it('时间柱：按周期对齐开盘时间', () => {
    const bars = build({ type: 'time', ms: 60_000 }, [
      trade(5_000, 1),
      trade(30_000, 2),
      trade(61_000, 3),
      trade(185_000, 4),
    ])
    expect(bars.map((bar) => [bar.time, bar.open, bar.close])).toEqual([
      [0, 1, 2],
      [60_000, 3, 3],
      [180_000, 4, 4],
    ])
  })

  it('时间柱：桶从每个 UTC 日 0 点起算，不整除一天的周期当天最后一根截短、次日重新起算', () => {
    const MIN = 60_000
    const bars = build({ type: 'time', ms: 7 * MIN }, [
      trade(DAY - 9 * MIN, 1), // 23:51 → 23:48 起的桶（0 点起第 205 个 7 分钟，23:48–23:55）
      trade(DAY - 3 * MIN, 2), // 23:57 → 23:55 起的桶，只有 5 分钟
      trade(DAY - 1, 3), // 23:59:59.999 仍在 23:55 的桶
      trade(DAY + MIN, 4), // 次日 00:01 → 00:00 起的桶，不接着 23:55 往后数
      trade(DAY + 8 * MIN, 5), // 00:08 → 00:07 的桶
    ])
    expect(bars.map((bar) => [bar.time - DAY, bar.open, bar.close])).toEqual([
      [-12 * MIN, 1, 1],
      [-5 * MIN, 2, 3],
      [0, 4, 4],
      [7 * MIN, 5, 5],
    ])
  })

  it('每个 UTC 日开头断开，Renko 重新起算', () => {
    expect(build({ type: 'tick', trades: 10 }, [trade(DAY - 1, 1), trade(DAY, 2)]).map((bar) => bar.time)).toEqual([
      DAY - 1,
      DAY,
    ])
    const bars = build({ type: 'renko', ticks: 10 }, [
      trade(DAY - 2, 103),
      trade(DAY - 1, 117),
      trade(DAY, 117),
      trade(DAY + 1, 130),
    ])
    expect(ohlc(bars)).toEqual([
      [100, 117, 100, 110],
      [120, 130, 117, 130],
    ])
  })

  it('Trades：合并时同一毫秒、同一方向连着的几笔合成一根（跟磁带一样），方向不明的不合；分开时一笔一根', () => {
    const trades = [
      trade(0, 100, 1, 'buy'),
      trade(0, 101, 2, 'buy'),
      trade(0, 101, 1, 'sell'),
      trade(1, 101, 1, 'sell'),
      trade(1, 102, 1, 'unknown'),
      trade(1, 102, 1, 'unknown'),
    ]
    const merged = build({ type: 'trades', merge: true }, trades)
    expect(merged.map((bar) => [bar.time, bar.open, bar.close, bar.volume, bar.buyVolume])).toEqual([
      [0, 100, 101, 3, 3],
      [0, 101, 101, 1, 0],
      [1, 101, 101, 1, 0],
      [1, 102, 102, 1, 0],
      [1, 102, 102, 1, 0],
    ])
    expect(build({ type: 'trades', merge: false }, trades).length).toBe(6)
  })

  it('只留最后几根（Order Flow 实时一直往下建）；之后照常接着建', () => {
    const builder = tradeBars({ type: 'trades', merge: false }, 1)
    builder.push([trade(0, 1), trade(1, 2), trade(2, 3), trade(3, 4)])
    builder.trim(2)
    expect(builder.bars.map((bar) => bar.close)).toEqual([3, 4])
    builder.push([trade(4, 5)])
    expect(builder.bars.map((bar) => bar.close)).toEqual([3, 4, 5])
  })

  it('比上一笔早的跳过', () => {
    const bars = build({ type: 'tick', trades: 10 }, [trade(5, 1), trade(3, 9), trade(6, 2)])
    expect(ohlc(bars)).toEqual([[1, 2, 1, 2]])
  })
})

describe('逐笔建柱：还差多少收柱（照 ATAS 的 Bar Timer）', () => {
  const progress = (rule: TradeBarRule, trades: readonly Trade[], tickSize = 1) => {
    const builder = tradeBars(rule, tickSize)
    builder.push(trades)
    return builder.progress()
  }

  it('Tick 差几笔、Volume 差多少量、Delta 的绝对值差多少；刚收完那一刻没有正在形成的柱', () => {
    expect(progress({ type: 'tick', trades: 3 }, prints([1, 2]))).toEqual({ unit: 'trades', left: 1 })
    expect(progress({ type: 'tick', trades: 3 }, prints([1, 2, 3]))).toBeNull()
    expect(progress({ type: 'tick', trades: 3 }, prints([1, 2, 3, 4]))).toEqual({ unit: 'trades', left: 2 })
    expect(progress({ type: 'volume', volume: 10 }, [trade(0, 100, 4), trade(0, 100, 4)])).toEqual({
      unit: 'volume',
      left: 2,
    })
    expect(progress({ type: 'delta', delta: 5 }, [trade(0, 100, 3, 'buy'), trade(1, 100, 1, 'sell')])).toEqual({
      unit: 'delta',
      left: 3,
    })
  })

  it('Range、Renko：往上、往下收柱里近的那个，按最小价位数', () => {
    // 高 101、低 99、收 99：往上到 103 差 4，往下到 97 差 2。
    expect(progress({ type: 'range', ticks: 4 }, prints([100, 101, 99]))).toEqual({ unit: 'ticks', left: 2 })
    // 最小价位 0.25：高 100.5、低 99.75、收 99.75，往下到 99.5 差 1 跳（不是 0.01 的几十跳）。
    expect(progress({ type: 'range', ticks: 4 }, prints([100, 100.5, 99.75]), 0.25)).toEqual({ unit: 'ticks', left: 1 })
    // 砖从 100 起：往上到 110、往下到 90；收 108 差 2。
    expect(progress({ type: 'renko', ticks: 10 }, prints([103, 108]))).toEqual({ unit: 'ticks', left: 2 })
    // 收了一块往上的砖（100–110）之后：顺着走到 120 差 8，反转要到 90 差 22。
    expect(progress({ type: 'renko', ticks: 10 }, prints([103, 108, 110, 112]))).toEqual({ unit: 'ticks', left: 8 })
  })

  it('Line break、Kagi、Point & figure：离换线（换列）还差几个最小价位', () => {
    // Line break：最后三根的最高 105、最低 99，收 105：往上要 106 差 1，往下要 98 差 7。
    expect(
      progress(
        { type: 'lineBreak', lines: 3, ms: 1000 },
        seconds([100, 101, 102, 101, 103, 104, 102, 101, 100, 99, 104, 105]),
      ),
    ).toEqual({ unit: 'ticks', left: 1 })
    // Kagi：上涨线的极值 110，回头 5 换方向，收 110 差 5；收 107 差 2。
    expect(progress({ type: 'kagi', ticks: 5 }, prints([100, 103, 105, 108, 104, 103, 99, 101, 106, 110]))).toEqual({
      unit: 'ticks',
      left: 5,
    })
    expect(progress({ type: 'kagi', ticks: 5 }, prints([100, 105, 110, 107]))).toEqual({ unit: 'ticks', left: 2 })
    // 第一根线之前：参照 100，收 103，往上要 105 差 2。
    expect(progress({ type: 'kagi', ticks: 5 }, prints([100, 103]))).toEqual({ unit: 'ticks', left: 2 })
    // Point & figure：X 列顶在第 13 格，收 131；掉到第 10 格（成交价 ≤ 109）换列，差 22。
    expect(
      progress(
        { type: 'pointFigure', ticks: 10, reversal: 3 },
        prints([105, 112, 125, 121, 108, 99, 85, 95, 112, 131]),
      ),
    ).toEqual({ unit: 'ticks', left: 22 })
  })

  it('Reversal：过了 Probe 之后差几跳回撤到收柱，没过 Probe 时不知道；时间柱、一笔一根没有', () => {
    const rule: TradeBarRule = { type: 'reversal', probe: 3, value: 2 }
    expect(progress(rule, prints([100, 101]))).toBeNull()
    expect(progress(rule, prints([100, 101, 103]))).toEqual({ unit: 'ticks', left: 2 })
    expect(progress(rule, prints([100, 101, 103, 102]))).toEqual({ unit: 'ticks', left: 1 })
    expect(progress({ type: 'time', ms: 60_000 }, prints([1]))).toBeNull()
    expect(progress({ type: 'trades', merge: true }, prints([1]))).toBeNull()
  })
})

describe('逐笔建柱：价位明细', () => {
  it('每个价位的主动买、主动卖、笔数；方向不明的只进量与笔数；价格升序、按最小价位换回不带浮点误差', () => {
    const [bar] = build(
      { type: 'tick', trades: 10 },
      [trade(0, 0.3, 2, 'buy'), trade(0, 0.1, 1, 'sell'), trade(1, 0.3, 4, 'sell'), trade(2, 0.2, 5, 'unknown')],
      0.1,
    )
    expect(priceVolumeRows(bar.priceVolumes!)).toEqual([
      { price: 0.1, volume: 1, trades: 1, buyVolume: 0, sellVolume: 1 },
      { price: 0.2, volume: 5, trades: 1, buyVolume: 0, sellVolume: 0 },
      { price: 0.3, volume: 6, trades: 2, buyVolume: 2, sellVolume: 4 },
    ])
    expect([bar.open, bar.high, bar.low, bar.close]).toEqual([0.3, 0.3, 0.1, 0.2])
  })

  it.each(RULES)(
    '$type：每根柱的价位明细加起来等于柱的量、主动买量与笔数；柱内 Delta 的高低夹住收盘时的 Delta',
    (rule) => {
      const trades = stream(7)
      const bars = build(rule, trades, 0.25)
      expect(bars.length).toBeGreaterThan(5)
      let total = 0
      for (const bar of bars) {
        const rows = priceVolumeRows(bar.priceVolumes!)
        expect(rows.reduce((sum, row) => sum + row.volume, 0)).toBeCloseTo(bar.volume, 9)
        expect(rows.reduce((sum, row) => sum + row.buyVolume, 0)).toBeCloseTo(bar.buyVolume!, 9)
        const delta = rows.reduce((sum, row) => sum + row.buyVolume - row.sellVolume, 0)
        if (bar.volume > 0) {
          expect(bar.maxDelta! + 1e-9).toBeGreaterThanOrEqual(delta)
          expect(bar.minDelta! - 1e-9).toBeLessThanOrEqual(delta)
        }
        for (let i = 1; i < rows.length; i++) expect(rows[i].price).toBeGreaterThan(rows[i - 1].price)
        total += rows.reduce((sum, row) => sum + row.trades, 0)
      }
      expect(total).toBe(trades.length)
      for (let i = 1; i < bars.length; i++) expect(bars[i].time).toBeGreaterThanOrEqual(bars[i - 1].time)
    },
  )
})

describe('逐笔建柱：价差分段（照 ATAS Spread Volumes）', () => {
  const quoted = (price: number, amount: number, side: Trade['side'], bid: number, ask: number): Trade => ({
    ...trade(0, price, amount, side),
    before: { bid, bidSize: 1, ask, askSize: 1 },
  })

  it('按成交前的买一卖一分段：主动买记在卖一、主动卖记在买一，报价一变开新段；没报价、方向不明、价在中间的不算', () => {
    const [bar] = build({ type: 'tick', trades: 10 }, [
      quoted(101, 2, 'buy', 100, 101),
      quoted(100, 3, 'sell', 100, 101),
      quoted(101, 1, 'buy', 100, 101),
      trade(0, 101, 9, 'buy'),
      quoted(101, 9, 'unknown', 100, 101),
      quoted(101, 9, 'buy', 100, 102),
      quoted(102, 4, 'buy', 101, 102),
      quoted(100, 5, 'sell', 100, 101),
    ])
    // 报价 [100, 102] 的那笔价在中间，整笔不算，也不开段；下一笔 [101, 102] 开第二段。
    expect([...bar.spreads!]).toEqual([100, 101, 3, 3, 101, 102, 0, 4, 100, 101, 5, 0])
  })

  it('每根柱从新段开始；一段都没有的柱没有这一项', () => {
    const bars = build({ type: 'tick', trades: 2 }, [
      quoted(101, 1, 'buy', 100, 101),
      quoted(101, 1, 'buy', 100, 101),
      quoted(101, 2, 'buy', 100, 101),
      trade(0, 101, 1, 'buy'),
      trade(0, 101, 1, 'buy'),
    ])
    expect(bars.map((bar) => (bar.spreads ? [...bar.spreads] : null))).toEqual([
      [100, 101, 0, 2],
      [100, 101, 0, 2],
      null,
    ])
  })
})

describe('逐笔建柱：历史与实时一致', () => {
  it.each(RULES)('$type：一次加完与一笔一笔、一批一批地加，建出的柱一样；返回的序号之前的柱不变', (rule) => {
    const trades = stream(11)
    const whole = build(rule, trades, 0.25)
    const live = tradeBars(rule, 0.25)
    const next = random(3)
    for (let at = 0; at < trades.length;) {
      const size = next() < 0.5 ? 1 : 1 + Math.floor(next() * 40)
      const before = live.bars
      const from = live.push(trades.slice(at, at + size))
      for (let i = 0; i < from; i++) expect(live.bars[i]).toBe(before[i])
      expect(from).toBeLessThanOrEqual(before.length)
      at += size
    }
    expect(live.bars).toEqual(whole)
    expect(live.push([])).toBe(live.bars.length)
  })

  it('从别处建好的时间柱接着建：在哪儿接都跟一次建全的一样；别的柱不给接', () => {
    const next = random(7)
    const trades = Array.from({ length: 400 }, (_, i) =>
      // 每三笔同一毫秒：接的地方常落在一张主动单中间。
      trade(
        Math.floor(i / 3) * 4500,
        100 + Math.floor(next() * 12),
        1 + Math.floor(next() * 5),
        next() < 0.7 ? 'buy' : 'sell',
      ),
    )
    const rule: TradeBarRule = { type: 'time', ms: 60_000 }
    const whole = build(rule, trades)
    for (let cut = 1; cut < trades.length; cut++) {
      const builder = tradeBars(rule, 1)
      const tally = orderTally((price) => price)
      for (const { time, side, price, amount } of trades.slice(0, cut)) tally.add(time, side, price, amount)
      builder.resume(build(rule, trades.slice(0, cut)), tally.last())
      builder.push(trades.slice(cut))
      expect(builder.bars).toEqual(whole)
    }
    expect(() => tradeBars({ type: 'tick', trades: 5 }, 1).resume([], null)).toThrow()
    // 同一毫秒里一样大的两张，其中一张带浮点尾巴（0.1 + 0.2）：接的还是最后那张。
    const parts = [
      trade(0, 100, 0.3, 'buy'),
      trade(0, 99, 0.1, 'sell'),
      trade(0, 101, 0.1, 'buy'),
      trade(0, 102, 0.2, 'buy'),
    ]
    const more = trade(0, 103, 0.1, 'buy')
    const tail = tradeBars(rule, 1)
    tail.resume(build(rule, parts), { time: 0, buy: true, size: 0.1 + 0.2, money: 10.1 + 20.4, fills: 2 })
    tail.push([more])
    expect(tail.bars[0].bigOrders).toEqual(build(rule, [...parts, more])[0].bigOrders)
    // 不带单笔大小的柱接不了：不能从零数起。
    const [{ orderSizes: _, ...bare }] = build(rule, trades.slice(0, 5))
    expect(() => tradeBars(rule, 1).resume([bare], null)).toThrow('no order sizes')
  })
})
