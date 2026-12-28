// SPDX-License-Identifier: AGPL-3.0-only
import type { Account, Order } from '@katanaview/ledger'
import type { LedgerWatchItem, TradingState, TradingWatchItem } from '@katanaview/market/wire/trading'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { MAIN_PRINCIPAL } from '../access.ts'
import { createMemoryVault } from '../dev/memory-vault.ts'
import { until } from '../dev/okx-rig.ts'
import { createLiveSources, type LiveSources } from '../exchanges/okx/live.ts'
import { createQmtManager, type QmtManager } from '../exchanges/qmt/manager.ts'
import type { RunQmtcli } from '../exchanges/qmt/qmtcli.ts'
import { qmtVenueFactories } from '../exchanges/qmt/venue.ts'
import { createTrading, type Trading } from './ops.ts'

/** 等轮询结果的上限：pollMs 要是没传下去会退回每 5 秒读一次（实测 4.94 秒起），这里得先红。 */
const POLL_LOST_MS = 4000

// QMT 经 qmtcli 下单与撤单：假的 qmtcli 命令行 → QMT 管理器 → QMT 场所 → 网关（A 股规则）→ 台账。
// 假命令行照 qmtcli 的约定：2xx 打 {ok:true,data}，非 2xx 打 {ok:false,error:"bridge refused <path>: HTTP <码> <回答>"}。数字是编的。
const NOW = Date.parse('2026-11-06T10:00:00+08:00')
const PF = '600000.XSHG'

type Mode = 'accept' | 'duplicate' | 'reject' | 'unknown_landed' | 'unknown_lost' | 'timeout' | 'dry_run' | 'disabled'

function fakeCli() {
  const book: Record<string, unknown>[] = []
  const calls: string[][] = []
  const state = { mode: 'accept' as Mode, cancelMode: 'ok' as 'ok' | 'fail' }
  const land = (argv: readonly string[]) => {
    const [side, symbol, volume, price] = argv
    const remark = argv[argv.indexOf('--user-order-id') + 1]
    book.push({
      order_id: `S${book.length + 1}`,
      user_order_id: remark,
      code: symbol,
      direction: side,
      price: Number(price),
      volume: Number(volume),
      filled_volume: 0,
      status: 50,
      status_name: '已报',
      order_time: '100000',
    })
    return book.at(-1)!
  }
  const refused = (path: string, status: number, body: unknown) =>
    `${JSON.stringify({ ok: false, error: `bridge refused ${path}: HTTP ${status} ${JSON.stringify(body)}` })}\n`
  const run: RunQmtcli = async (argv) => {
    calls.push([...argv])
    const [, a, b] = argv
    if (a === 'account') {
      const data: Record<string, unknown> = {
        asset: { account_id: '880001', cash: 1000000, total_asset: 1000000 },
        positions: {
          '600000.SH': { code: '600000.SH', volume: 500, can_use_volume: 300, open_price: 9.8, market_value: 5000 },
        },
        orders: { orders: book },
        trades: { trades: [] },
      }
      return `${JSON.stringify({ ok: true, data: data[b!] })}\n`
    }
    if (a === 'market') {
      return `${JSON.stringify({ ok: true, data: { UpStopPrice: 11, DownStopPrice: 9, PreClose: 10 } })}\n`
    }
    if (a === 'buy' || a === 'sell') {
      const id = argv[argv.indexOf('--user-order-id') + 1]
      switch (state.mode) {
        case 'accept': {
          const row = land(argv.slice(1))
          return `${JSON.stringify({ ok: true, data: { status: 'submitted', user_order_id: id, broker_accepted: true, order_id: row.order_id } })}\n`
        }
        case 'duplicate':
          land(argv.slice(1))
          return `${JSON.stringify({ ok: true, data: { status: 'duplicate', user_order_id: id } })}\n`
        case 'reject':
          return refused(`/api/order/${a}`, 400, {
            status: 'rejected',
            message: 'price not on tick grid',
            user_order_id: id,
          })
        case 'unknown_landed':
          land(argv.slice(1))
          return refused(`/api/order/${a}`, 502, { status: 'unknown', message: 'not in order book', retry_safe: false })
        case 'unknown_lost':
          return refused(`/api/order/${a}`, 502, { status: 'unknown', message: 'passorder raised', retry_safe: false })
        case 'timeout':
          throw new Error('Command failed: timed out')
        case 'dry_run':
          return `${JSON.stringify({ ok: true, data: { status: 'dry_run', user_order_id: id, broker_accepted: null } })}\n`
        case 'disabled':
          return refused(`/api/order/${a}`, 403, { status: 'error', message: 'trading is disabled' })
      }
    }
    if (a === 'cancel') {
      if (state.cancelMode === 'fail') return refused('/api/order/cancel_by_id', 500, { error: 'cancel failed' })
      const row = book.find((item) => item.order_id === b)
      if (row) Object.assign(row, { status: 54, status_name: '已撤' })
      return `${JSON.stringify({ ok: true, data: { status: 'success', order_sys_id: b } })}\n`
    }
    return `${JSON.stringify({ ok: false, error: 'unknown command' })}\n`
  }
  return { run, calls, book, state }
}

let live: LiveSources | null = null
let qmt: QmtManager | null = null
let abort: AbortController | null = null
afterEach(() => {
  abort?.abort()
  qmt?.close()
  live?.close()
  live = qmt = abort = null
})

async function start(env: 'demo' | 'live' = 'live') {
  const cli = fakeCli()
  const manager = createQmtManager({ vault: createMemoryVault(), runQmtcli: cli.run, pollMs: 40, now: () => NOW })
  qmt = manager
  live = createLiveSources({
    vault: createMemoryVault(),
    trading: (scope, venues) => {
      const made = createTrading({
        scope,
        path: ':memory:',
        replayVenues: ['okx'],
        venues: [...venues, ...qmtVenueFactories(manager, { now: () => NOW })],
      })
      manager.attachLedger(made.reports)
      return made
    },
  })
  const trading: Trading = live.hub.scope(MAIN_PRINCIPAL)!.trading!
  await trading.ready
  const records = { accounts: new Map<string, Account>(), orders: new Map<string, Order>() }
  let tradingState: TradingState | null = null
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
  trading.host.stream('trading.watch', {}, {
    ...call,
    data: (body: TradingWatchItem[]) => {
      for (const item of body) if (item.kind === 'state') tradingState = item.state
    },
  } as never)
  expect((await manager.configure('q1', { command: 'qmtcli', env })).ok).toBe(true)
  manager.connect('q1')
  await until(
    () => [...records.accounts.values()].some((item) => item.venue?.link === 'connected' && item.venue.balances),
    '账户进台账并标已连',
  )
  const accountId = [...records.accounts.values()][0]!.id
  let n = 0
  const send = (op: string, params: Record<string, unknown>) =>
    trading.host.request(op as never, { cid: `cid-${(n += 1)}`, ...params }, call) as Promise<{
      ok: boolean
      id?: string
      code?: string
      message?: { id?: string; values?: Record<string, unknown> }
    }>
  const place = async (request: Record<string, unknown> = {}) => {
    const body = {
      request: { account: accountId, instrument: PF, side: 'buy', type: 'limit', qty: '100', price: '9.5', ...request },
    }
    // 涨跌停价是异步取的：取到之前下单被拒，等到能下
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const result = await send('order.place', body)
      if (result.ok || result.message?.id !== 'service.qmt.limitsLoading') return result
      await new Promise((resolve) => setTimeout(resolve, 40))
    }
    return send('order.place', body)
  }
  return {
    cli,
    manager,
    send,
    place,
    orders: () => [...records.orders.values()],
    unverified: () => tradingState?.unverified ?? [],
    placed: () => cli.calls.filter((argv) => argv[1] === 'buy' || argv[1] === 'sell'),
  }
}

describe('QMT 经 qmtcli 下单', () => {
  it('实盘的 qmtcli 连接默认能下单：连接状态是 enabled，不带「只读」警告', async () => {
    const t = await start('live')
    expect(t.manager.connections()[0]).toMatchObject({ link: 'live', trading: 'enabled', warnings: [] })
  })

  it('下单 → 202：qmtcli buy 带 clientOrderId 当 user_order_id，委托挂着并认领 QMT 的委托号', async () => {
    const t = await start()
    const placed = await t.place()
    expect(placed.ok).toBe(true)
    await until(() => t.orders().some((order) => order.exchangeOrderId === 'S1'), '委托号认领')
    const [argv] = t.placed()
    expect(argv?.slice(0, 5)).toEqual(['qmtcli', 'buy', '600000.SH', '100', '9.5'])
    expect(argv?.[argv.indexOf('--user-order-id') + 1]).toMatch(/^k[A-Za-z0-9]{1,31}$/)
    expect(t.orders()[0]).toMatchObject({ id: placed.id, state: 'working', qty: '100', price: '9.5' })
  })

  it('桥说 duplicate：不当成新单，标待核实，读到账户里按备注找到后收掉并带上委托号', async () => {
    const t = await start()
    t.cli.state.mode = 'duplicate'
    const placed = await t.place()
    expect(placed.ok).toBe(true)
    await until(
      () => t.orders().some((order) => order.exchangeOrderId === 'S1'),
      '按备注核实后认领委托号',
      POLL_LOST_MS,
    )
    await until(() => t.unverified().length === 0, '待核实清掉')
    expect(t.placed()).toHaveLength(1)
  })

  it('桥拒了（400）：委托标已拒，桥的原话写在备注里', async () => {
    const t = await start()
    t.cli.state.mode = 'reject'
    const placed = await t.place()
    expect(placed.ok).toBe(true)
    await until(() => t.orders().some((order) => order.id === placed.id && order.state === 'rejected'), '标已拒')
    expect(t.orders()[0]?.comment).toContain('price not on tick grid')
  })

  it('502 结果不明、其实已经进了账户：标待核实，不重发，下一次读账户按备注认出来', async () => {
    const t = await start()
    t.cli.state.mode = 'unknown_landed'
    const placed = await t.place()
    expect(placed.ok).toBe(true)
    await until(
      () => t.orders().some((order) => order.exchangeOrderId === 'S1' && order.state === 'working'),
      '核实认领',
      POLL_LOST_MS,
    )
    expect(t.unverified().some((item) => item.orderId === placed.id)).toBe(false)
    expect(t.placed()).toHaveLength(1)
  })

  it('502 结果不明、账户里没有：标待核实，再读到没有才标未送达，不自动重发', async () => {
    const t = await start()
    t.cli.state.mode = 'unknown_lost'
    const placed = await t.place()
    expect(placed.ok).toBe(true)
    await until(
      () => t.orders().some((order) => order.id === placed.id && order.state === 'rejected'),
      '标未送达',
      POLL_LOST_MS,
    )
    expect(t.orders()[0]?.comment).toContain('未送达')
    expect(t.placed()).toHaveLength(1)
  })

  it('qmtcli 超时没有回话：同样标待核实', async () => {
    const t = await start()
    t.cli.state.mode = 'timeout'
    const placed = await t.place()
    expect(placed.ok).toBe(true)
    await until(
      () => t.unverified().some((item) => item.orderId === placed.id) || t.orders()[0]?.state === 'rejected',
      '进待核实',
    )
    expect(t.placed()).toHaveLength(1)
  })

  it('桥在 dry_run：这一单标已拒并写修法，连接不被拦、一行原因写在警告里', async () => {
    const t = await start()
    t.cli.state.mode = 'dry_run'
    const placed = await t.place()
    expect(placed.ok).toBe(true)
    await until(() => t.orders().some((order) => order.id === placed.id && order.state === 'rejected'), '标已拒')
    expect(t.orders()[0]?.comment).toContain('dry_run')
    const row = t.manager.connections()[0]!
    expect(row.link).toBe('live')
    expect(row.warnings.map((item) => item.id)).toEqual(['service.qmt.cliDryRun'])
    t.cli.state.mode = 'accept'
    expect((await t.place({ price: '9.6' })).ok).toBe(true)
    await until(() => t.manager.connections()[0]!.warnings.length === 0, '下单成功后警告清掉')
  })

  it('撤单：qmtcli cancel 带 QMT 的委托号，下一次读账户变已撤；撤不掉把原因写在备注里', async () => {
    const t = await start()
    const placed = await t.place()
    await until(() => t.orders().some((order) => order.exchangeOrderId === 'S1'), '委托号认领')
    t.cli.state.cancelMode = 'fail'
    expect((await t.send('order.cancel', { order: placed.id })).ok).toBe(true)
    await until(() => t.orders()[0]?.comment?.includes('撤单没成功') === true, '撤不掉的原因')
    expect(t.orders()[0]?.state).toBe('working')
    t.cli.state.cancelMode = 'ok'
    expect((await t.send('order.cancel', { order: placed.id })).ok).toBe(true)
    await until(() => t.orders()[0]?.state === 'canceled', '撤单写进台账', POLL_LOST_MS)
    expect(t.cli.calls.filter((argv) => argv[1] === 'cancel').map((argv) => argv[2])).toEqual(['S1', 'S1'])
  })

  it('A 股规则照旧在网关：持仓可用 300 卖 400 被拒，qmtcli 一条下单命令也没跑；涨跌停价来自 market instrument', async () => {
    const t = await start()
    await t.place({ price: '9.5' })
    expect((await t.place({ price: '11.01' })).message?.id).toBe('execution.ashare.limitUp')
    expect((await t.place({ side: 'sell', qty: '400', price: '10' })).message?.id).toBe('execution.ashare.t1')
    expect(t.placed()).toHaveLength(1)
    expect(t.cli.calls.some((argv) => argv[1] === 'market' && argv[3] === '600000.SH')).toBe(true)
  })
})
