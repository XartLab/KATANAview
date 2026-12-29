// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, ChartApi } from '@katanaview/chart'
import { describe, expect, it } from 'vite-plus/test'
import { resolveSettings } from '../../kit/config'
import type { PanelAction, PanelContext } from '../../kit/types'
import { chartSpec } from '../spec'
import { dayFollower, picksTradeDay, revealDay, stepPickedDay } from './use-trade-day-pick'

// 日线图上选交易日（K16）：哪些图能选、←/→ 怎么挪、挪到最新那根清空（回到最近一个交易日）、挪出视野滚图。

const dates = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']
const bars: Bar[] = dates.map((date) => ({
  time: Date.parse(`${date}T00:00:00Z`),
  open: 1,
  high: 1,
  low: 1,
  close: 1,
  volume: 1,
}))

function fakeCtx(settings: Record<string, string | boolean>, group: string | null = 'A') {
  const actions: PanelAction[] = []
  const ctx = {
    // 存下的覆盖项：多股对比的成员标记（compareLink）就在这里。
    instance: { id: 'c1', group, config: { settings } },
    settings: resolveSettings(chartSpec, settings),
    dispatch: (action: PanelAction) => {
      actions.push(action)
      return { ok: true }
    },
  } as unknown as PanelContext
  return { ctx, actions }
}

function fakeChart(visible = { from: -0.5, to: 4.5 }) {
  const scrolled: number[] = []
  const chart = {
    mainSeries: () => ({ bars: () => bars }),
    visibleLogicalRange: () => visible,
    scrollBars: (step: number) => void scrolled.push(step),
  } as unknown as ChartApi
  return { chart, scrolled }
}

describe('能选交易日的图', () => {
  it('进了联动组的日线时间柱图才选；分时、别的周期、不进组的不选', () => {
    expect(picksTradeDay(fakeCtx({ timeframe: 'D' }).ctx)).toBe(true)
    expect(picksTradeDay(fakeCtx({ timeframe: 'D' }, null).ctx)).toBe(false)
    // 多股对比的成员（#3005）不进联动组也能选：同页所有分时跟着换到那天。
    expect(picksTradeDay(fakeCtx({ timeframe: 'D', compareLink: true }, null).ctx)).toBe(true)
    expect(picksTradeDay(fakeCtx({ timeframe: 'M5' }).ctx)).toBe(false)
    expect(picksTradeDay(fakeCtx({ timeframe: 'D', chartType: 'baseline', baselineAtPrevClose: true }).ctx)).toBe(false)
  })
})

describe('←/→ 挪选中的交易日', () => {
  it('有选中日时挪一根，写进交易日；拦下这个键', () => {
    const { ctx, actions } = fakeCtx({ timeframe: 'D', tradeDate: '2026-12-02' })
    expect(stepPickedDay(ctx, fakeChart().chart, -1)).toBe(true)
    expect(actions).toEqual([{ type: 'set', key: 'tradeDate', value: '2026-12-01' }])
  })

  it('挪到最新那根写空串（回到最近一个交易日，不把今天写死成日期）', () => {
    const { ctx, actions } = fakeCtx({ timeframe: 'D', tradeDate: '2026-12-03' })
    stepPickedDay(ctx, fakeChart().chart, 1)
    expect(actions).toEqual([{ type: 'set', key: 'tradeDate', value: '' }])
  })

  it('没有选中日、不是日线图：不拦，键照旧滚图', () => {
    expect(stepPickedDay(fakeCtx({ timeframe: 'D' }).ctx, fakeChart().chart, 1)).toBe(false)
    expect(stepPickedDay(fakeCtx({ timeframe: 'M5', tradeDate: '2026-12-02' }).ctx, fakeChart().chart, 1)).toBe(false)
  })

  it('挪到的那根在视野外：图跟着滚一根', () => {
    const { ctx } = fakeCtx({ timeframe: 'D', tradeDate: '2026-12-01' })
    const { chart, scrolled } = fakeChart({ from: 0.6, to: 4.5 })
    stepPickedDay(ctx, chart, -1)
    expect(scrolled).toEqual([-1])
  })
})

describe('别处换了交易日', () => {
  const chartAt = (visible: { from: number; to: number } | null, list: Bar[] = bars) => {
    const ranges: { from: number; to: number }[] = []
    const chart = {
      mainSeries: () => ({ bars: () => list }),
      visibleLogicalRange: () => visible,
      setVisibleLogicalRange: (range: { from: number; to: number }) => void ranges.push(range),
    } as unknown as ChartApi
    return { chart, ranges }
  }

  it('那根在视口外：挪到正中，看得见的根数不变；清空（回到最近一天）挪到最新那根', () => {
    const left = chartAt({ from: 2.5, to: 4.5 })
    expect(revealDay(left.chart, '2026-11-30')).toBe(true)
    expect(left.ranges).toEqual([{ from: -1, to: 1 }])
    const latest = chartAt({ from: -0.5, to: 1.5 })
    revealDay(latest.chart, null)
    expect(latest.ranges).toEqual([{ from: 3, to: 5 }])
  })

  it('已经看得见、这天没有柱：不动；柱还没到时说还没办', () => {
    const seen = chartAt({ from: -0.5, to: 4.5 })
    expect(revealDay(seen.chart, '2026-12-02')).toBe(true)
    // 这天在已经到的柱之内但不是交易日：没有柱，办完了。
    expect(revealDay(chartAt({ from: -0.5, to: 4.5 }, [bars[0], bars[2]]).chart, '2026-12-01')).toBe(true)
    expect(seen.ranges).toEqual([])
    expect(revealDay(chartAt(null, []).chart, '2026-12-02')).toBe(false)
  })

  it('更早的日子：同一次选日柱数变几次都只请求一次；补失败后切走再选回它，重新请求', () => {
    const loads: number[] = []
    const follow = dayFollower((time) => void loads.push(time))
    const { chart } = chartAt({ from: -0.5, to: 4.5 })
    const early = Date.parse('2026-11-02T00:00:00Z')
    follow(chart, '2026-11-02')
    follow(chart, '2026-11-02')
    follow(chart, '2026-11-02')
    expect(loads).toEqual([early])
    follow(chart, '2026-12-02')
    follow(chart, '2026-11-02')
    follow(chart, '2026-11-02')
    expect(loads).toEqual([early, early])
  })

  it('那天比已经到的柱都早（更早的历史还在分页）：算没办，柱到了再挪', () => {
    const early = chartAt({ from: -0.5, to: 4.5 })
    expect(revealDay(early.chart, '2026-11-02')).toBe(false)
    expect(early.ranges).toEqual([])
  })
})
