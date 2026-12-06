// SPDX-License-Identifier: AGPL-3.0-only
import { builtinSignal } from '@katanaview/market/cn-minute-signals'
import { describe, expect, it } from 'vite-plus/test'
import type { SignalMarks } from '../../analysis/minute-signal-marks'
import { chartNow, markPrint, signalMarkers } from './minute-signal-overlay'

// 图上的盘中信号标记（#2760）：哪几根、画成什么、点过的那一次怎么画。

const at = (hh: number, mm: number, day = 16) => Date.UTC(2026, 9, day, hh - 8, mm)
const bar = (time: number, close: number, open = close) => ({
  time,
  open,
  high: Math.max(open, close),
  low: Math.min(open, close),
  close,
  volume: 100,
})
// 10-15 收在 10，10-16：9 → 11 → 9 → 11（翻红两次、翻绿一次）
const bars = [bar(at(14, 59, 15), 10), bar(at(9, 30), 9), bar(at(9, 31), 11), bar(at(9, 32), 9), bar(at(9, 33), 11)]
const colors = { up: 'red', down: 'green' }
const marks = (patch: Partial<SignalMarks> = {}): SignalMarks => ({
  id: 'turnUp',
  signal: builtinSignal('turnUp'),
  label: '翻红',
  all: true,
  focus: null,
  ...patch,
})
const SYMBOL = '605990.XSHG'

describe('图上的盘中信号标记', () => {
  it('1 分钟图上画全部触发点：偏多的是低点下方的涨色上箭头；走完的柱才算', () => {
    const out = signalMarkers(bars, marks(), SYMBOL, true, at(9, 34), colors)
    expect(out.map((mark) => [mark.time, mark.shape, mark.position, mark.color])).toEqual([
      [at(9, 31), 'arrowUp', 'belowBar', 'red'],
      [at(9, 33), 'arrowUp', 'belowBar', 'red'],
    ])
    expect(out[0].tooltip).toBe('翻红 · 09:31 · 11')
    // 09:33 那根还没走完：不画
    expect(signalMarkers(bars, marks(), SYMBOL, true, at(9, 33, 16) + 30_000, colors)).toHaveLength(1)
  })

  it('点过的那一次画大一号、写字，不重复画；别的品种的不画', () => {
    const focused = signalMarkers(
      bars,
      marks({ focus: { symbol: SYMBOL, time: at(9, 31) } }),
      SYMBOL,
      true,
      at(9, 34),
      colors,
    )
    expect(focused).toHaveLength(2)
    const focus = focused.find((mark) => mark.id === `signal:focus:${at(9, 31)}`)!
    expect(focus.size).toBeGreaterThan(1)
    expect(focus.text).toBe('翻红 09:31')
    const other = signalMarkers(
      bars,
      marks({ focus: { symbol: '004998.XSHE', time: at(9, 31) } }),
      SYMBOL,
      true,
      at(9, 34),
      colors,
    )
    expect(other.every((mark) => !mark.id.includes('focus'))).toBe(true)
  })

  it('不在 1 分钟周期、或关了「图上标出」：只画点过的那一次', () => {
    const focus = { symbol: SYMBOL, time: at(9, 33) }
    expect(signalMarkers(bars, marks({ focus }), SYMBOL, false, at(9, 34), colors).map((mark) => mark.id)).toEqual([
      `signal:focus:${at(9, 33)}`,
    ])
    expect(signalMarkers(bars, marks({ focus: null, all: false }), SYMBOL, true, at(9, 34), colors)).toEqual([])
  })

  it('偏空的是高点上方的跌色下箭头；放量按那根的涨跌画圆点', () => {
    const down = signalMarkers(
      bars,
      marks({ id: 'turnDown', signal: builtinSignal('turnDown') }),
      SYMBOL,
      true,
      at(9, 34),
      colors,
    )
    expect(down.map((mark) => [mark.time, mark.shape, mark.position, mark.color])).toEqual([
      [at(9, 32), 'arrowDown', 'aboveBar', 'green'],
    ])
    const surge = [bar(at(9, 30), 10), bar(at(9, 31), 10), bar(at(9, 32), 10.5, 10), bar(at(9, 33), 10, 10.5)].map(
      (item, i) => ({
        ...item,
        volume: [100, 100, 300, 1000][i],
      }),
    )
    const out = signalMarkers(
      surge,
      marks({ id: 'volumeSurge', signal: builtinSignal('volumeSurge') }),
      SYMBOL,
      true,
      at(9, 34),
      colors,
    )
    expect(out.map((mark) => [mark.time, mark.shape, mark.color])).toEqual([[at(9, 32), 'circle', 'red']])
  })
})

describe('回放里的「现在」（Codex 意见，#2764）', () => {
  // 回放停在 09:33:30：09:33 那根还在形成，图上不该标；墙上时间早过了它，用墙上时间就会提前标出来。
  const replay = {
    session: 1,
    scope: 'all' as const,
    owner: 'chart-1',
    start: at(9, 30),
    step: 60_000,
    speed: 1,
    playing: false,
    wall: Date.UTC(2026, 11, 7),
    time: at(9, 33) + 30_000,
    rev: 1,
  }
  const wall = Date.UTC(2026, 11, 7, 3)

  it('跟着回放的图用回放时刻，正在形成的那根不标；不跟回放的图用墙上时间', () => {
    expect(chartNow(replay, 'chart-1', wall)).toBe(at(9, 33) + 30_000)
    expect(chartNow({ ...replay, scope: 'single' }, 'chart-2', wall)).toBe(wall)
    expect(chartNow(null, 'chart-1', wall)).toBe(wall)
    const now = chartNow(replay, 'chart-1', wall)
    expect(signalMarkers(bars, marks(), SYMBOL, true, now, colors).map((mark) => mark.time)).toEqual([at(9, 31)])
  })

  it('指纹跟着回放时刻的分钟走：回放走过一分钟就重算', () => {
    expect(markPrint(bars, at(9, 33) + 30_000)).not.toBe(markPrint(bars, at(9, 34)))
    expect(markPrint(bars, at(9, 33) + 10_000)).toBe(markPrint(bars, at(9, 33) + 50_000))
  })
})
