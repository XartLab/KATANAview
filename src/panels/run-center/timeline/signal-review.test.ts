// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { evaluateSignals, signalsIn, signalSpan, signalWindows, signalHorizons } from './signal-review'

const minute = 60000
const signals = Array.from({ length: 12 }, (_, i) => ({
  at: (i + 1) * minute + 400,
  bar: (i + 1) * minute,
  score: i % 2 ? -1 : 1,
  ordered: false,
}))
const bars = signals.map(({ bar, score }) => ({ time: bar + minute, open: 100, close: 100 + score }))

it('拒单和未下单信号同样入样，去重时保留首次看到的方向，不猜缺失的预测', () => {
  const observed = signalsIn(
    minute,
    12 * minute,
    [
      { at: 2 * minute, decision: { bar_ts: minute, reason: 'refused', weight: -0.2 } },
      { at: 3 * minute, decision: { bar_ts: minute, reason: 'ordered', weight: 0.2 } },
      { at: 4 * minute, decision: { bar_ts: 3 * minute, reason: 'ordered', target_qty: '10' } },
      { at: 6 * minute, decision: { bar_ts: 7 * minute, reason: 'ordered', weight: 0.3 } },
      { at: 8 * minute, decision: { bar_ts: 6 * minute, reason: 'signal_flat', weight: 0 } },
    ],
    [
      { barTs: 7 * minute, time: 9 * minute, action: 'sell', ordered: false, why: null },
      { barTs: 9 * minute, time: 10 * minute, action: 'hold', ordered: null, why: null },
    ],
  )
  expect(observed).toEqual([
    { at: 2 * minute, bar: minute, score: -0.2, ordered: false },
    { at: 9 * minute, bar: 7 * minute, score: -1, ordered: false },
  ])
})

it('从记录之后的下一整分钟开始，留出段只按时间切，前段价格反转不能污染结果', () => {
  const altered = bars.map((r, i) => (i < 9 ? { ...r, close: 500 } : r))
  const out = evaluateSignals(signals, altered, 14 * minute, 1)
  expect(out).toMatchObject({ count: 3, held: 3, hits: 3 })
  expect(out.ic).toBeCloseTo(1)
  expect(out.average).toBeCloseTo(0.01)
  expect(out.rows.at(-1)).toMatchObject({ start: 13 * minute, end: 14 * minute, outcome: { entry: 100, exit: 99 } })
  expect(signalSpan(signals, 14 * minute - 1, 1)).toEqual({ from: 2 * minute, to: 12 * minute })
  expect(evaluateSignals(signals, altered, 14 * minute - 1, 1).rows.at(-1)?.missing).toBe('pending')
})
it('跨午休、重复报价和未完成的窗口不计，方向常量不能当成有相关性', () => {
  const gapped = bars.filter((_, i) => i !== 10)
  expect(evaluateSignals(signals, gapped, 15 * minute, 3)).toMatchObject({
    count: 0,
    held: 3,
    hits: 0,
    average: null,
    ic: null,
  })
  expect(evaluateSignals(signals, [...bars, bars[11]], 16 * minute, 1).rows.at(-1)?.missing).toBe('gap')
  expect(
    evaluateSignals(
      signals.map((r) => ({ ...r, score: 1 })),
      bars,
      15 * minute,
      1,
    ).ic,
  ).toBeNull()
})

it('归档信号超出模型当前窗口仍可核对，同根按首次方向去重', () => {
  const old = signals.map((r) => ({ ...r, score: r.score * 0.5 }))
  expect(signalsIn(0, 14 * minute, [], [], [...old, ...signals])).toEqual(old)
})

it('假设往返成本可翻转方向命中，前段剔除触及留出价格的窗口，没走完或缺价拆开', () => {
  const windows = signalWindows(evaluateSignals(signals, bars, 14 * minute, 1).rows, 150)
  expect(windows[1]).toMatchObject({ holdout: true, count: 3, unordered: 3, hit: 0 })
  expect(windows[1].net).toBeCloseTo(-0.005)
  const gapped = signalWindows(
    evaluateSignals(
      signals,
      bars.filter((_, i) => i !== 10),
      14 * minute,
      3,
    ).rows,
    0,
  )
  expect(gapped[0]).toMatchObject({ count: 7, overlap: 2 })
  expect(gapped[1]).toMatchObject({ count: 0, gap: 1, pending: 2, net: null, hit: null })
})

it('信号衰减用同一批行情，不重叠窗口缺价不补位，秩相关保留并列名次和未下单样本', () => {
  const decisions = signals.map((record, i) => ({ ...record, ordered: i === 9 }))
  const [one, five, fifteen, hour] = signalHorizons(decisions, bars, 14 * minute, 150)
  expect(one).toMatchObject({ count: 3, held: 3, gap: 0, pending: 0, hit: 0 })
  expect(one.rankIc).toBeCloseTo(1)
  expect(one.ordered).toBeCloseTo(-0.005)
  expect(one.unordered).toBeCloseTo(-0.005)
  expect(five.samples.map((r) => r.at)).toEqual([signals[9].at])
  expect([five, fifteen, hour].every((h) => h.pending === 1 && h.count === 0 && h.hit === null)).toBe(true)
  const missing = signalHorizons(
    decisions,
    bars.filter((_, i) => i !== 9),
    30 * minute,
    0,
  )[1]
  expect(missing).toMatchObject({ gap: 1, count: 0 })
  expect(missing.samples[0].at).toBe(signals[9].at)
  const flat = signalHorizons(
    decisions.map((s) => ({ ...s, score: 1 })),
    bars,
    14 * minute,
    0,
  )
  expect(flat[0].rankIc).toBeNull()
})
