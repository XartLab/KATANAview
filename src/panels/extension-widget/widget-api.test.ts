// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import type { PanelHost } from '../kit/host'
import type { PanelAction, PanelContext } from '../kit/types'
import { WIDGET_DATASET_NAMESPACES } from '@katana/widget-sdk'
import { createWidgetApi, LINKED_SYMBOL_MIN_GAP_MS, WIDGET_OPENABLE_PANELS } from './widget-api'

const getBars = vi.fn()
vi.mock('../../connections/sources', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../connections/sources')>()),
  sourceFor: (symbol: string) => (symbol === 'NOPE' ? null : { feed: () => ({ getBars }) }),
}))

// 部件能碰什么（决策记录 0053，2026-11-15 独立安全审的 5）：能打开的面板与能查的数据集都是白名单。

type Overrides = {
  group?: string | null
  symbol?: string | null
  dispatch?: (action: PanelAction) => { ok: true } | { ok: false; message: string }
  now?: () => number
}

function setup(overrides: Overrides = {}) {
  const dispatched: PanelAction[] = []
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
    ctx: () =>
      ({
        openDialog: () => {},
        settings: {},
        instance: { group: overrides.group ?? null, symbol: overrides.symbol ?? 'SIM1USDT-PERP.SIM' },
        dispatch: (action: PanelAction) => {
          dispatched.push(action)
          return overrides.dispatch?.(action) ?? { ok: true }
        },
      }) as unknown as PanelContext,
    connections: () => [],
    choices: () => ({}),
    resize: () => {},
    name: () => 'Movers',
    ...(overrides.now ? { now: overrides.now } : {}),
  })
  return { api, shown, asked, dispatched }
}

describe('openPanel 白名单', () => {
  it.each([
    'orderTicket',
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

describe('setLinkedSymbol', () => {
  it('没进联动组：什么都不做，返回原因', () => {
    const { api, dispatched } = setup({ group: null })
    expect(api.setLinkedSymbol('SIM3USDT.SIM')).toEqual({ ok: false, reason: expect.stringContaining('link group') })
    expect(dispatched).toEqual([])
  })

  it('进了联动组：经 panelAction 的 symbol 动作换品种（同组的面板跟着换是它自己的事）', () => {
    const { api, dispatched } = setup({ group: 'A' })
    expect(api.setLinkedSymbol('SIM3USDT.SIM')).toEqual({ ok: true })
    expect(dispatched).toEqual([{ type: 'symbol', symbol: 'SIM3USDT.SIM' }])
  })

  it('品种目录里没有：校验在宿主端，原因原样带回，不算换过', () => {
    let now = 1000
    const { api } = setup({
      group: 'A',
      now: () => now,
      dispatch: (action) =>
        action.type === 'symbol' && action.symbol === 'NOPE.X'
          ? { ok: false, message: '没有连接认得 NOPE.X' }
          : { ok: true },
    })
    expect(api.setLinkedSymbol('NOPE.X')).toEqual({ ok: false, reason: '没有连接认得 NOPE.X' })
    // 失败的不占间隔：紧跟着一个对的照常换。
    now += 1
    expect(api.setLinkedSymbol('SIM3USDT.SIM')).toEqual({ ok: true })
  })

  it('已经是这个品种：不派发', () => {
    const { api, dispatched } = setup({ group: 'A', symbol: 'SIM1USDT-PERP.SIM' })
    expect(api.setLinkedSymbol('SIM1USDT-PERP.SIM')).toEqual({ ok: true })
    expect(dispatched).toEqual([])
  })

  it('连着换得太快：拒，隔够了再换', () => {
    let now = 1000
    const { api, dispatched } = setup({ group: 'A', now: () => now })
    expect(api.setLinkedSymbol('SIM2USDT.SIM')).toEqual({ ok: true })
    now += LINKED_SYMBOL_MIN_GAP_MS - 1
    expect(api.setLinkedSymbol('SIM3USDT.SIM')).toEqual({ ok: false, reason: expect.stringContaining('too fast') })
    now += 1
    expect(api.setLinkedSymbol('SIM3USDT.SIM')).toEqual({ ok: true })
    expect(dispatched).toHaveLength(2)
  })
})

describe('平台函数 bars 与 closes', () => {
  const signal = new AbortController().signal
  const raw = [1, 2, 3].map((n) => ({
    time: n * 60_000,
    open: n,
    high: n + 1,
    low: n - 1,
    close: n + 0.5,
    volume: n * 10,
    // 内部维度：不许漏给部件。
    openInterest: 99,
    priceVolumes: new Map(),
  }))

  it('bars：只交 OHLCV 六个字段，取最近 count 根，升序', async () => {
    getBars.mockResolvedValue(raw)
    const bars = await setup().api.call({ name: 'bars', args: { symbol: 'SIM1', interval: '1m', count: 2 } }, signal)
    expect(bars).toEqual([
      { time: 120_000, open: 2, high: 3, low: 1, close: 2.5, volume: 20 },
      { time: 180_000, open: 3, high: 4, low: 2, close: 3.5, volume: 30 },
    ])
    expect(JSON.stringify(bars)).not.toContain('openInterest')
  })

  it('closes 保持原样', async () => {
    getBars.mockResolvedValue(raw)
    const closes = await setup().api.call(
      { name: 'closes', args: { symbol: 'SIM1', interval: '1m', count: 3 } },
      signal,
    )
    expect(closes).toEqual([1.5, 2.5, 3.5])
  })

  it('没有连接提供这个品种：抛错，不回空数组冒充', async () => {
    await expect(
      setup().api.call({ name: 'bars', args: { symbol: 'NOPE', interval: '1m', count: 3 } }, signal),
    ).rejects.toThrow(/没有连接提供/)
  })
})
