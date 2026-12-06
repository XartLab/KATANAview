// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { BUILTIN_SIGNALS, builtinSignal, minuteFeatures, signalHits } from '../cn-minute-signals'
import { dayReference } from './ashare'
import { SIM_INSTRUMENTS, simBars } from './sim-market'

// 模拟 A 股的分钟走势能把每个内置盘中信号（#2760）都触发出来：开发与浏览器测试用模拟行情点回放工具时不会是一张空表。
// 一个交易日、一个品种：不是每个信号每天都有，但五个交易日里每个都应该出现过。

const sh = (date: string, clock: string) => Date.parse(`${date}T${clock}:00+08:00`)
const DAYS = ['2026-10-12', '2026-10-13', '2026-10-14', '2026-10-15', '2026-10-16']
const MAIN_SH = SIM_INSTRUMENTS.find((item) => item.code === '605990')!

describe('模拟 A 股的分钟走势触发盘中信号', () => {
  it('五个交易日里每个内置信号都触发过；涨跌幅按交易所昨收', () => {
    const bars = DAYS.flatMap((date) =>
      simBars(MAIN_SH, 'M1', { start: sh(date, '00:00'), end: sh(date, '23:59'), limit: 2000, now: sh(date, '23:59') }),
    )
    expect(bars).toHaveLength(DAYS.length * 240)
    const prevClose = (day: string) => dayReference(MAIN_SH, Date.parse(`${day}T00:00:00Z`))?.prevClose ?? null
    const rows = minuteFeatures(bars, { prevClose })
    expect(rows.every((row) => row.pctPrevClose !== null)).toBe(true)
    const counts = Object.fromEntries(BUILTIN_SIGNALS.map((id) => [id, signalHits(rows, builtinSignal(id)).length]))
    for (const id of BUILTIN_SIGNALS) expect(counts[id], id).toBeGreaterThan(0)
  })
})
