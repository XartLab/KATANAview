// SPDX-License-Identifier: AGPL-3.0-only
import { createStore } from '@tanstack/react-store'
import { describe, expect, it, vi } from 'vite-plus/test'
import type { PanelHost } from '../host'
import type { ActionResult, PanelAction, PanelContext, PanelInstance } from '../types'
import { hasSameGroupChart, openSymbolOnChart } from './open-symbol-on-chart'

function widget(id: string, kind: PanelInstance['kind'], group: PanelInstance['group'], symbol: string | null = null) {
  return { id, kind, group, symbol, config: { settings: {} } } as unknown as PanelInstance
}

function makeRig({
  self,
  others = [],
  dispatchResult = { ok: true },
}: {
  self: PanelInstance
  others?: PanelInstance[]
  dispatchResult?: ActionResult
}) {
  const actions: PanelAction[] = []
  const showAlertOnChart = vi.fn((_symbol: string, _at?: number) => ({ ok: true as const, id: 'opened-chart' }))
  const store = createStore({
    prefs: {},
    workspace: {
      workspaces: [
        {
          id: 'ws-1',
          name: '默认',
          layout: { panes: [{ widgets: [self, ...others] }] },
        },
      ],
    },
  })
  const host = { store, showAlertOnChart } as unknown as PanelHost
  const ctx = {
    workspaceId: 'ws-1',
    instance: self,
    dispatch: (action: PanelAction) => {
      actions.push(action)
      return dispatchResult
    },
  } as unknown as PanelContext
  return { ctx, host, actions, showAlertOnChart }
}

describe('openSymbolOnChart 统一看图', () => {
  it('同联动组已有图表：只发 symbol 动作，不调 showAlertOnChart（不抢焦点）；已是同一品种时不重复发', () => {
    const self = widget('wl', 'watchlist', 'A', 'BTCUSDT.BINANCE')
    const chart = widget('ch', 'chart', 'A', 'BTCUSDT.BINANCE')
    const { ctx, host, actions, showAlertOnChart } = makeRig({ self, others: [chart] })

    expect(hasSameGroupChart(ctx, host)).toBe(true)
    expect(openSymbolOnChart(ctx, host, 'ETHUSDT.BINANCE')).toEqual({ ok: true })
    expect(actions).toEqual([{ type: 'symbol', symbol: 'ETHUSDT.BINANCE' }])
    expect(showAlertOnChart).not.toHaveBeenCalled()

    expect(openSymbolOnChart(ctx, host, 'BTCUSDT.BINANCE')).toEqual({ ok: true })
    expect(actions).toHaveLength(1)
    expect(showAlertOnChart).not.toHaveBeenCalled()
  })

  it('没联动或同组没有图表：先校验并同步同组其他面板，再照提醒面板的做法打开图', () => {
    const unlinked = makeRig({ self: widget('wl', 'watchlist', null, 'BTCUSDT.BINANCE') })
    expect(hasSameGroupChart(unlinked.ctx, unlinked.host)).toBe(false)
    expect(openSymbolOnChart(unlinked.ctx, unlinked.host, 'BTCUSDT.BINANCE')).toEqual({ ok: true, id: 'opened-chart' })
    expect(unlinked.actions).toEqual([{ type: 'symbol', symbol: 'BTCUSDT.BINANCE' }])
    expect(unlinked.showAlertOnChart).toHaveBeenCalledWith('BTCUSDT.BINANCE', undefined)

    const groupedNoChart = makeRig({
      self: widget('pos', 'positions', 'A'),
      others: [widget('ch-b', 'chart', 'B')],
    })
    expect(hasSameGroupChart(groupedNoChart.ctx, groupedNoChart.host)).toBe(false)
    expect(openSymbolOnChart(groupedNoChart.ctx, groupedNoChart.host, '600519.XSHG', 1_700_000_000_000)).toEqual({
      ok: true,
      id: 'opened-chart',
    })
    expect(groupedNoChart.actions).toEqual([{ type: 'symbol', symbol: '600519.XSHG' }])
    expect(groupedNoChart.showAlertOnChart).toHaveBeenCalledWith('600519.XSHG', 1_700_000_000_000)
  })

  it('dispatch 拒绝该品种时原样返回失败，不打开图表', () => {
    const { ctx, host, showAlertOnChart } = makeRig({
      self: widget('scr', 'screener', null),
      dispatchResult: { ok: false, message: '未知品种' },
    })
    expect(openSymbolOnChart(ctx, host, 'BAD')).toEqual({ ok: false, message: '未知品种' })
    expect(showAlertOnChart).not.toHaveBeenCalled()
  })
})
