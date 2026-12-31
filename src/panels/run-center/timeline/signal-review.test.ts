// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { evaluateSignals, signalsIn, signalSpan } from './signal-review'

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
