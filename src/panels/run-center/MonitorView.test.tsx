// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToString } from 'react-dom/server'
import { beforeAll, expect, it, vi } from 'vite-plus/test'
import type { MonitorView as View, Instance } from '../../connections/service/monitor'
import { activateLocale, i18n } from '../../i18n/i18n'
import { PanelHostContext, type PanelHost } from '../kit/host'
import { MonitorView } from './MonitorView'
import { useMonitor } from './use-monitor'

vi.mock('./use-monitor', () => ({ useMonitor: vi.fn() }))
vi.mock('../ledger-tables/use-ledger', () => ({ useLedgerRead: () => [], useLedgerState: () => 'ready' }))
beforeAll(() => activateLocale('zh-CN'))

const empty: View = {
  at: 1000,
  engine: null,
  components: [],
  instances: [],
  events: [],
  alerts: { rules: [], destinations: [], silences: [], deliveries: [] },
}
const instance: Instance = {
  id: 'trend-btc',
  catalogId: 'trend',
  account: 'sim',
  symbols: ['SIM1USDT-PERP.SIM'],
  state: 'running',
  sync: { state: 'unsynced', detail: '仓位不一致' },
  position: '-0.00000001',
  health: null,
  budget: {
    maxPosition: null,
    maxOrderNotional: null,
    drawdownStop: null,
    drawdown: null,
    drawdownUsed: null,
    riskPaused: false,
  },
}
const render = (view: View | null) => {
  vi.mocked(useMonitor).mockReturnValue({ view, failed: view === null, refresh: vi.fn() })
  return renderToString(
    <I18nProvider i18n={i18n}>
      <PanelHostContext.Provider value={{} as PanelHost}>
        <MonitorView />
      </PanelHostContext.Provider>
    </I18nProvider>,
  )
}
it('无连接、无策略、有策略时都只有一个长按全局急停入口', () => {
  for (const view of [null, empty, { ...empty, instances: [instance] }]) {
    expect(render(view).match(/>急停</g)).toHaveLength(1)
  }
})
it('监控展示实例和事件原值，不把引擎特有状态归为运行，保留同步详情', () => {
  const html = render({
    ...empty,
    instances: [instance, { ...instance, id: 'trend-eth', state: 'entries_stopped' }],
    events: [
      {
        id: 'e1',
        at: 500,
        tier: 'action',
        needsAction: true,
        code: 'instance.unsynced',
        subject: 'trend-btc',
        detail: '应为 0',
        resolvedAt: null,
      },
    ],
  })
  expect(html).toContain('data-strategy-id="trend-btc"')
  expect(html).not.toContain('data-strategy-id="trend-eth"')
  expect(html).toContain('entries_stopped')
  expect(html).toContain('仓位不一致')
  expect(html).toContain('-0.00000001')
  expect(html).toContain('data-severity="error"')
  expect(html).toContain('应为 0')
  expect(html).not.toContain('role="meter"')
})
