// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineInstance, EngineSnapshot, EngineView } from '@katanaview/market/wire/engine'
import type { EngineBudgetState } from '@katanaview/market/wire/engine-budget'
import { I18nProvider } from '@lingui/react'
import { renderToString } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import type { EngineStore } from '../../connections/service/engine'
import { activateLocale, i18n } from '../../i18n/i18n'
import { InstancesView } from './InstancesView'
import { RejectedOrders } from './RejectedOrders'

beforeAll(() => activateLocale('zh-CN'))

const instance = (id: string, patch: Partial<EngineInstance> = {}): EngineInstance => ({
  id,
  catalogId: 'trend',
  catalogVersion: '1',
  account: 'OKX-001',
  symbols: ['BTC-USDT-SWAP.OKX'],
  params: {},
  state: 'running',
  fillsToday: null,
  pnlToday: null,
  ...patch,
})
const budget = (stop: string, drawdown: string): EngineBudgetState => ({
  budget: { drawdownStop: stop },
  pending: null,
  drawdown,
  riskPaused: null,
  unpriced: [],
})
const render = (
  instances: EngineInstance[],
  budgets: Record<string, EngineBudgetState>,
  strategies: unknown[] = [],
) => {
  const snapshot = {
    engine: { node: 'n', exec: 'sandbox', venue: 'OKX', state: 'running', halted: null, ts: Date.now() },
    account: { accountId: 'OKX-001', balances: [] },
    strategies,
    catalog: [],
    instances,
    instruments: [],
    orders: [],
    fills: [],
    fillsTotal: null,
    fillsTruncated: false,
    positions: [],
    interventions: null,
  } as unknown as EngineSnapshot
  const view: EngineView = { link: 'connected', url: 'ws://x', snapshot, budgets, receivedAt: Date.now() }
  const store = { subscribe: () => () => {}, get: () => ({ view }) } as unknown as EngineStore
  return renderToString(
    <I18nProvider i18n={i18n}>
      <InstancesView
        snapshot={snapshot}
        store={store}
        locked={false}
        budgets={budgets}
        guards={{}}
        rejects={[]}
        now={Date.now()}
        selected={null}
        onSelect={() => {}}
        linkId={null}
      />
    </I18nProvider>,
  ).replaceAll('<!-- -->', '')
}

describe('实例行直接写离停手还差多少', () => {
  it('写还差多少钱、占多少；没设线写没设回撤线；要处理的排在正常的前面', () => {
    const html = render([instance('calm'), instance('hot'), instance('bare', { drawdown: null })], {
      calm: budget('100', '10'),
      hot: budget('100', '90'),
    })
    expect(html).toContain('离停手还差 90 USDT，占回撤线的 90%')
    expect(html).toContain('离停手还差 10 USDT，占回撤线的 10%')
    expect(html).toContain('没设回撤线')
    expect(html.indexOf('data-instance="hot"')).toBeLessThan(html.indexOf('data-instance="calm"'))
    expect(html.indexOf('data-instance="calm"')).toBeLessThan(html.indexOf('data-instance="bare"'))
  })

  it('数据源没回的实例写没回音，并排到前面', () => {
    const html = render([instance('calm'), instance('quiet')], {}, [
      { strategyId: 'quiet', errors: [], dataFeeds: [{ waitingFor: 'BTC 1m K 线', ok: false }] },
    ])
    expect(html).toContain('没回音：在等 BTC 1m K 线')
    expect(html.indexOf('data-instance="quiet"')).toBeLessThan(html.indexOf('data-instance="calm"'))
  })
})

describe('被拒的下单', () => {
  const base = {
    at: 1_700_000_000_000,
    instance: 'hot',
    clientOrderId: 'c',
    check: 'max_position',
    reason: '超了',
  } as const
  const html = (rejects: Parameters<typeof RejectedOrders>[0]['rejects']) =>
    renderToString(
      <I18nProvider i18n={i18n}>
        <RejectedOrders rejects={rejects} linkId={null} />
      </I18nProvider>,
    ).replaceAll('<!-- -->', '')
  it('写品种和价位；市价单、老记录各写各的，不编', () => {
    const out = html([
      { ...base, clientOrderId: 'a', instrumentId: 'BTC-USDT-SWAP.OKX', price: '60500.5' },
      { ...base, clientOrderId: 'b', instrumentId: 'BTC-USDT-SWAP.OKX' },
      { ...base, clientOrderId: 'c' },
    ])
    expect(out).toContain('BTC-USDT-SWAP.OKX · 价位 60500.5')
    expect(out).toContain('BTC-USDT-SWAP.OKX · 市价单，没有价位')
    expect(out).toContain('引擎没记品种和价位')
  })
})
