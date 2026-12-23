// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, ChartApi } from '@katanaview/chart'
import { describe, expect, it } from 'vite-plus/test'
import { resolveSettings } from '../../kit/config'
import type { PanelAction, PanelContext } from '../../kit/types'
import { chartSpec } from '../spec'
import { picksTradeDay, stepPickedDay } from './use-trade-day-pick'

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
