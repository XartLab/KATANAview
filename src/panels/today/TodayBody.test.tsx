// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { beforeAll, expect, it, vi } from 'vite-plus/test'
import { createStore } from '@tanstack/react-store'
import { renderToStaticMarkup } from 'react-dom/server'
import { utcClock, type Trade, type JournalRow } from '@katanaview/ledger'
import { activateLocale, i18n } from '../../i18n/i18n'
import { engine } from '../../connections/service/engine'
import { PanelHostContext, type PanelHost } from '../kit/host'
import { TodayTasksContext } from '../kit/today-view'
import type { PanelContext } from '../kit/types'
import { TodayContext } from '../ledger-tables/today-readings'
import { todayWindow } from '../ledger-tables/today-model'
import { TodayBody } from './TodayBody'

beforeAll(() => activateLocale('zh-CN'))
import { TodayNews } from '../news/TodayNews'
import { readNewsRow } from '../kit/news/news-data'
function render(focus: string, connected: boolean, trades: Trade[] = []) {
  const now = Date.UTC(2026, 11, 29, 12)
  const widget = {
    id: 'journal',
    kind: 'journal',
    group: 'A',
    config: { settings: { todayView: true, todayFocus: focus } },
  }
  const workspace = { id: 'w', layout: { panes: [{ widgets: [widget] }] } }
  const host = { store: createStore({ workspace: { workspaces: [workspace] } }) } as unknown as PanelHost
  const ctx = { workspaceId: 'w', instance: { id: 'today', group: 'A' } } as PanelContext
  const rows = trades.map(
    (f) =>
      ({
        instrument: f.instrument,
        key: f.id,
        accountId: 'a',
        openId: null,
        direction: 'long',
        qty: '1',
        openPrice: '10',
        closePrice: '30',
        openTime: null,
        ticks: null,
        flags: [],
        note: '',
        playbookId: null,
        notional: '30',
        notionalCurrency: 'USD',
        closeId: f.id,
        closeTime: f.time,
        fees: [],
        pnl: f.price,
        pnlCurrency: 'USD',
        accountSource: 'paper',
        estimated: false,
      }) as JournalRow,
  )
  const data = {
    accounts: [],
    orders: [],
    owners: new Map(),
    intentStrategy: new Map(),
    funding: [],
    trades,
    rows,
    owner: (id: string) => ({ kind: 'strategy' as const, name: id }),
  }
  const news = trades.map((f) =>
    readNewsRow({ key: f.id, title: `消息${f.id}`, symbols: f.instrument, time: f.time, source: '新闻' })!,
  )
  return renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <PanelHostContext value={host}>
        <TodayTasksContext
          value={{
            connected,
            items: [],
            ready: true,
            openPending: vi.fn(),
            handover: { groups: [], hasNews: false, allKnown: true },
          }}
        >
          <TodayContext
            value={{
              data,
              riskOf: vi.fn(),
              lotOf: () => null,
              story: null,
              selectStory: vi.fn(),
              window: todayWindow(now, utcClock),
              now,
              views: new Map(),
              positions: [],
              leaves: [],
              news,
              specs: new Map(),
              feed: { status: 'ready', rows: news },
              issue: null,
            }}
          >
            <TodayBody ctx={ctx} />
            <TodayNews ctx={ctx} />
          </TodayContext>
        </TodayTasksContext>
      </PanelHostContext>
    </I18nProvider>,
  )
}
it('断线时不把策略未知显示成没有异常，没成交仍能去日志', () => {
  const html = render('', false)
  expect(html).toContain('服务断线')
  expect(html).toContain('检查连接')
  expect(html).toContain('今天还没有成交')
  expect(html).toContain('查看日志')
})
it('服务可用但没有配置引擎时给出连接入口', () => {
  const get = vi.spyOn(engine, 'get').mockReturnValue({ view: null, code: 'unavailable', stop: { status: 'idle' } })
  try {
    expect(render('', true)).toContain('引擎未接')
  } finally {
    get.mockRestore()
  }
})
it('同组的同品种策略联动只保留所选成交及净额，清空恢复', () => {
  const fills = ['甲', '乙'].map(
    (id, i) =>
      ({ id, instrument: 'BTCUSDT.BINANCE', price: String(20 + i), time: Date.UTC(2026, 11, 29, 10 + i) }) as Trade,
  )
  const selected = render('strategy|strategy:甲', false, fills)
  expect(selected.match(/<circle/g)).toHaveLength(1)
  expect(selected.replace(/<[^>]+>/g, '')).toContain('+20.00 USD')
  const all = render('', false, fills)
  expect(all.match(/<circle/g)).toHaveLength(2)
  expect(all.replace(/<[^>]+>/g, '')).toContain('+41.00 USD')
})
it('消息和时间轴随策略切换，同组只保留相关品种', () => {
  const fills = ['甲', '乙'].map(
    (id, i) =>
      ({
        id,
        instrument: i ? 'ETHUSDT.BINANCE' : 'BTCUSDT.BINANCE',
        price: '20',
        time: Date.UTC(2026, 11, 29, 9 + i),
      }) as Trade,
  )
  const all = render('', true, fills)
  expect(all).toContain('消息乙')
  expect(all.indexOf('消息乙')).toBeLessThan(all.indexOf('消息甲'))
  const selected = render('strategy|strategy:甲', true, fills)
  expect(selected).toContain('消息甲')
  expect(selected).not.toContain('消息乙')
  expect(selected.match(/<rect /g)).toHaveLength(1)
})
