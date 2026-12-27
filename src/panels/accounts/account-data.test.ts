// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import { describe, expect, it, vi } from 'vite-plus/test'
import { createLedger, createMemoryPort, type BookInput, type LedgerAction } from '@katanaview/ledger'
import { BTC_PERP, ETH_PERP, T0, trade, why } from '@katanaview/ledger/testing'
import { readFills } from '../ledger-tables/book-sellable'
import { readAccounts, readLiveOrders, readPositions, readSpecs, readSummaries } from '../ledger-tables/ledger-view'
import { accountDetails, accountFills, mergeFills, mergedFillCount, selectedAccount } from './account-data'
import { marginAccountId } from '../ledger-tables/position-risk'
import { cancelCurrentOrder } from './cancel-order'
import { checkPosition, manageable } from './position-action'
import type { PanelContext } from '../kit/types'
import type { PanelHost } from '../kit/host'

async function book() {
  let sequence = 0
  const ledger = createLedger({
    open: () => Promise.resolve(createMemoryPort()),
    now: () => T0 + 3600_000,
    newId: () => String(++sequence),
  })
  await ledger.ready
  const adapter = ledger.claimAdapter('accounts-test')
  function apply(action: LedgerAction) {
    const result = adapter(action)
    if (!result.ok) throw new Error(why(result))
    return result
  }
  for (const spec of [BTC_PERP, ETH_PERP]) {
    apply({ type: 'instrument.upsert', spec })
    const { id } = apply({ type: 'account.create', name: spec.base, currency: 'USDT', source: 'sim' })
    if (!id) throw new Error('未生成账户 ID')
    apply({
      type: 'cashflow.add',
      account: id,
      cashflows: [{ kind: 'deposit', amount: '8000', time: T0, currency: 'USDT' }],
    })
    apply({ type: 'trade.add', account: id, trades: [trade(1, 'buy', '1', '120', { instrument: spec.ref })] })
    apply({
      type: 'order.add',
      account: id,
      orders: [
        {
          instrument: spec.ref,
          side: 'buy',
          type: 'limit',
          qty: '1',
          price: '110',
          state: 'working',
          createdAt: T0,
        },
      ],
    })
  }
  const accounts = readAccounts(ledger)
  const input: BookInput = {
    accounts,
    positions: readPositions(ledger),
    specs: readSpecs(ledger),
    liveOrders: readLiveOrders(ledger),
    prices: new Map([[BTC_PERP.ref, '125']]),
    classOf: () => null,
  }
  return { ledger, apply, input, accounts, summaries: readSummaries(ledger), fills: readFills(ledger) }
}

describe('账户当前委托的单笔撤单', () => {
  async function setup() {
    const { ledger, accounts, input } = await book()
    const cancel = vi.fn(async (_id: string) => ({ ok: true, message: '' }))
    const state = { connected: true, locked: true }
    const tradable = vi.fn(() => true)
    const execution = { store: { state }, tradable, cancel } as unknown as PanelHost['execution']
    const order = input.liveOrders[0]
    const other = accounts.find((account) => account.id !== order.accountId)!
    const busy = vi.fn()
    const send = (account = order.accountId, id = order.id) =>
      cancelCurrentOrder({ execution, ledger }, account, id, busy)
    return { send, state, tradable, cancel, busy, order, other }
  }

  it('只对本账户挂单发一次，交易锁由网关判断，失败可重试', async () => {
    const { send, cancel, busy, order } = await setup()
    cancel.mockResolvedValueOnce({ ok: false, message: '保护单不能撤' })
    const first = send()
    const repeat = send()
    expect(cancel).toHaveBeenCalledExactlyOnceWith(order.id)
    expect(busy.mock.calls).toEqual([[true]])
    expect(await first).toBe('保护单不能撤')
    await repeat
    expect(busy.mock.calls).toEqual([[true], [false]])
    expect(await send()).toBeNull()
    expect(cancel).toHaveBeenCalledTimes(2)
  })

  it('拒绝其他账户、失效委托、已断线和不可交易账户', async () => {
    const { send, cancel, other, order, tradable, state } = await setup()
    expect(await send(other.id)).toBeTruthy()
    expect(await send(order.accountId, 'gone')).toBeTruthy()
    state.connected = false
    expect(await send()).toBeTruthy()
    state.connected = true
    tradable.mockReturnValue(false)
    expect(await send()).toBeTruthy()
    expect(cancel).not.toHaveBeenCalled()
  })

  it('请求异常提示核对状态，解除进行中标记', async () => {
    const { send, cancel, busy } = await setup()
    cancel.mockRejectedValueOnce(new Error('连接中断'))
    expect(await send()).toContain('核对委托状态')
    expect(busy.mock.calls).toEqual([[true], [false]])
    expect(await send()).toBeNull()
  })
})

describe('账户面板的单账户投影', () => {
  it('同名按 ID 切换；实盘需明确选择，原账户缺失不回退到其他账户', async () => {
    const { accounts } = await book()
    const name = '沪深股票量化中性策略 · 华东高净值客户资产管理计划'
    const sim = { ...accounts[0], name }
    const live = {
      ...accounts[1],
      name,
      source: 'live' as const,
      venue: {
        link: 'connected' as const,
        linkAt: T0,
        baselined: true,
        mismatch: [],
        hedge: false,
      },
    }
    const paper = { ...sim, id: 'other-paper' }
    expect(selectedAccount([live, sim], '')).toBe(sim)
    expect(selectedAccount([live, sim], '', live)).toBe(sim)
    expect(selectedAccount([sim, paper], '', paper)).toBe(paper)
    expect(selectedAccount([sim, paper], sim.id, paper)).toBe(sim)
    expect(selectedAccount([live], '')).toBeUndefined()
    expect(selectedAccount([live], live.id)).toBe(live)
    expect(selectedAccount([sim, live], 'missing')).toBeUndefined()
    expect(selectedAccount([sim, live], sim.id)).toBe(sim)
    expect(selectedAccount([], live.id)).toBeUndefined()
  })

  it('仓位确认只认当前面板的精确账户、品种和原持仓，同品种挂单改价后须重开', async () => {
    const { ledger, input, accounts, summaries, apply } = await book()
    const [account, other] = accounts
    const row = accountDetails(input, account, summaries.get(account.id)).positions[0]
    const leg = row.closeLeg!
    expect(leg).toEqual({ accountId: account.id, instrument: row.instrument, leg: 'net', qty: '1' })
    const settings = { account: account.id, privacy: false }
    const widget = { id: 'acct', config: { settings } }
    const workspace = { workspaces: [{ id: 'ws', layout: { panes: [{ widgets: [widget] }] } }] }
    const prefs = { tradeAccount: other.id }
    const state = { connected: true }
    const host = {
      ledger,
      store: { get: () => ({ workspace, prefs }) },
      execution: { store: { state }, tradable: () => true },
    } as unknown as PanelHost
    const ctx = { workspaceId: 'ws', instance: widget } as unknown as PanelContext
    const first = checkPosition(host, ctx, leg).version!
    expect(first).toBeTruthy()
    const current = () => checkPosition(host, ctx, leg, first)
    expect(checkPosition(host, ctx, { ...leg, qty: '-1' })).toEqual({
      version: null,
      error: expect.stringContaining('方向'),
    })
    expect(checkPosition(host, ctx, { ...leg, qty: '2' })).toEqual({
      version: null,
      error: expect.stringContaining('从 2 变为 1'),
    })
    expect(checkPosition(host, ctx, { ...leg, instrument: 'OTHER' })).toEqual({
      version: null,
      error: expect.stringContaining('不存在'),
    })
    settings.account = other.id
    expect(current()).toEqual({ version: null, error: expect.stringContaining('所选账户') })
    settings.account = ''
    expect(current().version).toBeNull()
    prefs.tradeAccount = account.id
    expect(current()).toEqual({ version: first, error: null })
    settings.privacy = true
    expect(current().version).toBeNull()
    settings.privacy = false
    state.connected = false
    expect(current()).toEqual({ version: null, error: expect.stringContaining('已断开') })
    state.connected = true
    const amend = (id: string) => apply({ type: 'order.update', updates: [{ id, patch: { price: '115' } }] })
    amend(input.liveOrders.find((o) => o.accountId === other.id)!.id)
    expect(current()).toEqual({ version: first, error: null })
    amend(input.liveOrders.find((o) => o.accountId === account.id)!.id)
    expect(current()).toEqual({ version: null, error: expect.stringContaining('挂单已变化') })
    const changed = checkPosition(host, ctx, leg).version!
    expect(changed).toBeTruthy()
    expect(changed).not.toEqual(first)
    apply({
      type: 'trade.add',
      account: account.id,
      trades: [
        trade(2, 'sell', '1', '125', { instrument: leg.instrument }),
        trade(3, 'buy', '1', '120', { instrument: leg.instrument }),
      ],
    })
    expect(checkPosition(host, ctx, leg, changed)).toEqual({
      version: null,
      error: expect.stringContaining('持仓批次'),
    })
    expect(checkPosition(host, ctx, leg).version).toBeTruthy()
    expect(manageable({ ...account, source: 'live' })).toBe(false)
    expect(manageable({ ...account, external: { provider: 'bit', ref: 'bit:test' } })).toBe(false)
    expect(manageable({ ...account, positionMode: 'hedge' })).toBe(false)
  })

  it('仓位、挂单、成交取同一账户，缺行情仍保留仓位和订单，浮盈缺值', async () => {
    const { input, accounts, summaries, fills } = await book()
    for (const account of accounts) {
      const details = accountDetails(input, account, summaries.get(account.id))
      const symbol = account.name + 'USDT.P'
      expect(details.positions.map((p) => p.symbol)).toEqual([symbol])
      expect(details.orders.map((o) => o.symbol)).toEqual([symbol])
      expect(accountFills(fills, account.id).map((t) => t.symbol)).toEqual([symbol])
      // 展示码去掉了场所，联动图表必须使用带场所的原始品种。
      const ref = account.name === 'BTC' ? BTC_PERP.ref : ETH_PERP.ref
      expect(details.positions[0].instrument).toBe(ref)
      expect(details.orders[0].instrument).toBe(ref)
      expect(accountFills(fills, account.id)[0].instrument).toBe(ref)
      if (account.name === 'BTC') {
        expect(details.estimated).toBe(false)
        expect(details.equity.equity).toBeNaN()
        expect(details.equity.unrealizedPnl).toBe(5)
        expect(details.positions[0].margin).toBeNull()
      } else {
        expect(details.equity.unrealizedPnl).toBeNaN()
        expect(details.positions[0].markPrice).toBeNaN()
        expect(details.positions[0].unrealizedPnl).toBeNaN()
      }
    }
  })

  it.each(['sim', 'replay'] as const)('%s 只读匹配的保证金快照，不从汇总反推仓位保证金', async (source) => {
    const { input, accounts, summaries } = await book()
    const local = accounts.find((a) => a.name === 'BTC')!
    const btc =
      source === 'sim'
        ? local
        : {
            ...local,
            source,
            external: { provider: 'replay', ref: 'session-1' },
            replay: {
              instrument: BTC_PERP.ref,
              start: T0,
              cash: '8000',
              commissionRate: '0',
              commissionPerUnit: '0',
              slippageTicks: 0,
              limitTouchFills: true,
              lastTime: T0,
              endedAt: null,
            },
          }
    const summary = summaries.get(btc.id)
    const snapshot = {
      accountId: btc.id,
      currency: btc.currency,
      balance: '8000',
      equity: '8005',
      marginFunds: '8000',
      crossMargin: '12',
      isolatedMargin: '0',
      reserved: '11',
      available: '7982',
      collateral: '8005',
      usage: '0.0029',
      buffer: '0.9998',
      reached: false,
      maintenance: '1',
      unrealized: '5',
      missingPrice: [],
      fundsKnown: true,
      spotAvailable: '7982',
      positions: [],
      holdings: [],
      priceStoppedAt: null,
      clockOff: false,
    }
    expect(marginAccountId(btc, summary)).toBe(btc.id)
    expect(marginAccountId({ ...btc, source: 'live' }, summary)).toBeNull()
    expect(marginAccountId({ ...btc, external: { provider: 'bit', ref: 'bit:test' } }, summary)).toBeNull()
    if (btc.source === 'replay') {
      expect(marginAccountId({ ...btc, source: 'paper' }, summary)).toBeNull()
      expect(marginAccountId({ ...btc, source: 'sim' }, summary)).toBeNull()
      expect(marginAccountId({ ...btc, replay: { ...btc.replay!, cash: null } }, summary)).toBeNull()
      expect(marginAccountId({ ...btc, currency: 'CNY' }, summary)).toBeNull()
    }
    const view = accountDetails(input, btc, summary, snapshot)
    expect(view.equity).toMatchObject({ equity: 8005, available: 7982, usedMargin: 23 })
    expect(view.positions[0].margin).toBeNull()
    expect(accountDetails(input, btc, summary, { ...snapshot, accountId: 'other' }).estimated).toBe(false)
    expect(accountDetails(input, btc, summary, { ...snapshot, currency: 'CNY' }).estimated).toBe(false)
    // 权益按市值算进现货，能当保证金的是另一个数：两个分开给
    expect(view.marginFunds).toBeNull()
    expect(accountDetails(input, btc, summary, { ...snapshot, equity: '8105', marginFunds: '5000' })).toMatchObject({
      equity: { equity: 8105 },
      marginFunds: '5000',
    })
    const detail = accountDetails(input, btc, summary, {
      ...snapshot,
      positions: [
        {
          ref: BTC_PERP.ref,
          qty: '1',
          mark: '125',
          markSource: 'last',
          priceStoppedAt: null,
          distancePercent: null,
          distanceGap: null,
          level: 'none',
          mode: 'cross',
          leverage: 10,
          notional: '125',
          initialMargin: '12',
          maintenanceMargin: '0.5',
          liquidationPrice: null,
          liquidationReason: 'never',
          marginRatio: '16010',
          crossPeers: 0,
        },
      ],
    })
    expect(detail.positions[0]).toMatchObject({
      margin: 12,
      leverage: 10,
      liquidationPrice: null,
      risk: { why: 'never', ratio: '16010', mode: 'cross' },
    })
  })

  it('场所模拟与实盘只认同币种快照；冻结额不是保证金，不能把入金当可用', async () => {
    const { input, accounts, summaries } = await book()
    const btc = accounts.find((a) => a.name === 'BTC')!
    const summary = summaries.get(btc.id)
    const venue = {
      link: 'disconnected' as const,
      linkAt: T0,
      baselined: true,
      mismatch: [],
      hedge: false,
      balances: {
        at: T0,
        equityUsd: '7000',
        items: [
          { ccy: 'USD', equity: '1900', available: '1800', frozen: '100', equityUsd: '1900' },
          { ccy: 'USDT', equity: '5100', available: '4500', frozen: '600', equityUsd: '5100' },
        ],
      },
    }
    for (const source of ['live', 'sim'] as const) {
      expect(marginAccountId({ ...btc, source, venue }, summary)).toBeNull()
      const details = accountDetails(input, { ...btc, source, venue }, summary)
      expect(details.estimated).toBe(false)
      expect(details.equity.equity).toBe(5100)
      expect(details.equity.available).toBe(4500)
      expect(details.equity.usedMargin).toBeNaN()
      expect(details.positions[0]).toMatchObject({ margin: null, leverage: null, liquidationPrice: null })
      const missing = accountDetails(input, { ...btc, source, venue, currency: 'CNY' }, summary)
      expect(missing.equity.equity).toBeNaN()
      expect(missing.equity.available).toBeNaN()
      expect(missing.equity.unrealizedPnl).toBeNaN()
    }
    const liveWithoutVenue = accountDetails(input, { ...btc, source: 'live' }, summary)
    expect(liveWithoutVenue.equity.equity).toBeNaN()
    expect(liveWithoutVenue.estimated).toBe(false)
    const noSnapshot = accountDetails({ ...input, positions: [] }, { ...btc, source: 'live' }, summary)
    expect(noSnapshot.equity.unrealizedPnl).toBeNaN()
  })
})

describe('mergeFills：账户成交页按委托合并', () => {
  const fill = (id: string, orderId: string | null, qty: string, price: string, time: number) =>
    ({
      id,
      instrument: 'X',
      time,
      symbol: 'X',
      side: 'buy',
      price,
      quantity: qty,
      fees: '',
      feeItems: undefined,
      pricing: null,
      trade: { id, orderId, fees: [{ kind: 'commission', amount: '0.5', currency: 'USDT' }], pricing: null },
    }) as unknown as Parameters<typeof mergeFills>[0][number]

  it('一张 0.5 的市价单拆成 60 条碎成交：成交页签的数字是 1，不是 60；展开才有逐笔', () => {
    const pieces = Array.from({ length: 60 }, (_, i) => fill(`f${i}`, 'o1', '0.0125', '100', 1000 + i))
    const merged = mergeFills([...pieces, fill('solo', null, '1', '90', 5000)])
    expect(merged).toHaveLength(2)
    expect(mergedFillCount([...pieces, fill('solo', null, '1', '90', 5000)])).toBe(2)
    const head = merged.find((group) => group.head.count === 60)!
    expect(head.head.quantity).toBe('0.75')
    expect(head.head.price).toBe('100')
    expect(head.head.fees).toContain('30')
    expect(head.children).toHaveLength(60)
  })
})
