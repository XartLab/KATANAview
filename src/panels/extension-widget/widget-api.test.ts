// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { PanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { createWidgetApi, WIDGET_DATASET_NAMESPACES, WIDGET_OPENABLE_PANELS } from './widget-api'

// 部件能碰什么（决策记录 0053，2026-11-15 独立安全审的 5）：能打开的面板与能查的数据集都是白名单。

function setup() {
  const shown: string[] = []
  const asked: { text: string | null; source: string | undefined }[] = []
  const host = {
    store: { get: () => ({ prefs: { agent: { connected: 'sim', url: 'http://127.0.0.1:47331' } } }) },
    showPanel: (kind: string) => {
      shown.push(kind)
      return { ok: true } as const
    },
    askAgent: (text: string | null, source?: string) => {
      asked.push({ text, source })
      return { ok: true } as const
    },
  } as unknown as PanelHost
  const api = createWidgetApi({
    host,
    ctx: () => ({ openDialog: () => {}, settings: {} }) as unknown as PanelContext,
    connections: () => [],
    choices: () => ({}),
    resize: () => {},
    name: () => 'Movers',
  })
  return { api, shown, asked }
}

describe('openPanel 白名单', () => {
  it.each([
    'orderTicket',
    'limitUpOrders',
    'dom',
    'accounts',
    'positions',
    'orders',
    'trades',
    'journal',
    'riskManager',
    'riskBoard',
    'rebalanceDesk',
    'replayTrading',
    'copyTrading',
    'hyperliquid',
    'aliceSession',
    'decisionQueue',
    'inbox',
    'runCenter',
    'extensionWidget',
    'editor',
    'objects',
    'alerts',
    'whiteboard',
  ])('不给：%s', (kind) => {
    const { api, shown } = setup()
    expect(() => api.openPanel(kind)).toThrow(/不能打开面板/)
    expect(shown).toEqual([])
  })

  it('放行的都是真有的面板，也真能打开', () => {
    const { api, shown } = setup()
    for (const kind of WIDGET_OPENABLE_PANELS) api.openPanel(kind)
    expect(shown).toEqual([...WIDGET_OPENABLE_PANELS])
  })

  it('不存在的面板种类也拒', () => {
    expect(() => setup().api.openPanel('nope')).toThrow()
  })
})

describe('query 只放行情与分析类的数据集', () => {
  it.each([
    'account.balances',
    'ledger.entries',
    'position.open',
    'order.history',
    'reconcile.diff',
    'secret.Accounts',
  ])('不给：%s', async (dataset) => {
    await expect(setup().api.query(dataset, {}, new AbortController().signal)).rejects.toThrow(/不能查数据集/)
  })
  it('放行的命名空间里没有账户类', () => {
    for (const bad of ['account', 'ledger', 'position', 'order', 'reconcile', 'trade', 'secret'])
      expect(WIDGET_DATASET_NAMESPACES.has(bad)).toBe(false)
  })
})

describe('askAgent', () => {
  it('把部件的名字当来源交给宿主', () => {
    const { api, asked } = setup()
    api.askAgent('看看这个')
    expect(asked).toEqual([{ text: '看看这个', source: 'Movers' }])
  })
})
