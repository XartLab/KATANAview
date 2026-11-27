// SPDX-License-Identifier: AGPL-3.0-only
import type { Account, Order, Trade } from '@katanaview/ledger'
import type { LedgerWatchItem, TradingWatchItem } from '@katanaview/market/wire/trading'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { MAIN_PRINCIPAL } from '../access.ts'
import { startFakeQmtBridge, type FakeQmtBridge } from '../dev/fake-qmt-bridge.ts'
import { createMemoryVault } from '../dev/memory-vault.ts'
import { until } from '../dev/okx-rig.ts'
import { createLiveSources, type LiveSources } from '../exchanges/okx/live.ts'
import { createQmtManager, type QmtManager } from '../exchanges/qmt/manager.ts'
import { qmtVenueFactories } from '../exchanges/qmt/venue.ts'
import { createTrading, type Trading } from './ops.ts'

// A 股 QMT 通道经网关（#1697）：假桥 → 桥客户端 → QMT 管理器 → QMT 场所（只被网关建）→ 网关（A 股规则）→ 台账。
// A 股不收手动单（#2396），所以这里的单都按「自动策略」的路走：经引擎的下单意图口（engineOrders）进网关，规则、场所、对账一样；
// 手动下单被拒的断言在最后一个用例。拒单的原因回给引擎的是中文原文，所以这里按原文里的关键词断言。
// 假桥只证明我们按这套协议发、按这套协议读；真 QMT 要用户在 Windows 上验收（docs/user/qmt-bridge.md）。
// 「现在」定在 2026-11-06（周五）10:00（上海）：连续竞价时段，不然晚上与周末 A 股规则一律拒单。
const NOW = Date.parse('2026-11-06T10:00:00+08:00')
// 测试里可以拨的「现在」
let clockAt = NOW
const PF = '600000.XSHG'

let bridge: FakeQmtBridge | null = null
let live: LiveSources | null = null
let qmt: QmtManager | null = null
let abort: AbortController | null = null
afterEach(async () => {
  clockAt = NOW
  abort?.abort()
  qmt?.close()
  live?.close()
  await bridge?.close()
  bridge = live = qmt = abort = null
})

async function start(options: { trading?: 'enabled' | 'locked'; seed?: boolean } = {}) {
  bridge = await startFakeQmtBridge({ trading: options.trading ?? 'enabled' })
  bridge.setPrice('600000.SH', '10')
  if (options.seed) bridge.seedPosition({ code: '600000.SH', volume: 500, can_use: 300, avg_price: '9.8' })
  const manager = createQmtManager({ vault: createMemoryVault(), now: () => clockAt })
  qmt = manager
  live = createLiveSources({
    vault: createMemoryVault(),
    trading: (scope, venues) => {
      const made = createTrading({
        scope,
        path: ':memory:',
        replayVenues: ['okx'],
        venues: [...venues, ...qmtVenueFactories(manager, { now: () => clockAt })],
      })
      manager.attachLedger(made.reports)
      return made
    },
  })
  const trading: Trading = live.hub.scope(MAIN_PRINCIPAL)!.trading!
  await trading.ready
  const records = {
    accounts: new Map<string, Account>(),
    trades: new Map<string, Trade>(),
    orders: new Map<string, Order>(),
  }
  abort = new AbortController()
  const call = { role: 'ui' as const, signal: abort.signal, fail: () => {} }
  trading.host.stream('ledger.watch', {}, {
    ...call,
    data: (body: unknown) => {
      for (const item of body as LedgerWatchItem[]) {
        if (item.type === 'reset') for (const map of Object.values(records)) map.clear()
        if (item.type !== 'record') continue
        const map = (records as Record<string, Map<string, unknown>>)[item.kind]
        if (!map) continue
        const record = item.record as { id: string; deletedAt?: number | null }
        if (record.deletedAt) map.delete(record.id)
        else map.set(record.id, item.record)
      }
    },
  } as never)
  trading.host.stream('trading.watch', {}, { ...call, data: (_body: TradingWatchItem[]) => {} } as never)
  const configured = await manager.configure('q1', { url: bridge.url, token: bridge.token, env: 'demo' })
  expect(configured.ok).toBe(true)
  manager.connect('q1')
  await until(
    () => [...records.accounts.values()].some((item) => item.venue?.link === 'connected' && item.venue.balances),
    '账户进台账并标已连、有资产',
  )
  const accountId = [...records.accounts.values()][0].id
  let n = 0
  const send = (op: string, params: Record<string, unknown>) =>
    trading.host.request(op as never, { cid: `cid-${(n += 1)}`, ...params }, call) as Promise<{
      ok: boolean
      id?: string
      code?: string
      message?: { id?: string; values?: Record<string, unknown> }
    }>
  type Placed = { ok: boolean; id?: string; code?: string; text?: string }
  const instance = {
    id: 'qmt-auto',
    account: accountId,
    state: 'running' as const,
    limits: { maxPosition: '1000000', maxOrderNotional: '100000000' },
  }
  const place = async (request: Record<string, unknown>): Promise<Placed> => {
    const merged = { side: 'buy', type: 'limit', qty: '100', price: '9.5', ...request }
    const reply = trading.engineOrders.handle(
      {
        v: 2,
        type: 'order.submit',
        instance_id: instance.id,
        client_order_id: `qmt-${(n += 1)}`,
        instrument: PF,
        side: merged.side as 'buy' | 'sell',
        order_type: merged.type as 'limit' | 'market',
        qty: String(merged.qty),
        ...(merged.price === undefined ? {} : { price: String(merged.price) }),
        reduce_only: false,
      },
      instance,
    )
    return reply.type === 'order.ack'
      ? { ok: true, id: reply.venue_order_id }
      : {
          ok: false,
          code: reply.type === 'order.reject' ? reply.check : undefined,
          text: (reply as { reason?: string }).reason,
        }
  }
  /** 当天的涨跌停价是异步取的：取到之前下单被拒（说明在原因里），等到能下。 */
  const placeReady = async (request: Record<string, unknown>) => {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const result = await place(request)
      if (result.ok || !result.text?.includes('涨跌停价')) return result
      await new Promise((resolve) => setTimeout(resolve, 40))
    }
    return place(request)
  }
  /** 手动下单（人在界面上点的）：A 股一律被网关拒。 */
  const manual = (request: Record<string, unknown>) =>
    send('order.place', {
      request: { account: accountId, instrument: PF, side: 'buy', type: 'limit', qty: '100', price: '9.5', ...request },
    })
  return {
    bridge,
    records,
    accountId,
    send,
    place,
    placeReady,
    manual,
    orders: () => [...records.orders.values()],
    trades: () => [...records.trades.values()],
    account: () => records.accounts.get(accountId)!,
  }
}

describe('QMT 通道（假桥）', () => {
  it('连上以后账户进台账：来源按桥的标签、external.ref 是 qmt:<资金账号>，资产写进余额', async () => {
    const t = await start()
    expect(t.account()).toMatchObject({
      currency: 'CNY',
      source: 'sim',
      external: { provider: 'qmt', ref: `qmt:${t.bridge.account}` },
    })
    expect(t.account().venue?.balances?.items[0]).toMatchObject({ ccy: 'CNY', available: '1000000' })
  })

  it('买 100 股限价：桥收到带令牌的单（备注是 clientOrderId），委托挂着；撤单后变已撤', async () => {
    const t = await start()
    const placed = await t.placeReady({})
    expect(placed.ok).toBe(true)
    await until(() => t.bridge.accepted.length === 1, '桥收到并接受这张单')
    expect(t.bridge.accepted[0]).toMatchObject({ op: 'order', code: '600000.SH', side: 'buy', qty: 100, price: '9.5' })
    expect(String(t.bridge.accepted[0].auth)).toMatch(/^v1\./)
    await until(() => t.orders().some((order) => order.exchangeOrderId?.startsWith('10')), '委托号认领')
    expect(t.orders()).toHaveLength(1)
    expect(t.orders()[0]).toMatchObject({ id: placed.id, state: 'working', qty: '100', price: '9.5' })

    expect((await t.send('order.cancel', { order: placed.id })).ok).toBe(true)
    await until(() => t.orders()[0].state === 'canceled', '撤单推送写进台账')
    expect(t.bridge.accepted[1]).toMatchObject({ op: 'cancel', order_id: t.orders()[0].exchangeOrderId })
  })

  it('再买一张价格够得着的：成交写进台账，持仓出现', async () => {
    const t = await start()
    expect((await t.placeReady({ price: '10' })).ok).toBe(true)
    await until(() => t.trades().length === 1, '成交写进台账')
    expect(t.trades()[0]).toMatchObject({ side: 'buy', qty: '100', price: '10', instrument: PF })
    expect(t.orders()[0]).toMatchObject({ state: 'filled', filledQty: '100' })
  })

  it('桥里已有的持仓首次同步时补齐进台账（仓位表读的是台账推出来的持仓）', async () => {
    const t = await start({ seed: true })
    await until(() => t.trades().length === 1, '补齐的成交写进台账')
    expect(t.trades()[0]).toMatchObject({ kind: 'opening', side: 'buy', qty: '500', price: '9.8', instrument: PF })
  })

  it('不合 A 股规则的单在网关被拒并说明，桥一条命令也没收到', async () => {
    const t = await start({ seed: true })
    const cases: [Record<string, unknown>, string][] = [
      [{ qty: '150' }, '买入要从'],
      [{ price: '11.01' }, '高于今天的涨停价'],
      [{ price: '8.99' }, '低于今天的跌停价'],
      [{ side: 'sell', qty: '400', price: '10' }, 'T+1'],
      [{ type: 'market', price: undefined }, 'A 股通道只支持限价单'],
    ]
    await t.placeReady({ qty: '150' }) // 先等涨跌停价取到
    for (const [request, text] of cases) {
      const result = await t.place(request)
      expect(result, text).toMatchObject({ ok: false })
      expect(result.text, text).toContain(text)
    }
    expect(t.bridge.commands).toHaveLength(0)
    expect(t.orders()).toHaveLength(0)
  })

  it('当天买入的当天不能卖：成交后持仓里可卖数量不增加（T+1），按持仓的可用数量拒', async () => {
    const t = await start({ seed: true })
    await t.placeReady({ price: '10' })
    await until(() => t.trades().length === 1, '成交写进台账')
    // 持仓 500 + 买 100，可用仍是 300：卖 400 被拒，卖 300 放行
    const rejected = await t.place({ side: 'sell', qty: '400', price: '10' })
    expect(rejected.text).toContain('T+1')
    expect((await t.place({ side: 'sell', qty: '300', price: '10' })).ok).toBe(true)
  })

  it('不收单的时段被拒：午休、休市，桥没有收到命令', async () => {
    const t = await start()
    await t.placeReady({})
    await until(() => t.bridge.commands.length === 1, '桥收到第一张单')
    const before = t.bridge.commands.length
    clockAt = Date.parse('2026-11-06T12:00:00+08:00')
    expect((await t.place({ price: '9.6' })).text).toContain('午间休市')
    clockAt = Date.parse('2026-11-07T10:00:00+08:00') // 周六
    expect((await t.placeReady({ price: '9.6' })).text).toContain('现在不是交易时间')
    expect(t.bridge.commands).toHaveLength(before)
  })

  it('交易锁锁着：增加敞口的单被网关拒，桥一条命令也没收到', async () => {
    const t = await start()
    await t.placeReady({})
    const before = t.bridge.commands.length
    await t.send('lock.set', { locked: true })
    expect(await t.place({ price: '9.6' })).toMatchObject({ ok: false, code: 'lock' })
    expect(t.bridge.commands).toHaveLength(before)
  })

  it('桥是锁住的：下单被拒并说明，桥没有收到命令', async () => {
    const t = await start({ trading: 'locked' })
    const result = await t.place({})
    expect(result).toMatchObject({ ok: false })
    expect(result.text).toContain('桥是锁住的')
    expect(t.bridge.commands).toHaveLength(0)
  })

  it('QMT 事后废单：委托标已拒，理由写在备注里', async () => {
    const t = await start()
    await t.placeReady({ price: '9.4' })
    await until(() => t.bridge.accepted.length === 1, '桥收到第一张单')
    t.bridge.rejectNext('资金不足')
    const placed = await t.place({ price: '9.3' })
    expect(placed.ok).toBe(true)
    await until(
      () => t.orders().some((order) => order.id === placed.id && order.state === 'rejected'),
      '废单推送写进台账',
    )
    expect(t.orders().find((order) => order.id === placed.id)?.comment).toContain('资金不足')
  })

  it('外部单（QMT 客户端或内置策略下的）进台账标外部下单，备注是策略名；我们的单不受影响', async () => {
    const t = await start()
    t.bridge.placeExternal({ code: '000001.SZ', side: 'buy', qty: 200, price: '12.3', strategy: '网格策略A' })
    await until(() => t.orders().length === 1, '外部单进台账')
    expect(t.orders()[0]).toMatchObject({
      by: 'external',
      comment: '网格策略A',
      instrument: '000001.XSHE',
      state: 'working',
    })
  })

  it('断线期间成交的单，重连后的全量对账补上成交（成交号去重，不重不漏）', async () => {
    const t = await start()
    const placed = await t.placeReady({ price: '9.5' })
    await until(() => t.orders().some((order) => order.exchangeOrderId), '委托号认领')
    t.bridge.drop()
    t.bridge.fillSilently(t.orders()[0].exchangeOrderId!)
    await until(() => t.trades().length === 1, '重连后对账补上成交', 8000)
    expect(t.trades()[0]).toMatchObject({ orderId: placed.id, qty: '100' })
    expect(t.orders()[0].state).toBe('filled')
  })

  it('QMT 客户端掉线：账户标断开，下单被拒；恢复后重新对账', async () => {
    const t = await start()
    t.bridge.setXt(false)
    await until(() => t.account().venue?.link === 'disconnected', '账户标断开')
    const refused = await t.place({})
    expect(refused.ok).toBe(false)
    expect(refused.text).toContain('QMT 客户端没连上')
    t.bridge.setXt(true)
    await until(() => t.account().venue?.link === 'connected', '账户标已连')
  })
  it('手动下单（人在界面上点的）被网关拒：A 股暂不支持手动交易，桥一条命令也没收到（#2396）', async () => {
    const t = await start()
    await t.placeReady({}) // 自动策略的单照常能下（先等涨跌停价取到）
    const before = t.bridge.commands.length
    const refused = await t.manual({})
    expect(refused).toMatchObject({ ok: false, code: 'venue', message: { id: 'execution.ashare.noManual' } })
    expect(t.bridge.commands).toHaveLength(before)
  })
})
