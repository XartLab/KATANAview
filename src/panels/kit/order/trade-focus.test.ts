// SPDX-License-Identifier: AGPL-3.0-only
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vite-plus/test'
import type { BacktestTrade } from '../../../connections/sources/research'
import { pruneStrategyRuns, publishStrategyRun, startStrategyRun, type StrategyRun } from './strategy-runs'
import { clearTradeFocus, focusChartTrade, useReviewedRuns } from './trade-focus'

const reviewed = () => {
  let runs: readonly StrategyRun[] = []
  const Probe = () => {
    runs = useReviewedRuns('w')
    return null
  }
  renderToStaticMarkup(createElement(Probe))
  return runs.find((run) => run.key === 'focus-chart:l')!
}

it('选中一笔成交以后改成本：重算期间面板看到的是「在重算」，不是选中时那份', () => {
  const run: StrategyRun = {
    key: 'focus-chart:l',
    chartId: 'focus-chart',
    layerId: 'l',
    origin: 'script',
    symbol: 'A',
    title: 'x',
    initialCapital: 1000,
    signals: [],
    calendar: 'always',
    times: [0],
    settingsKey: 's',
    configKey: 'fee-0',
    status: { kind: 'done', result: { trades: [], fills: [], equity: [], skipped: [] } },
  }
  publishStrategyRun(run)
  focusChartTrade('w', run, { id: 0 } as BacktestTrade)
  expect(reviewed()).toBe(run)
  startStrategyRun({ ...run, configKey: 'fee-1' })
  expect(reviewed().updating).toBe(true)
  publishStrategyRun({ ...run, configKey: 'fee-1' })
  expect(reviewed().updating).toBeUndefined()
  expect(reviewed().configKey).toBe('fee-1')
  // 重算期间选中一笔、成本又改回来：算完看到的是新的那份，不卡在选中时的「在重算」。
  startStrategyRun({ ...run, configKey: 'fee-2' })
  focusChartTrade('w', reviewed(), { id: 0 } as BacktestTrade)
  publishStrategyRun({ ...run, configKey: 'fee-1' })
  expect(reviewed().updating).toBeUndefined()
  clearTradeFocus('w', 'focus-chart')
  pruneStrategyRuns('focus-chart', 'script', new Set())
})
