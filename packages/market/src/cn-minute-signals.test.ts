// SPDX-License-Identifier: AGPL-3.0-only
// 盘中信号（分钟 K）跟金样例逐位一致（#2760）。cn-minute-signals.vectors.json 由一次性 Python 脚本（不进仓库）跑出：
// - 照 cn-minute-signals.ts 文件头的口径写的参考实现给出每个用例的特征、触发与之后的表现（金样例存的是它的值，这里逐位对）；
// - source 为 tsp 的用例，脚本另拿 tick-stock-panel（shy3130/tick-stock-panel，提交 ef7a9c9，MIT，2026-12-07 读）原样的
//   build_feature_frame 与 custom_signals.py 第 576–706 行（build_intraday_expressions、apply_intraday_edges）跑同一份输入，
//   触发逐根相同、特征相对误差 ≤ 1e-12（实测最大差 2.2e-16：polars 的除法末位跟逐个算的不同）。量从股换成手喂给它（它的均价按额 ÷（手 × 100））。
// - source 为 ours 的用例是跟 TSP 不同的几处（deviation 写了哪一处）：冷却、早盘缺柱的开盘 30 分钟、竞价柱、按日给的昨收。
// 用例的输入：tsp-crosses-edge 与 tsp-prev-day-not-accumulated 取自 TSP 的 backend/tests/test_intraday_monitor_signals.py，其余是固定种子的随机走势。
import { describe, expect, it } from 'vite-plus/test'
import {
  MINUTE_FEATURES,
  builtinSignal,
  createMinuteSignalWatcher,
  minuteFeatures,
  replaySignal,
  signalHits,
  summarizeTriggers,
  type MinuteBar,
  type MinuteSignal,
} from './cn-minute-signals'
import vectors from './cn-minute-signals.vectors.json'

type Vector = {
  name: string
  source: 'tsp' | 'ours'
  deviation?: string
  prevClose: number | null | Record<string, number>
  bars: number[][]
  signals: MinuteSignal[]
  features?: (number | null)[][]
  hits: Record<string, number[]>
  replay: Record<string, { time: number; after: Record<string, number | null> }[]>
}

const cases = vectors as unknown as Vector[]
const barsOf = (rows: number[][]): MinuteBar[] =>
  rows.map(([time, open, high, low, close, volume, amount]) => ({
    time,
    open,
    high,
    low,
    close,
    volume,
    ...(amount === undefined ? {} : { amount }),
  }))
const prevCloseOf = (value: Vector['prevClose']) => (day: string) =>
  value === null ? null : typeof value === 'number' ? value : (value[day] ?? null)

const at = (time: number) => new Date(time + 8 * 3_600_000).toISOString().slice(0, 16).replace('T', ' ')

describe('盘中特征与触发跟金样例逐位一致', () => {
  it.each(cases)('$name（$source）', (vector) => {
    const bars = barsOf(vector.bars)
    const prevClose = prevCloseOf(vector.prevClose)
    const rows = minuteFeatures(bars, { prevClose })
    if (vector.features)
      expect(rows.map((row) => [row.index, ...MINUTE_FEATURES.map((name) => row[name])])).toEqual(vector.features)
    for (const signal of vector.signals) {
      const hits = signalHits(rows, signal).map((i) => rows[i].time)
      expect(hits.map(at), signal.id).toEqual(vector.hits[signal.id].map(at))
      const replay = replaySignal(bars, signal, { prevClose })
      expect(
        replay.triggers.map((trigger) => ({ time: trigger.time, after: trigger.after })),
        signal.id,
      ).toEqual(vector.replay[signal.id])
    }
  })

  it('金样例覆盖每个内置信号都至少触发过一次（不然逐位一致证明不了什么）', () => {
    const fired = new Set(cases.flatMap((vector) => Object.entries(vector.hits).filter(([, hits]) => hits.length > 0)))
    const ids = new Set([...fired].map(([id]) => id.replace(/\d+$/, '').replace(/Cool.*$/, '')))
    for (const id of [
      'avgCrossUp',
      'avgCrossDown',
      'turnUp',
      'turnDown',
      'open30Break',
      'open30Breakdown',
      'dayHigh',
      'dayLow',
      'volumeSurge',
    ])
      expect(ids.has(id), id).toBe(true)
  })
})

describe('口径的几处要点', () => {
  const d = (hh: number, mm: number, day = 17) => Date.UTC(2026, 6, day, hh - 8, mm)
  const flat = (time: number, price: number, volume = 100): MinuteBar => ({
    time,
    open: price,
    high: price,
    low: price,
    close: price,
    volume,
  })

  it('上升沿：条件一直成立只在变成立的那一根触发；当日第一根不触发', () => {
    const bars = [9, 11, 12, 13].map((price, i) => flat(d(9, 30 + i), price))
    const rows = minuteFeatures(bars, { prevClose: () => 10 })
    // 第二根起一直高于昨收：只在第二根（翻红）触发一次
    expect(signalHits(rows, builtinSignal('turnUp')).map((i) => rows[i].index)).toEqual([2])
    // 高于昨收是状态：第一根已经高于也不算（前值当成立）
    const above: MinuteSignal = { id: 'above', conditions: [{ left: 'pctPrevClose', op: 'gt', right: 0 }] }
    const high = minuteFeatures(
      [11, 12].map((price, i) => flat(d(9, 30 + i), price)),
      { prevClose: () => 10 },
    )
    expect(signalHits(high, above)).toEqual([])
  })

  it('只用已完成的柱：asOf 之前没走完的那一根不算', () => {
    const bars = [flat(d(9, 30), 9), flat(d(9, 31), 11)]
    expect(minuteFeatures(bars, { asOf: d(9, 31, 17) + 59_000 })).toHaveLength(1)
    expect(minuteFeatures(bars, { asOf: d(9, 32) })).toHaveLength(2)
  })

  it('同一时刻来了两根：留后一根', () => {
    const rows = minuteFeatures([flat(d(9, 30), 9), flat(d(9, 31), 10), flat(d(9, 31), 11)])
    expect(rows.map((row) => row.price)).toEqual([9, 11])
  })

  it('跨午休：放量窗口不跨时段，穿越的上一根跨午休也算', () => {
    const am = Array.from({ length: 10 }, (_, i) => flat(d(11, 20 + i), 10, 100))
    const pm = [flat(d(13, 0), 9, 100), flat(d(13, 1), 11, 300)]
    const rows = minuteFeatures([...am, ...pm], { prevClose: () => 10 })
    expect(rows.at(-2)!.volRatio1).toBeNull()
    expect(rows.at(-1)!.volRatio1).toBe(3)
    // 13:00 由 11:29 的 10 跌到 9：跨午休的翻绿照算
    expect(signalHits(rows, builtinSignal('turnDown')).map((i) => rows[i].time)).toEqual([d(13, 0)])
  })

  it('停牌（当天没有柱）没有特征、没有触发；缺昨收只让涨跌幅类为空', () => {
    expect(minuteFeatures([])).toEqual([])
    const rows = minuteFeatures([flat(d(9, 30), 9), flat(d(9, 31), 11)])
    expect(rows[1].pctPrevClose).toBeNull()
    expect(rows[1].pctOpen).toBeCloseTo(11 / 9 - 1, 12)
    expect(signalHits(rows, builtinSignal('turnUp'))).toEqual([])
  })

  it('汇总：平均、中位数、胜率只算有值的', () => {
    const summary = summarizeTriggers(
      [{ after: { m5: 0.02 } }, { after: { m5: -0.01 } }, { after: { m5: null } }, { after: { m5: 0.03 } }],
      [5],
    )
    expect(summary.count).toBe(4)
    expect(summary.horizons.m5.n).toBe(3)
    expect(summary.horizons.m5.mean).toBeCloseTo(0.04 / 3, 12)
    expect(summary.horizons.m5.median).toBe(0.02)
    expect(summary.horizons.m5.winRate).toBeCloseTo(2 / 3, 12)
    expect(summarizeTriggers([], [5]).horizons.m5).toEqual({ n: 0, mean: null, median: null, winRate: null })
  })
})

describe('盯盘判定器（照 TSP 的用例）', () => {
  const d = (hh: number, mm: number, day = 17) => Date.UTC(2026, 6, day, hh - 8, mm)
  const rows = (prices: number[], day = 17) =>
    prices.map((price, i) => ({
      time: d(9, 30 + i, day),
      open: price,
      high: price,
      low: price,
      close: price,
      volume: 100,
      amount: price * 100,
    }))
  const options = (now: number) => ({ prevClose: () => 10, asOf: now })

  it('首次只建基线；同一根不重复报；新的已完成柱才判', () => {
    const watch = createMinuteSignalWatcher([builtinSignal('avgCrossUp'), builtinSignal('turnDown')])
    expect(watch.update('600000.XSHG', rows([9]), options(d(9, 32)))).toEqual([])
    const up = watch.update('600000.XSHG', rows([9, 11]), options(d(9, 33)))
    expect(up.map((fire) => fire.signal)).toEqual(['avgCrossUp'])
    expect(watch.update('600000.XSHG', rows([9, 11]), options(d(9, 33) + 30_000))).toEqual([])
    const down = watch.update('600000.XSHG', rows([9, 11, 9]), options(d(9, 34)))
    expect(down.map((fire) => fire.signal)).toEqual(['turnDown'])
  })

  it('换了交易日重建基线，不补发', () => {
    const watch = createMinuteSignalWatcher([builtinSignal('turnUp')])
    watch.update('600000.XSHG', rows([9]), options(d(9, 32)))
    expect(watch.update('600000.XSHG', rows([9, 11], 18), options(d(9, 33, 18)))).toEqual([])
  })

  it('轮询漏了几分钟：新出现的几根上的触发都补上', () => {
    const watch = createMinuteSignalWatcher([builtinSignal('turnUp'), builtinSignal('turnDown')])
    watch.update('600000.XSHG', rows([9]), options(d(9, 31)))
    const fires = watch.update('600000.XSHG', rows([9, 11, 9]), options(d(9, 33)))
    expect(fires.map((fire) => [fire.signal, fire.time])).toEqual([
      ['turnUp', d(9, 31)],
      ['turnDown', d(9, 32)],
    ])
  })
})
