// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineInstance, EngineSnapshot, EngineView } from '@katanaview/market/wire/engine'
import { I18nProvider } from '@lingui/react'
import { renderToString } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import type { EngineStore } from '../../connections/service/engine'
import { activateLocale, i18n } from '../../i18n/i18n'
import { instanceAlerts } from './instance-alerts'
import { InstanceDetail } from './InstanceDetail'
import { InstancesView } from './InstancesView'
import { attentionItems } from './attention-model'
import { RejectedOrders } from './RejectedOrders'
import { instanceRows } from './run-center-model'
import { watchRows } from './watch-model'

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
const line = (stop: string, used: string, tripped = false) => ({
  stop,
  currency: 'USDT',
  peakPnl: '0',
  pnl: `-${used}`,
  tripped,
  reason: null,
})
const snapshotOf = (instances: EngineInstance[], strategies: unknown[] = []) =>
  ({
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
  }) as unknown as EngineSnapshot
const render = (instances: EngineInstance[], strategies: unknown[] = []) => {
  const snapshot = snapshotOf(instances, strategies)
  const view: EngineView = { link: 'connected', url: 'ws://x', snapshot, records: {}, receivedAt: Date.now() }
  const store = { subscribe: () => () => {}, get: () => ({ view }) } as unknown as EngineStore
  return renderToString(
    <I18nProvider i18n={i18n}>
      <InstancesView
        snapshot={snapshot}
        store={store}
        locked={false}
        records={{}}
        rejects={[]}
        now={Date.now()}
        selected={null}
        onSelect={() => {}}
        linkId={null}
      />
    </I18nProvider>,
  ).replaceAll('<!-- -->', '')
}

describe('选中一行后的细节', () => {
  const detail = (patch: Partial<EngineInstance>, positions: EngineSnapshot['positions'] = []) => {
    const snapshot = { ...snapshotOf([instance('x', patch)]), positions }
    const item = watchRows(instanceRows(snapshot), snapshot, {}, Date.now())[0]!
    return renderToString(
      <I18nProvider i18n={i18n}>
        <InstanceDetail
          item={item}
          snapshot={snapshot}
          alerts={instanceAlerts(item, snapshot, undefined, Date.now())}
          current
          now={Date.now()}
          store={{ subscribe: () => () => {}, get: () => ({}) } as unknown as EngineStore}
        />
      </I18nProvider>,
    ).replaceAll(/<[^>]+>/g, '')
  }
  it('引擎的回撤线：已用多少、到线会怎样', () => {
    const text = detail({ drawdown: line('200', '5') })
    expect(text).toContain('已用 5 / 200 USDT（2.5%）')
    expect(text).toContain('到线后引擎只许减仓、撤掉未成交的加仓单，解锁后才能再加仓')
  })
  it('没设线和旧引擎分开写，都不说到线会怎样', () => {
    const none = detail({ drawdown: null })
    expect(none).toContain('没有回撤线')
    expect(none).not.toContain('到线后')
    const old = detail({})
    expect(old).toContain('引擎版本旧，不支持回撤线')
    expect(old).not.toContain('到线后')
  })
  it('没挂保护止损的原因在细节里只写一遍', () => {
    const reason = '持仓里没有本策略委托号成交的数量'
    const held = { instrumentId: 'BTC-USDT-SWAP.OKX', strategyId: 'x', quantity: '2' }
    const positions = [held] as unknown as EngineSnapshot['positions']
    expect(detail({}, positions)).toContain('场上没有止损单')
    const text = detail({ noStop: [{ instrumentId: 'BTC-USDT-SWAP.OKX', reason, byDesign: false }] }, positions)
    expect(text.split(reason)).toHaveLength(2)
    expect(text).not.toContain('场上没有止损单')
  })
  it('状态不明的写整句，不藏', () => {
    expect(detail({ state: 'unknown', stateRaw: 'hibernating' })).toContain(
      '引擎报的状态「hibernating」这个版本不认识，按不能开仓处理',
    )
  })
})

describe('实例行直接写离停手还差多少', () => {
  it('写还差多少钱、已用多少；没设线写没有回撤线；要处理的排在正常的前面', () => {
    const html = render([
      instance('calm', { drawdown: line('100', '10') }),
      instance('hot', { drawdown: line('100', '90') }),
      instance('bare', { drawdown: null }),
    ])
    const row = (id: string) => html.slice(html.indexOf(`data-instance="${id}"`)).replaceAll(/<[^>]+>/g, '')
    expect(row('hot')).toContain('离停手还差 10 USDT已用 90%')
    expect(row('calm')).toContain('离停手还差 90 USDT已用 10%')
    expect(html).toContain('没有回撤线')
    expect(html.indexOf('data-instance="hot"')).toBeLessThan(html.indexOf('data-instance="calm"'))
    expect(html.indexOf('data-instance="calm"')).toBeLessThan(html.indexOf('data-instance="bare"'))
  })

  it('数据源没回的实例只在「要处理」里说，行上不重复，仍排到前面', () => {
    const instances = [instance('calm'), instance('quiet')]
    const strategies = [{ strategyId: 'quiet', errors: [], dataFeeds: [{ waitingFor: 'BTC 1m K 线', ok: false }] }]
    const html = render(instances, strategies)
    expect(html).not.toContain('没回音：在等')
    const top = attentionItems(snapshotOf(instances, strategies), {}, [])
    expect(top.map((item) => item.text).join()).toContain('quiet 行情断了')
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
