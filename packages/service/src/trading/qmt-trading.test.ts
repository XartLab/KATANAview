// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Account, Intent, Order, Trade } from '@katanaview/ledger'
import type { LedgerWatchItem, TradingWatchItem } from '@katanaview/market/wire/trading'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { MAIN_PRINCIPAL } from '../access.ts'
import { startFakeQmtBridge, type FakeQmtBridge } from '../dev/fake-qmt-bridge.ts'
import { createMemoryVault } from '../dev/memory-vault.ts'
import { until } from '../dev/okx-rig.ts'
import { createLiveSources, type LiveSources } from '../exchanges/okx/live.ts'
import { createQmtManager, type QmtManager } from '../exchanges/qmt/manager.ts'
import { createPublicQuotes } from '../exchanges/qmt/public-quotes.ts'
import { qmtVenueFactories } from '../exchanges/qmt/venue.ts'
import { createTrading, type Trading } from './ops.ts'

// A 股 QMT 通道经网关（#1697）：假桥 → 桥客户端 → QMT 管理器 → QMT 场所（只被网关建）→ 网关（A 股规则）→ 台账。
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
  vi.restoreAllMocks()
  clockAt = NOW
  abort?.abort()
  qmt?.close()
  live?.close()
  await bridge?.close()
  bridge = live = qmt = abort = null
})

async function start(
  options: {
    lock?: boolean
    seed?: boolean | { volume: number; can_use: number; code?: string }
    path?: string
    noQuotes?: boolean
  } = {},
) {
  bridge = await startFakeQmtBridge({})
  bridge.setPrice((typeof options.seed === 'object' && options.seed.code) || '600000.SH', '10')
  if (options.seed)
    bridge.seedPosition({
      code: '600000.SH',
      ...(options.seed === true ? { volume: 500, can_use: 300 } : options.seed),
      avg_price: '9.8',
    })
  const manager = createQmtManager({ vault: createMemoryVault(), now: () => clockAt })
  /** 公开行情订了哪些品种；订上就推一次 9.8。 */
  const watched: string[] = []
  const quotes = createPublicQuotes(
    () => ({
      watchQuotes: (refs, onQuotes) => {
        watched.push(...refs)
        if (options.noQuotes) throw new Error('手动选的行情源不在了')
        onQuotes(new Map(refs.map((ref) => [ref, { last: 9.8, changePercent: 0, quoteVolume: 0, quoteTime: clockAt }])))
        return () => {}
      },
    }),
    () => clockAt,
  )
  qmt = manager
  live = createLiveSources({
    vault: createMemoryVault(),
    trading: (scope, venues) => {
      const made = createTrading({
        scope,
        path: options.path ?? ':memory:',
        replayVenues: ['okx'],
        venues: [...venues, ...qmtVenueFactories(manager, { now: () => clockAt, quotes })],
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
    intents: new Map<string, Intent>(),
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
  const configured = await manager.configure('q1', {
    url: bridge.url,
    token: bridge.token,
    env: 'demo',
    ...(options.lock ? { trading: 'locked' as const } : {}),
  })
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
  const place = (request: Record<string, unknown>) =>
    send('order.place', {
      request: { account: accountId, instrument: PF, side: 'buy', type: 'limit', qty: '100', price: '9.5', ...request },
    })
  /** 当天的涨跌停价是异步取的：取到之前下单被拒（说明在 message 里），等到能下。 */
  const placeReady = async (request: Record<string, unknown>) => {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const result = await place(request)
      if (result.ok || result.message?.id !== 'service.qmt.limitsLoading') return result
      await new Promise((resolve) => setTimeout(resolve, 40))
    }
    return place(request)
  }
  return {
    bridge,
    trading,
    records,
    watched,
    accountId,
    send,
    place,
    placeReady,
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

  it('下单记到达价：公开行情的最新成交价和它的时刻（#2627）', async () => {
    const t = await start()
    const placed = await t.placeReady({})
    expect(placed.ok).toBe(true)
    await until(() => t.orders().some((order) => order.id === placed.id && order.intentId), '委托带意图')
    const { intentId } = t.orders().find((order) => order.id === placed.id)!
    await until(() => t.records.intents.has(intentId!), '意图推送')
    expect(t.records.intents.get(intentId!)!.arrival).toMatchObject({
      source: 'last',
      last: '9.8',
      bid: null,
      mark: null,
      dataTime: NOW,
    })
  })

  it('账户连上就订好持仓的行情，不用等第一张单（#2627）', async () => {
    const t = await start({ seed: true })
    await until(() => t.watched.includes(PF), '订了持仓的行情')
    expect(t.orders()).toHaveLength(0)
  })

  it('行情源不可用：持仓账户连上不抛错，下单照样发到桥，到达价留空（#2627）', async () => {
    const uncaught: unknown[] = []
    const heard = (error: unknown) => void uncaught.push(error)
    process.on('uncaughtException', heard)
    try {
      const t = await start({ seed: true, noQuotes: true })
      await until(() => t.watched.includes(PF), '试着订了持仓的行情')
      const placed = await t.placeReady({})
      expect(placed.ok).toBe(true)
      await until(() => t.bridge.accepted.length === 1, '桥收到这张单')
      await until(() => t.orders().some((order) => order.id === placed.id && order.intentId), '委托带意图')
      const { intentId } = t.orders().find((order) => order.id === placed.id)!
      await until(() => t.records.intents.has(intentId!), '意图推送')
      expect(t.records.intents.get(intentId!)!.arrival).toBeNull()
      expect(uncaught).toEqual([])
    } finally {
      process.off('uncaughtException', heard)
    }
  })

  it('重开服务：没有持仓，也订好以前下过单的品种（#2627）', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kv-qmt-'))
    try {
      const path = join(dir, 'trading.sqlite')
      const first = await start({ path })
      expect((await first.placeReady({})).ok).toBe(true)
      abort?.abort()
      first.trading.close()
      qmt?.close()
      live?.close()
      await bridge?.close()
      const again = await start({ path })
      await until(() => again.watched.includes(PF), '订了以前下过单的品种')
      expect(again.trades()).toHaveLength(0)
      again.trading.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('桥里已有的持仓首次同步时补齐进台账（仓位表读的是台账推出来的持仓）', async () => {
    const t = await start({ seed: true })
    await until(() => t.trades().length === 1, '补齐的成交写进台账')
    expect(t.trades()[0]).toMatchObject({ kind: 'opening', side: 'buy', qty: '500', price: '9.8', instrument: PF })
  })

  it('不合 A 股规则的单在网关被拒并说明，桥一条命令也没收到', async () => {
    const t = await start({ seed: true })
    const cases: [Record<string, unknown>, string][] = [
      [{ qty: '150' }, 'execution.ashare.lotSizeBuy'],
      [{ price: '11.01' }, 'execution.ashare.limitUp'],
      [{ price: '8.99' }, 'execution.ashare.limitDown'],
      [{ side: 'sell', qty: '400', price: '10' }, 'execution.ashare.t1'],
      [{ type: 'market', price: undefined }, 'execution.ashare.limitOnly'],
    ]
    await t.placeReady({ qty: '150' }) // 先等涨跌停价取到
    for (const [request, id] of cases) {
      const result = await t.place(request)
      expect(result, id).toMatchObject({ ok: false })
      expect(result.message?.id, id).toBe(id)
    }
    expect(t.bridge.commands).toHaveLength(0)
    expect(t.orders()).toHaveLength(0)
  })

  it('150 股挂卖 50，改单被拒后不能再向桥发送同一零头', async () => {
    const t = await start({ seed: { volume: 150, can_use: 150 } })
    const first = await t.placeReady({ side: 'sell', qty: '50', price: '10.5' })
    expect(first.ok).toBe(true)
    await until(() => !!t.orders()[0]?.exchangeOrderId, '桥已确认挂卖')
    expect(t.bridge.accepted[0]).toMatchObject({ op: 'order', side: 'sell', qty: 50, price: '10.5' })
    expect((await t.send('order.amend', { order: first.id, patch: { price: '10.6' } })).message?.id).toBe(
      'service.qmt.noAmend',
    )
    expect((await t.place({ side: 'sell', qty: '50', price: '10.7' })).ok).toBe(false)
    expect(t.bridge.commands).toHaveLength(1)
  })

  it('科创板 350 股挂卖 200，假桥只再收到一次卖清的 150 股', async () => {
    const t = await start({ seed: { code: '688981.SH', volume: 350, can_use: 350 } })
    const sale = { instrument: '688981.XSHG', side: 'sell', price: '10.5' }
    expect((await t.placeReady({ ...sale, qty: '200' })).ok).toBe(true)
    await until(() => !!t.orders()[0]?.exchangeOrderId, '桥已确认首单')
    expect((await t.place({ ...sale, qty: '100' })).ok).toBe(false)
    expect((await t.place({ ...sale, qty: '150' })).ok).toBe(true)
    await until(() => t.bridge.accepted.length === 2, '桥已确认余单')
    expect(t.bridge.accepted.map((order) => order.qty)).toEqual([200, 150])
  })

  it('当天买入的当天不能卖：成交后持仓里可卖数量不增加（T+1），按持仓的可用数量拒', async () => {
    const t = await start({ seed: true })
    await t.placeReady({ price: '10' })
    await until(() => t.trades().length === 1, '成交写进台账')
    // 持仓 500 + 买 100，可用仍是 300：卖 400 被拒，卖 300 放行
    const rejected = await t.place({ side: 'sell', qty: '400', price: '10' })
    expect(rejected.message?.id).toBe('execution.ashare.t1')
    expect((await t.place({ side: 'sell', qty: '300', price: '10' })).ok).toBe(true)
  })

  it('不收单的时段被拒：午休、休市，桥没有收到命令', async () => {
    const t = await start()
    await t.placeReady({})
    await until(() => t.bridge.commands.length === 1, '桥收到第一张单')
    const before = t.bridge.commands.length
    clockAt = Date.parse('2026-11-06T12:00:00+08:00')
    expect((await t.place({ price: '9.6' })).message?.id).toBe('execution.ashare.break')
    clockAt = Date.parse('2026-11-07T10:00:00+08:00') // 周六
    expect((await t.placeReady({ price: '9.6' })).message?.id).toBe('execution.ashare.closed')
    expect(t.bridge.commands).toHaveLength(before)
  })

  it('交易锁锁着：增加敞口的单被网关拒，桥一条命令也没收到', async () => {
    const t = await start()
    await t.placeReady({})
    const before = t.bridge.commands.length
    await t.send('lock.set', { locked: true })
    expect(await t.place({ price: '9.6' })).toMatchObject({ ok: false, code: 'locked' })
    expect(t.bridge.commands).toHaveLength(before)
  })

  it('连接设了只读锁：下单被拒并说明，桥没有收到命令', async () => {
    const t = await start({ lock: true })
    const result = await t.place({})
    expect(result).toMatchObject({ ok: false, message: { id: 'service.qmt.locked' } })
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

  /** 往后拨过桥的令牌时效：桥这以后不会再收那张单。 */
  const pastToken = () => {
    const from = performance.now.bind(performance)
    vi.spyOn(performance, 'now').mockImplementation(() => from() + 36_000)
  }
  /** 发一张没有回话的单，等重连后的全量读完。 */
  async function unanswered(fate: 'lost' | 'held', downMs = 0) {
    const t = await start()
    await t.placeReady({ price: '9.4' })
    await until(() => t.orders().some((order) => order.exchangeOrderId), '涨跌停价取好了')
    t.bridge.nextOrder = fate
    const placed = await t.place({ price: '9.5' })
    expect(placed.ok).toBe(true)
    await until(() => t.bridge.nextOrder === null || fate === 'lost', '发出去了')
    await new Promise((resolve) => setTimeout(resolve, 100))
    t.bridge.refusing = downMs > 0
    t.bridge.drop()
    await until(() => t.account().venue?.link === 'disconnected', '断了')
    if (downMs) await new Promise((resolve) => setTimeout(resolve, downMs))
    t.bridge.refusing = false
    await until(() => t.account().venue?.link === 'connected', '重连了', 15_000)
    await new Promise((resolve) => setTimeout(resolve, 300))
    return { ...t, order: () => t.orders().find((item) => item.id === placed.id)! }
  }

  it('没有回话的单：QMT 还没做完时一直待核实，做完了认回来', async () => {
    const t = await unanswered('held')
    expect(t.order().state).not.toBe('rejected')
    pastToken()
    await new Promise((resolve) => setTimeout(resolve, 3_500))
    expect(t.order().state).not.toBe('rejected')
    t.bridge.release()
    await until(() => Boolean(t.order().exchangeOrderId), '认回来')
    expect(t.order().state).toBe('working')
  }, 20_000)

  it.each([
    ['马上重连', 0],
    ['断了几秒才重连', 4_000],
  ])(
    '没有回话、桥也没收到的单（%s）：过了令牌时效才记未送达',
    async (_name, downMs) => {
      const t = await unanswered('lost', downMs)
      expect(t.order().state).not.toBe('rejected')
      pastToken()
      await until(() => t.order().state === 'rejected', '记未送达', 8_000)
      expect(t.order().comment).toContain('未送达')
    },
    30_000,
  )

  it('QMT 客户端掉线：账户标断开，下单被拒；恢复后重新对账', async () => {
    const t = await start()
    t.bridge.setXt(false)
    await until(() => t.account().venue?.link === 'disconnected', '账户标断开')
    expect(await t.place({})).toMatchObject({ ok: false, message: { id: 'service.qmt.xtOffline' } })
    t.bridge.setXt(true)
    await until(() => t.account().venue?.link === 'connected', '账户标已连')
  })
})
