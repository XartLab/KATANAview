// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartApi } from '@katanaview/chart'
import { SIM_INSTRUMENTS, simBars } from '@katanaview/market/sim'
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../../i18n/i18n'
import type { PanelContext } from '../../kit/types'
import { SingleTradeReplay } from './SingleTradeReplay'
import type { ReplayTrade } from './trade-replay'

beforeAll(() => activateLocale('zh-CN'))

const bars = simBars(SIM_INSTRUMENTS[0], 'M1', { now: Date.UTC(2026, 9, 8, 3), limit: 4 })
const trade: ReplayTrade = {
  id: 't1',
  side: 'long',
  entryTime: bars[2].time,
  entryPrice: bars[2].open,
  exitTime: bars[3].time,
  exitPrice: bars[3].close,
  quantity: 0.00000001,
  pnl: -123.45,
  open: false,
}

function render(row: ReplayTrade) {
  const ctx = { settings: { barType: 'time', timeframe: 'M1' } } as PanelContext
  const api = { mainSeries: () => ({ bars: () => bars }), options: () => ({ timeZone: 'utc' }) } as ChartApi
  const focus = { workspaceId: 'w', chartId: 'c', runKey: 'r', symbol: 'SIM1USDT-PERP.SIM', trade: row }
  return renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <SingleTradeReplay api={api} ctx={ctx} focus={focus} onClose={() => {}} />
    </I18nProvider>,
  )
}

it('刚开始仅有看盘控制和退出，未出现开平结果或委托入口', () => {
  const html = render(trade)
  expect(html).toContain('退出回放')
  expect(html).toContain('暂停')
  expect(html).toContain('下一根')
  expect(html).toContain('回放进度')
  expect(html).toContain('data-speed="4"')
  expect(html).not.toMatch(/开多|平仓|盈亏|123\.45|买入|卖出|下单/)
})

it('同根第一步能看清小数数量，不提前显示结果，行情缺失仍可退出', () => {
  const sameBar = render({ ...trade, entryTime: bars[0].time, exitTime: bars[0].time + 1 })
  expect(sameBar).toContain('开多')
  expect(sameBar).toContain('0.00000001')
  expect(sameBar).not.toMatch(/平仓|盈亏|123\.45/)
  const missing = render({ ...trade, entryTime: bars[0].time - 1 })
  expect(missing).toContain('退出回放')
  expect(missing).toContain('重试')
  expect(missing).not.toContain('回放进度')
})
