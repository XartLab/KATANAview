// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineSnapshot } from '@katanaview/market/wire'
import { I18nProvider } from '@lingui/react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import type { EngineState, EngineStore } from '../../connections/engine'
import { activateLocale, i18n } from '../../i18n/i18n'
import { CATALOG_ITEMS } from '../catalog'
import type { PanelContext } from '../kit/types'
import { isBuilt, specFor } from '../registry'
import { RunCenterBody } from './RunCenterBody'
import { planRows, recentFills, subtract, workingOrders } from './run-center-model'
import { runCenterSpec } from './spec'

// 运行中心（#409）的结构：没有引擎时的空态、计划卡上的止损与「已上移」、挂单只列没完结的、停止没确认时写明。
// 真引擎经服务推到浏览器里的那一遍在 PR 的端到端证据里（k-atana 回放引擎）。

const NOW = Date.now()

const SNAPSHOT: EngineSnapshot = {
  engine: { node: 'katana-engine', exec: 'replay', venue: 'OKX', state: 'running', ts: NOW },
  account: { accountId: 'OKX-001', balances: [{ currency: 'USDT', total: '10034.1', free: '10034.1', locked: '0' }] },
  strategies: [
    {
      strategyId: 'Plan-demo',
      planId: 'demo',
      instrumentId: 'BTC-USDT-SWAP.OKX',
      side: 'long',
      state: 'RUNNING',
      done: false,
      entryPrice: '68000.0',
      stopPrice: '70721.2',
      extreme: '71321.2',
      errors: [],
    },
  ],
  orders: [
    order({ clientOrderId: 'O-1', role: 'entry', orderType: 'MARKET', orderStatus: 'FILLED', tsLast: NOW - 5000 }),
    order({
      clientOrderId: 'O-2',
      role: 'stop',
      orderType: 'STOP_MARKET',
      triggerPrice: '70721.2',
      tsLast: NOW - 1000,
    }),
  ],
  fills: [
    {
      tradeId: 'T-1',
      clientOrderId: 'O-1',
      venueOrderId: null,
      strategyId: 'Plan-demo',
      instrumentId: 'BTC-USDT-SWAP.OKX',
      orderSide: 'BUY',
      lastQty: '0.010',
      lastPx: '68000.0',
      commission: '0.34',
      commissionCurrency: 'USDT',
      tsEvent: NOW - 5000,
    },
  ],
  positions: [
    {
      instrumentId: 'BTC-USDT-SWAP.OKX',
      strategyId: 'Plan-demo',
      positionSide: 'LONG',
      quantity: '0.010',
      avgPxOpen: '68000.0',
      realizedPnl: '-0.34',
      unrealizedPnl: '33.21',
      tsOpened: NOW - 5000,
    },
  ],
}

function order(patch: Partial<EngineSnapshot['orders'][number]>): EngineSnapshot['orders'][number] {
  return {
    clientOrderId: 'O',
    venueOrderId: null,
    strategyId: 'Plan-demo',
    instrumentId: 'BTC-USDT-SWAP.OKX',
    orderSide: 'BUY',
    orderType: 'MARKET',
    orderStatus: 'ACCEPTED',
    quantity: '0.010',
    filledQty: '0',
    price: null,
    triggerPrice: null,
    avgPx: null,
    reduceOnly: false,
    planId: 'demo',
    role: null,
    tsLast: null,
    ...patch,
  }
}

const fixed = (state: EngineState): EngineStore => ({
  get: () => state,
  subscribe: () => () => {},
  stop: async () => ({ ok: true }),
})

const render = (state: EngineState) =>
  renderToString(
    <I18nProvider i18n={i18n}>
      <RunCenterBody ctx={{} as PanelContext} store={fixed(state)} />
    </I18nProvider>,
  )

const connected = (snapshot: EngineSnapshot = SNAPSHOT): EngineState => ({
  view: { link: 'connected', url: 'ws://127.0.0.1:47710', snapshot, receivedAt: NOW },
  stop: { status: 'idle' },
})

describe('运行中心', () => {
  it('目录「量化」组里我们自己的入口，已实装，注册表里是这一份规格', () => {
    const items = CATALOG_ITEMS.filter((item) => item.kind === 'runCenter')
    expect(items).toHaveLength(1)
    expect(items[0]!.source).toBe('KATANA')
    expect(isBuilt('runCenter')).toBe(true)
    expect(specFor('runCenter')).toBe(runCenterSpec)
  })

  it('没有引擎：空态写怎么起引擎，不画假数据，停止按钮不可用', () => {
    const html = render({ view: null, message: '本机服务已断开', stop: { status: 'idle' } })
    expect(html).toContain('没有引擎的数据')
    expect(html).toContain('katana.py engine')
    expect(html).not.toContain('kc-run-plan')
    expect(html).toMatch(/<button[^>]*disabled[^>]*>停止引擎/)
  })

  it('连着引擎：计划卡写止损和已上移的距离，标明执行端，挂单只列没完结的', () => {
    const html = render(connected())
    expect(html).toContain('回放（本地价格，模拟撮合）')
    expect(html).toContain('70721.2')
    expect(html).toContain('2721.2')
    expect(html).toContain('止损')
    expect(html).not.toMatch(/<button[^>]*disabled[^>]*>停止引擎/)
    const rows = planRows(SNAPSHOT)
    expect(rows[0]).toMatchObject({ locked: '2721.2', working: 1 })
    expect(rows[0]!.stopOrder?.clientOrderId).toBe('O-2')
    expect(workingOrders(SNAPSHOT).map((item) => item.clientOrderId)).toEqual(['O-2'])
    expect(recentFills(SNAPSHOT)).toHaveLength(1)
  })

  it('价差精确相减，不经浮点', () => {
    expect(subtract('1.0000000000000001', '1.0000000000000000')).toBe('0.0000000000000001')
    expect(subtract('68000', '70721.2')).toBe('-2721.2')
    expect(subtract('5', '3')).toBe('2')
    expect(subtract('-0.5', '0.25')).toBe('-0.75')
  })

  it('空头的已上移按入场减止损算', () => {
    const short = {
      ...SNAPSHOT,
      strategies: [{ ...SNAPSHOT.strategies[0]!, side: 'short' as const, entryPrice: '70000', stopPrice: '69500.5' }],
    }
    expect(planRows(short)[0]!.locked).toBe('499.5')
  })

  it('实盘：执行端标签写「OKX 实盘（真钱）」并标红', () => {
    const live = { ...SNAPSHOT, engine: { ...SNAPSHOT.engine, exec: 'okx-live' } }
    const html = render(connected(live))
    expect(html).toContain('OKX 实盘（真钱）')
    expect(html).toContain('kc-run-exec is-live')
  })

  it('停止没确认：写「引擎未确认停止」和原因', () => {
    const html = render({ ...connected(), stop: { status: 'failed', at: NOW, message: '引擎桥没有连上' } })
    expect(html).toContain('引擎未确认停止')
    expect(html).toContain('引擎桥没有连上')
  })

  it('等信号的策略：写「等信号」和「平」，不认领没打计划标签的单', () => {
    const idle = {
      ...SNAPSHOT.strategies[0]!,
      strategyId: 'Trend-btc',
      planId: null,
      side: 'flat' as const,
      entryPrice: null,
      stopPrice: null,
      extreme: null,
    }
    const snapshot = { ...SNAPSHOT, strategies: [idle], orders: [order({ planId: null, role: null })] }
    const html = render(connected(snapshot))
    expect(html).toContain('等信号')
    expect(html).toContain('平')
    expect(planRows(snapshot)[0]).toMatchObject({ working: 0, stopOrder: null, locked: null })
  })

  it('策略报错：计划卡标红并列出错误', () => {
    const broken = { ...SNAPSHOT, strategies: [{ ...SNAPSHOT.strategies[0]!, errors: ['modify_order 被拒'] }] }
    const html = render(connected(broken))
    expect(html).toContain('is-error')
    expect(html).toContain('modify_order 被拒')
  })

  it('切到英文：标题、执行端、停止按钮都是英文', async () => {
    await activateLocale('en')
    try {
      const html = render(connected())
      expect(html).toContain('Replay (local prices, simulated fills)')
      expect(html).toContain('Stop engine')
      expect(html).toContain('Stop trailed by')
      expect(html).not.toContain('停止引擎')
    } finally {
      await activateLocale('zh-CN')
    }
  })
})
