// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, rmSync } from 'node:fs'
import { DatabaseSync, StatementSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { clientOrderIdOf } from '@katanaview/execution'
import { TRADING_OPS } from '@katanaview/market/wire/trading'
import { identityOf } from '../exchanges/okx/account/ledger-sink.ts'
import { until } from '../dev/okx-rig.ts'
import {
  createInlineOkx,
  INLINE_OTHER,
  INLINE_REF,
  INLINE_SPOT,
  INLINE_SPOT_REF,
  INLINE_T0,
  type InlineOkx,
  type InlineService,
} from '../dev/okx-inline-rig.ts'

// 交易所回报排着队的时候来了别的事：急停、平仓、下单、关服务都要先把已经到了的写完；
// 读不到品种目录、硬盘写不进去，队列都要接着走。

let dir = ''
let path = ''
let service: InlineService | null = null
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'kv-queue-'))
  path = join(dir, 'trading.db')
})
afterEach(() => {
  vi.restoreAllMocks()
  service?.close()
  service = null
  rmSync(dir, { recursive: true, force: true })
})

const linked = (s: InlineService) => () => [...s.records.accounts.values()].some((a) => a.venue?.link === 'connected')
async function open(okx: InlineOkx, wait = true) {
  service = await okx.start(path)
  if (wait) await until(linked(service), '连上')
  return service
}
const idle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
/** 交易所有的成交台账都有了，队列也空了。 */
async function settle(okx: InlineOkx, s: InlineService) {
  const known = () => new Set([...s.records.orders.values()].map((order) => order.exchangeOrderId))
  // 自己下的止损台账里本来就有；读挂单的接口不含计划单，它的委托号推送没落盘就补不回来
  const ours = (order: { ordType: string; clOrdId: string }) => order.ordType === 'stop' && order.clOrdId !== ''
  await until(() => okx.resting().every((order) => ours(order) || known().has(order.ordId)), '挂单都进台账')
  await until(() => s.records.trades.size >= okx.fills(), `补齐 ${s.records.trades.size}/${okx.fills()}`)
  for (let turn = 0; turn < 6; turn += 1) await idle()
}
/** 让回报真的排起队来：先来一条把这一轮的时间用完，后面到的都要等下一轮。 */
async function congest(okx: InlineOkx, s: InlineService) {
  s.slowWatch(40)
  okx.trade('buy')
  await until(() => s.records.trades.size > 0, '第一笔')
  s.slowWatch(0)
}
const position = (s: InlineService) =>
  [...s.records.trades.values()].reduce((sum, t) => sum + (t.side === 'buy' ? 1 : -1) * Number(t.qty), 0)

/** 台账里有 1 手仓位（或没有）和一张止损，接着仓位要变。 */
async function stopBeforeFlip(side: 'buy' | 'sell' | null, stopSide: 'buy' | 'sell') {
  const okx = createInlineOkx(clientOrderIdOf)
  const s = await open(okx)
  if (side) okx.trade(side)
  await settle(okx, s)
  const account = [...s.records.accounts.keys()][0]
  const request = { account, instrument: INLINE_REF, side: stopSide, type: 'stop', qty: '1', stopPrice: '110' }
  expect(await s.request('order.place', { request })).toMatchObject({ ok: true })
  return { okx, s, stop: okx.resting()[0]!.ordId }
}
const closing = { instrument: INLINE_REF, side: 'sell', type: 'limit', qty: '1', price: '90', reduceOnly: true }
/** 买入 1 手排着；界面收到它的那一刻，交易所又推来卖出 2 手。 */
async function sellOnNotice() {
  const okx = createInlineOkx(clientOrderIdOf)
  const s = await open(okx)
  const account = [...s.records.accounts.keys()][0]
  // 上一次通知的歇息过了，这一次写完当场通知
  await new Promise((resolve) => setTimeout(resolve, 100))
  s.onWatch(() => {
    if (s.records.trades.size === 0) return
    s.onWatch(null)
    okx.trade('sell', 2)
  })
  okx.trade('buy')
  return { okx, s, account }
}
/** 写这几张表一律失败，到 vi.restoreAllMocks 为止。 */
function breakWrites(table: RegExp) {
  const run = StatementSync.prototype.run
  vi.spyOn(StatementSync.prototype, 'run').mockImplementation(function (this: StatementSync, ...args) {
    if (table.test(this.sourceSQL)) throw new Error('硬盘写不进去')
    return run.apply(this, args as never)
  })
}

describe('先清队，再办事', () => {
  it('急停越不过已经到了的成交和挂单：挂单撤掉，仓位照最新的报', async () => {
    const okx = createInlineOkx(clientOrderIdOf)
    const s = await open(okx)
    await congest(okx, s)
    okx.trade('buy')
    okx.place('buy')
    const result = await s.request('risk.estop')
    expect(result.positions).toMatchObject([{ qty: '2' }])
    expect((result.requested as unknown[]).length + (result.canceled as unknown[]).length).toBe(1)
    expect(okx.opening()).toEqual([])
  })

  it('急停的次序：落锁停策略 → 照交易所报的撤；都不等积压', async () => {
    const okx = createInlineOkx(clientOrderIdOf)
    const s = await open(okx)
    const other = okx.place('buy', { instId: INLINE_OTHER })
    const same = okx.place('buy')
    await until(() => s.records.orders.size > 1, '挂单进台账')
    await congest(okx, s)
    for (let index = 0; index < 300; index += 1) okx.trade('buy')
    const fresh = okx.place('buy')
    const asked = s.request('risk.estop')
    for (let turn = 0; turn < 30; turn += 1) await Promise.resolve()
    expect(okx.events[0]).toBe('engine.stop')
    expect(okx.events.slice(1).sort()).toEqual([other, same, fresh].map((id) => `cancel ${id}`).sort())
    expect(await s.booked()).toBeLessThan(okx.fills())
    const result = await asked
    expect(okx.events).toHaveLength(4)
    expect(okx.opening()).toEqual([])
    expect(result).toMatchObject({ ok: true, alreadyLocked: false, positions: [{ qty: '301' }], failed: [] })
    expect(result.okxUnconfirmed).toBeUndefined()
    expect((result.requested as unknown[]).length + (result.canceled as unknown[]).length).toBe(3)
  })

  it('多仓 1 手、买入止损 1 手，卖出 2 手的回报刚到就急停：止损护着新的空仓，留着', async () => {
    const { okx, s, stop } = await stopBeforeFlip('buy', 'buy')
    okx.trade('sell', 2)
    const result = await s.request('risk.estop')
    expect(okx.position()).toBe(-1)
    expect(okx.resting().map((order) => order.ordId)).toEqual([stop])
    expect(result).toMatchObject({ kept: [{ side: 'buy', type: 'stop' }], positions: [{ qty: '-1' }] })
  })

  it('反过来：没仓位时挂的买入止损，买入 1 手的回报刚到就急停：它变成加仓单，一次就撤掉', async () => {
    const { okx, s } = await stopBeforeFlip(null, 'buy')
    okx.trade('buy')
    const result = await s.request('risk.estop')
    expect(okx.position()).toBe(1)
    expect(okx.resting()).toEqual([])
    expect(result.kept).toEqual([])
  })

  it('挂单的回报连着两次都没写进台账：急停照样撤掉它，清单里有；重连以后台账也是撤掉的', async () => {
    const okx = createInlineOkx(clientOrderIdOf)
    const s = await open(okx)
    breakWrites(/INTO ledger_orders/)
    okx.place('buy')
    const result = await s.request('risk.estop')
    expect(okx.opening()).toEqual([])
    expect(result).toMatchObject({ ok: true, canceled: [{ id: 'E1', instrument: INLINE_REF, side: 'buy' }] })
    expect(result.okxUnconfirmed).toBeUndefined()
    vi.restoreAllMocks()
    s.link('down')
    s.link('up')
    await until(() => s.records.orders.size > 0, '补上')
    expect([...s.records.orders.values()][0]).toMatchObject({ exchangeOrderId: 'E1', state: 'canceled' })
  })

  it('写完通知界面时又推来卖出 2 手：第一次风控检查就看得到', async () => {
    const { s, account } = await sellOnNotice()
    const check = await s.request('order.check', { request: { ...closing, account } })
    expect(await s.booked()).toBe(2)
    expect(check.ok).toBe(false)
  })

  it('写完通知界面时又推来卖出 2 手就关服务：关的时候库里两笔都在', async () => {
    const { okx, s } = await sellOnNotice()
    s.close()
    service = null
    const db = new DatabaseSync(path)
    expect(db.prepare('SELECT count(*) AS n FROM ledger_trades').get()).toEqual({ n: 2 })
    db.close()
    expect(okx.fills()).toBe(2)
  })

  it('每通知一次就又推来一笔：急停照样回来', async () => {
    const okx = createInlineOkx(clientOrderIdOf)
    const s = await open(okx)
    s.onWatch(() => okx.trade('buy'))
    okx.trade('buy')
    const result = await s.request('risk.estop')
    s.onWatch(null)
    expect(result).toMatchObject({ ok: true })
  }, 30_000)

  // 急停不清队（上面测它）；别的请求一律先清队
  const requests = Object.entries(TRADING_OPS).filter(([op, def]) => def.kind === 'request' && op !== 'risk.estop')
  it.each(requests.map(([op]) => op))('%s 动手之前，排着的已经写完', async (op) => {
    const okx = createInlineOkx(clientOrderIdOf)
    const s = await open(okx)
    await congest(okx, s)
    for (let index = 0; index < 120; index += 1) okx.trade('buy')
    // 参数不对也没关系：只看它动手之前队列空没空
    const asked = s.request(op).catch(() => {})
    for (let turn = 0; turn < 3; turn += 1) await Promise.resolve()
    expect(await s.booked()).toBe(okx.fills())
    await asked
  })

  it('引擎下单、改单、撤单也一样', async () => {
    for (const type of ['order.submit', 'order.amend', 'order.cancel']) {
      const okx = createInlineOkx(clientOrderIdOf)
      const s = await open(okx)
      await congest(okx, s)
      for (let index = 0; index < 120; index += 1) okx.trade('buy')
      s.trading.engineOrders.handle({ v: 2, type, client_order_id: 'c' } as never, null)
      expect(await s.booked(), type).toBe(okx.fills())
      s.close()
      service = null
      rmSync(path, { force: true })
    }
  })

  it('关服务不丢排着的：501 笔写完才关，重开对账以后跟交易所一样', async () => {
    const okx = createInlineOkx(clientOrderIdOf)
    const s = await open(okx)
    await congest(okx, s)
    for (let index = 0; index < 501; index += 1) okx.trade('buy')
    s.close()
    const again = await open(okx)
    await settle(okx, again)
    expect(again.records.trades.size).toBe(502)
    expect(position(again)).toBe(okx.position())
  })

  it('通道断开之前到的先写完再标断开', async () => {
    const okx = createInlineOkx(clientOrderIdOf)
    const s = await open(okx)
    await congest(okx, s)
    for (let index = 0; index < 501; index += 1) okx.trade('buy')
    s.link('down')
    await settle(okx, s)
    expect(position(s)).toBe(okx.position())
    expect(linked(s)()).toBe(false)
  })
})

describe('读不到品种目录', () => {
  it('留着、退避重试，读到以后按原来的次序写，一条不丢', async () => {
    const okx = createInlineOkx(clientOrderIdOf)
    okx.failDirectory(20)
    const s = await open(okx, false)
    await until(() => s.manager.status().link === 'live', '通道连上')
    for (let index = 0; index < 101; index += 1) okx.balance(2000 + index)
    for (let index = 0; index < 30; index += 1) okx.trade(index % 3 ? 'buy' : 'sell')
    await settle(okx, s)
    expect(okx.directoryReads()).toBe(21)
    expect(position(s)).toBe(okx.position())
    expect([...s.records.trades.values()].map((trade) => trade.execId)).toEqual(
      Array.from({ length: 30 }, (_, index) => `T${index + 1}`),
    )
    expect([...s.records.accounts.values()][0]!.venue?.balances?.equityUsd).toBe('2100')
  })

  it('一直读不到：排到上限就标成没连上，不再涨；读到以后重新对账', async () => {
    const okx = createInlineOkx(clientOrderIdOf)
    okx.failDirectory(Number.POSITIVE_INFINITY)
    const s = await open(okx, false)
    await until(() => s.manager.status().link === 'live', '通道连上')
    for (let index = 0; index < 5100; index += 1) okx.balance(index)
    expect(s.manager.status().link).toBe('failed')
    expect(s.manager.capabilities().account.ok).toBe(false)
    okx.trade('buy')
    // 目录还读不到：重试多少次都不装作连上了
    const before = okx.directoryReads()
    await until(() => okx.directoryReads() > before + 3, '接着重试')
    expect(s.manager.status().link).toBe('failed')
    okx.failDirectory(0)
    await settle(okx, s)
    expect(s.manager.status().link).toBe('live')
    expect(linked(s)()).toBe(true)
    expect(position(s)).toBe(1)
  })
})

describe('目录一直读不到，交易所上又有很多成交', () => {
  /** 建过账的账户重启后读不到目录，来 501 笔买入和 4100 次余额更新。 */
  async function flooded() {
    const okx = createInlineOkx(clientOrderIdOf)
    await open(okx)
    service!.close()
    okx.failDirectory(Number.POSITIVE_INFINITY)
    const s = await open(okx, false)
    await until(() => s.manager.status().link === 'live', '通道连上')
    for (let index = 0; index < 501; index += 1) okx.trade('buy')
    for (let index = 0; index < 4100; index += 1) okx.balance(index)
    return { okx, s }
  }
  const whole = async (okx: InlineOkx, s: InlineService) => {
    await until(linked(s), '重新连上')
    await settle(okx, s)
    expect(await s.booked()).toBe(501)
    const result = await s.request('risk.estop')
    expect(result).toMatchObject({ positions: [{ qty: '501' }] })
    expect(result.okxUnconfirmed).toBeUndefined()
    expect(okx.position()).toBe(501)
  }

  it('超限作废以后重新对账：501 手补齐，补齐以前急停、仓位照交易所报的', async () => {
    const { okx, s } = await flooded()
    await idle()
    expect(linked(s)()).toBe(false)
    // 面值没读到，换不成币：写张数
    expect(await s.request('risk.estop')).toMatchObject({ positions: [{ qty: '501', contracts: true }] })
    okx.failDirectory(0)
    await whole(okx, s)
  })

  it('目录没恢复就关服务：再开以后写着没核全，补齐 501 手才算核全', async () => {
    const { okx } = await flooded()
    service!.close()
    const s = await open(okx, false)
    expect(await s.request('risk.estop')).toMatchObject({ positions: [{ qty: '501' }] })
    okx.failDirectory(0)
    await whole(okx, s)
  })
})

describe('成交核对跟队列接上（#1992）', () => {
  const account = (s: InlineService) => [...s.records.accounts.values()].find((item) => item.external)!
  const runs = (s: InlineService) => [...s.records.reconcileRuns.values()].sort((a, b) => a.at - b.at || a.rev - b.rev)

  it('「已核全到」跟这批成交同一次提交：落盘失败就不推进，写进去了才推进', async () => {
    const okx = createInlineOkx(clientOrderIdOf)
    const s = await open(okx)
    const before = account(s).venue!.checkedTo!
    s.link('down')
    for (let index = 0; index < 3; index += 1) okx.trade('buy')
    okx.pass(120_000)
    const run = StatementSync.prototype.run
    let broken = 0
    vi.spyOn(StatementSync.prototype, 'run').mockImplementation(function (this: StatementSync, ...args) {
      // 对账记录是这一次提交里的：写到它就坏，前面的成交、已核全时刻都要一起退回去
      if (args.some((value) => typeof value === 'string' && value.includes('"layer":"trades"'))) {
        broken += 1
        throw new Error('硬盘写不进去')
      }
      return run.apply(this, args)
    })
    s.link('up')
    await until(() => broken >= 2, '快照写了两次都失败')
    expect(await s.booked()).toBe(0)
    expect((await s.accountNow()).venue?.checkedTo).toBe(before)
    vi.restoreAllMocks()
    s.link('down')
    s.link('up')
    await settle(okx, s)
    await until(() => (account(s).venue?.checkedTo ?? 0) > before, '核全时刻推进')
    expect(await s.booked()).toBe(3)
  })

  it('积压超限作废过推送：成交接口还没给全的那一轮算没读全，不撤现货止损；读全了才算', async () => {
    const okx = createInlineOkx(clientOrderIdOf)
    const checked = account(await open(okx)).venue?.checkedTo
    expect(checked).toBeGreaterThan(0)
    service!.close()
    okx.failDirectory(Number.POSITIVE_INFINITY)
    const s = await open(okx, false)
    await until(() => s.manager.status().link === 'live', '通道连上')
    okx.trade('buy')
    okx.trade('sell')
    // 后面还有 600 笔，头两笔已经不在账户状态里了
    for (let index = 0; index < 600; index += 1) okx.trade(index % 2 ? 'sell' : 'buy')
    okx.hiddenFills.add('T1')
    for (let index = 0; index < 5000; index += 1) okx.balance(index)
    okx.failDirectory(0)
    await until(() => s.records.trades.size >= 600 && runs(s).at(-1)?.gaps !== undefined, '重新对账')
    // 有这种缺口，网关就不撤现货的止损（fill-audit.ts 的 spotFlatIsSure，okx-exits.test.ts 测它）
    expect(runs(s).at(-1)?.gaps).toContainEqual(
      expect.objectContaining({ kind: 'unread', count: 1, fills: [`${INLINE_REF}:T1`] }),
    )
    expect((await s.accountNow()).venue?.checkedTo).toBe(checked)
    okx.hiddenFills.clear()
    await until(() => (account(s).venue?.checkedTo ?? 0) >= checked! && !runs(s).at(-1)?.gaps, '过一会儿自己读全了')
    expect(await s.booked()).toBe(602)
  })

  it('核对用的快照排在已经排队的回报后面：不会把排着的成交当成漏记补进去', async () => {
    const okx = createInlineOkx(clientOrderIdOf)
    const s = await open(okx)
    await congest(okx, s)
    const identity = identityOf('1', 'demo')
    const at = INLINE_T0
    const fills = Array.from({ length: 120 }, (_, index) => ({
      execId: `Q${index}`,
      exchangeOrderId: null,
      instrument: INLINE_REF,
      side: 'buy' as const,
      qty: '1',
      price: '100',
      time: at,
      fee: null,
      liquidity: null,
    }))
    for (const fill of fills) s.trading.reports.update(identity, { orders: [], fills: [fill], hedge: false })
    s.trading.reports.snapshot(identity, {
      orders: [],
      fills,
      positions: [{ instrument: INLINE_REF, qty: '121', avgPrice: '100' }],
      hedge: false,
      balances: null,
      at,
      audit: { from: at - 1, to: at, mark: at, edge: at - 1, endpoint: 'test', fills, gaps: [] },
    })
    const known = runs(s).length
    await until(() => runs(s).length > known, '核对过')
    // 快照要是抢在前面，这 120 笔就会当成它补上的
    expect(runs(s).at(-1)).toMatchObject({ added: 0, diffs: [], counts: { theirs: 120, matched: 120 } })
  })
})

// 复审 3 的五条：台账、队列、连接正好坏着的时候，急停和平仓照交易所当场报的办；没读全的先存盘。
describe('台账可能是错的时候', () => {
  const T1 = `${INLINE_REF}:T1`
  const account = (s: InlineService) => [...s.records.accounts.values()].find((item) => item.external)!
  const lastRun = (s: InlineService) =>
    [...s.records.reconcileRuns.values()].sort((a, b) => a.at - b.at || a.rev - b.rev).at(-1)
  const cancels = (okx: InlineOkx) => okx.events.filter((event) => event.startsWith('cancel ')).sort()
  /** 多仓 2 张，买入止损 2 张；卖出 4 张反手的成交没进台账。 */
  async function flipUnseen(lose: (okx: InlineOkx, s: InlineService) => Promise<void>) {
    const okx = createInlineOkx(clientOrderIdOf)
    const s = await open(okx)
    okx.trade('buy', 2)
    const stop = okx.place('buy', { ordType: 'stop', px: '70000', sz: '2' })
    await settle(okx, s)
    await lose(okx, s)
    expect(okx.position()).toBe(-2)
    const result = await s.request('risk.estop')
    expect(cancels(okx)).toEqual([])
    expect(okx.resting().map((order) => order.ordId)).toEqual([stop])
    expect(result).toMatchObject({ ok: true, positions: [{ qty: '-2' }], kept: [{ side: 'buy', qty: '2' }] })
    expect(result.okxUnconfirmed).toBeUndefined()
  }

  it('反手的成交连着两次没落盘：交易所是空仓 2 张，买入止损护着它，急停不撤', async () => {
    await flipUnseen(async (okx) => {
      breakWrites(/INTO ledger_trades/)
      okx.trade('sell', 4)
      await new Promise((resolve) => setTimeout(resolve, 60))
    })
  })

  it('反手的成交重连时缺 fillPx：一样不撤，核对写着没读全', async () => {
    await flipUnseen(async (okx, s) => {
      s.link('down')
      okx.trade('sell', 4)
      okx.rawFills().at(-1)!.fillPx = ''
      s.link('up')
      await until(linked(s), '连上')
      await until(() => lastRun(s)?.status === 'incomplete', '核对过')
    })
  })

  it.each([1999, 2000])('重连时挂住成交接口，推入 OPEN1 再推 %i 次余额：急停撤掉它，再连台账也对', async (pushes) => {
    const okx = createInlineOkx(clientOrderIdOf)
    const s = await open(okx)
    const release = okx.holdReconnect()
    s.link('down')
    s.link('up')
    const open1 = okx.place('buy')
    okx.trade('buy')
    for (let index = 0; index < pushes; index += 1) okx.balance(index)
    const fills = okx.holdFills()
    release()
    await until(linked(s), '成交没读完也先连上')
    // 溢出时丢掉的那一笔，丢以前先存了盘
    if (pushes === 2000) await until(() => lastRun(s)?.gaps?.[0]?.fills?.includes(T1) === true, '记着没读回来的')
    expect(lastRun(s)).toMatchObject({ status: 'incomplete', gaps: [{ kind: 'unread' }] })
    const before = (await s.accountNow()).venue?.checkedTo
    await s.request('risk.estop')
    expect(cancels(okx)).toEqual([`cancel ${open1}`])
    fills()
    await settle(okx, s)
    await until(() => lastRun(s)?.status === 'ok', '读全了')
    expect((await s.accountNow()).venue!.checkedTo).toBeGreaterThanOrEqual(before!)
    s.link('down')
    s.link('up')
    await until(
      () => [...s.records.orders.values()].some((o) => o.exchangeOrderId === open1 && o.state === 'canceled'),
      '台账里撤掉了',
    )
  })

  it.each([
    ['超限以后再重启', true],
    ['不重启', false],
  ])('目录坏着买入 1 手、买卖 500 笔、T1 查不到、推 4100 次余额，%s：能平掉，核全时刻不越过 T1', async (_, restart) => {
    const okx = createInlineOkx(clientOrderIdOf)
    const checked = account(await open(okx)).venue!.checkedTo!
    service!.close()
    okx.failDirectory(Number.POSITIVE_INFINITY)
    let s = await open(okx, false)
    await until(() => s.manager.status().link === 'live', '通道连上')
    okx.pass(65_000)
    okx.trade('buy')
    for (let index = 0; index < 500; index += 1) okx.trade(index % 2 ? 'buy' : 'sell')
    okx.hiddenFills.add('T1')
    for (let index = 0; index < 4100; index += 1) okx.balance(index)
    if (restart) {
      s.close()
      okx.failDirectory(0)
      s = await open(okx, false)
    } else okx.failDirectory(0)
    await until(linked(s), '连上就能交易')
    await until(() => s.records.trades.size === 500, '读得到的都补上')
    expect(okx.position()).toBe(1)
    await until(() => lastRun(s)?.gaps?.some((gap) => gap.fills?.includes(T1)) === true, '记着 T1 没读回来')
    expect((await s.accountNow()).venue!.checkedTo).toBeLessThan(Number(okx.rawFills()[0]!.ts))
    expect((await s.accountNow()).venue!.checkedTo).toBeGreaterThanOrEqual(checked)
    expect(await s.request('risk.estop')).toMatchObject({ ok: true, positions: [{ qty: '1' }] })
    expect(await s.request('position.close', { account: account(s).id, instrument: INLINE_REF })).toMatchObject({
      ok: true,
    })
    expect(okx.position()).toBe(0)
    okx.hiddenFills.clear()
    s.link('down')
    s.link('up')
    await until(() => s.records.trades.size === okx.fills() && lastRun(s)?.status === 'ok', '读回来了')
    expect(position(s)).toBe(0)
  })

  it('断线时成交 16501 笔：连上以后接着读到底，一笔不少', async () => {
    const okx = createInlineOkx(clientOrderIdOf)
    const s = await open(okx)
    s.link('down')
    for (let index = 0; index < 16_501; index += 1) okx.trade(index % 2 ? 'sell' : 'buy')
    s.link('up')
    await until(linked(s), '先连上')
    await until(() => lastRun(s)?.status === 'ok' && s.records.trades.size === 16_501, '读到底', 60_000)
    expect(position(s)).toBe(1)
  }, 90_000)

  it('成交接口一直失败：照样连上、能平仓、急停撤得掉；恢复以后补齐', async () => {
    const okx = createInlineOkx(clientOrderIdOf)
    const s = await open(okx)
    okx.trade('buy', 2)
    const buy = okx.place('buy')
    await settle(okx, s)
    okx.failFills(Number.POSITIVE_INFINITY)
    s.link('down')
    s.link('up')
    await until(linked(s), '连上')
    expect(await s.request('position.close', { account: account(s).id, instrument: INLINE_REF })).toMatchObject({
      ok: true,
    })
    expect(okx.position()).toBe(0)
    await s.request('risk.estop')
    expect(cancels(okx)).toEqual([`cancel ${buy}`])
    okx.failFills(0)
    await until(() => lastRun(s)?.status === 'ok', '恢复以后自己读全')
    expect(position(s)).toBe(0)
  })

  it.each(['推送断', '正在重连', '目录坏'])('%s：平仓直接发给交易所，平掉的是交易所报的数', async (trouble) => {
    const okx = createInlineOkx(clientOrderIdOf)
    let s = await open(okx)
    okx.trade('buy', 2)
    await settle(okx, s)
    if (trouble === '目录坏') {
      s.close()
      okx.failDirectory(Number.POSITIVE_INFINITY)
      s = await open(okx, false)
      await until(() => s.manager.status().link === 'live', '通道连上')
    } else {
      if (trouble === '正在重连') okx.holdReconnect()
      s.link('down')
      if (trouble === '正在重连') s.link('up')
    }
    okx.trade('buy')
    const id = [...s.records.accounts.values()].find((item) => item.external)!.id
    expect(await s.request('position.close', { account: id, instrument: INLINE_REF })).toMatchObject({ ok: true })
    expect(okx.position()).toBe(0)
  })

  it('仓位读不到：不猜，写明没能从 OKX 确认；急停退回台账，撤明确开仓的普通单、不动止损', async () => {
    const { okx, s, stop } = await stopBeforeFlip(null, 'buy')
    const buy = okx.place('buy')
    await settle(okx, s)
    okx.failReads(true)
    const [result, closed] = await Promise.all([
      s.request('risk.estop'),
      s.request('position.close', { account: account(s).id, instrument: INLINE_REF }),
    ])
    expect(result).toMatchObject({ ok: true, okxUnconfirmed: true })
    expect(cancels(okx)).toEqual([`cancel ${buy}`])
    expect(okx.resting().map((order) => order.ordId)).toEqual([stop])
    expect(closed).toMatchObject({ ok: false, message: { id: 'service.trading.okxNotConfirmed' } })
  }, 20_000)
})

// 现货交易所只有余额，分不出哪些是在这里买的：成交没核全时不替人猜要卖多少。
describe('现货平仓', () => {
  const account = (s: InlineService) => [...s.records.accounts.values()].find((item) => item.external)!.id
  const sold = (okx: InlineOkx) => okx.events.filter((event) => event.startsWith('submit '))
  const close = (s: InlineService) => s.request('position.close', { account: account(s), instrument: INLINE_SPOT_REF })
  const unread = async (okx: InlineOkx, s: InlineService) => {
    okx.failFills(Number.POSITIVE_INFINITY)
    s.link('down')
    s.link('up')
    await until(linked(s), '连上')
  }

  it.each(['连着', '推送断'])(
    '台账没仓位、成交没核全（%s）：一张不发，说可用多少；自己填数量照样卖得掉',
    async (link) => {
      const okx = createInlineOkx(clientOrderIdOf)
      okx.coins.total = 7
      const s = await open(okx)
      await unread(okx, s)
      if (link === '推送断') s.link('down')
      const closed = await close(s)
      expect(closed).toMatchObject({
        ok: false,
        message: { id: 'service.trading.spotUnknown', values: { qty: '7', ccy: 'ETH' } },
      })
      const flat = await s.request('position.flatten', {
        targets: [{ accountId: account(s), instrument: INLINE_SPOT_REF }],
      })
      expect(flat).toMatchObject({ ok: false, legs: [{ ok: false, message: { id: 'service.trading.spotUnknown' } }] })
      expect(sold(okx)).toEqual([])
      if (link === '推送断') return
      const request = { account: account(s), instrument: INLINE_SPOT_REF, side: 'sell', type: 'market', qty: '3' }
      expect(await s.request('order.place', { request })).toMatchObject({ ok: true })
      expect(sold(okx).at(-1)).toBe(`submit ${INLINE_SPOT} sell 3`)
      expect(okx.coins.total).toBe(4)
    },
  )

  it.each([
    ['连着', 10, 0, 2, 8],
    ['推送断', 10, 0, 2, 8],
    ['推送断', 10, 9, 1, 9],
  ])('台账 2、没核全（%s）：交易所一共 %i、占着 %i，卖 %i，写明还剩 %i', async (link, total, frozen, sells, left) => {
    const okx = createInlineOkx(clientOrderIdOf)
    const s = await open(okx)
    okx.tradeSpot('buy', 2)
    await settle(okx, s)
    Object.assign(okx.coins, { total, frozen })
    await unread(okx, s)
    if (link === '推送断') s.link('down')
    const closed = await close(s)
    expect(sold(okx)).toEqual([`submit ${INLINE_SPOT} sell ${sells}`])
    expect(closed).toMatchObject({
      ok: true,
      notice: { id: 'service.trading.spotLeft', values: { sold: String(sells), left: String(left), ccy: 'ETH' } },
    })
  })

  it('核全了：按台账平，没有附加的话；台账没有就是没有仓位', async () => {
    const okx = createInlineOkx(clientOrderIdOf)
    okx.coins.total = 8
    const s = await open(okx)
    okx.tradeSpot('buy', 2)
    await settle(okx, s)
    const closed = await close(s)
    expect(closed).toMatchObject({ ok: true })
    expect(closed.notice).toBeUndefined()
    expect(sold(okx)).toEqual([`submit ${INLINE_SPOT} sell 2`])
    await settle(okx, s)
    expect(await close(s)).toMatchObject({ ok: false, message: { id: 'execution.position.none' } })
  })

  it('急停不卖现货', async () => {
    const okx = createInlineOkx(clientOrderIdOf)
    okx.coins.total = 5
    const s = await open(okx)
    await unread(okx, s)
    expect(await s.request('risk.estop')).toMatchObject({ ok: true })
    expect(sold(okx)).toEqual([])
  })
})

describe('急停：漏读一类、撤了止盈都要写明', () => {
  it.each(['move_order_stop', 'twap'])(
    '%s 没读到：等于没确认，点名写出来；读得到的照撤',
    async (kind) => {
      const okx = createInlineOkx(clientOrderIdOf)
      const s = await open(okx)
      const buy = okx.place('buy')
      await settle(okx, s)
      okx.algosDown.add(kind)
      const result = await s.request('risk.estop')
      expect(result).toMatchObject({ ok: true, okxUnconfirmed: true, okxUnread: [kind], canceled: [{ side: 'buy' }] })
      expect(okx.events.filter((event) => event.startsWith('cancel '))).toEqual([`cancel ${buy}`])
    },
    30_000,
  )

  it('没勾只减仓的止盈单照撤，逐张列出品种、方向、价、量，并标明是平仓方向的', async () => {
    const okx = createInlineOkx(clientOrderIdOf)
    const s = await open(okx)
    okx.trade('buy', 2)
    okx.place('sell', { px: '120', sz: '2' })
    okx.place('sell', { px: '130', sz: '1' })
    okx.place('buy', { px: '80' })
    await settle(okx, s)
    const result = await s.request('risk.estop')
    const rows = result.canceled as { side: string; price: string; closing?: boolean }[]
    expect(rows.filter((row) => row.closing).sort((a, b) => Number(a.price) - Number(b.price))).toMatchObject([
      { instrument: INLINE_REF, side: 'sell', price: '120', qty: '2' },
      { instrument: INLINE_REF, side: 'sell', price: '130', qty: '1' },
    ])
    expect(rows.filter((row) => !row.closing)).toMatchObject([{ side: 'buy', price: '80' }])
  })
})

describe('急停：发给 OKX 的撤单正好是会开仓、加仓的', () => {
  const troubles = ['推送正常', '推送断', '正在重连', '目录坏', '落盘坏', '队列积压 2000'] as const
  const holdings = ['多仓', '空仓', '刚反手', '空仓位'] as const
  it.each(troubles.flatMap((trouble) => holdings.map((held) => [trouble, held] as const)))(
    '%s × %s',
    async (trouble, held) => {
      const okx = createInlineOkx(clientOrderIdOf)
      let s = await open(okx)
      const stop = (side: 'buy' | 'sell', sz = '2') => okx.place(side, { ordType: 'stop', px: '100', sz })
      if (held === '多仓' || held === '刚反手') okx.trade('buy', 2)
      if (held === '空仓') okx.trade('sell', 2)
      const orders = {
        buyStop: stop('buy'),
        sellStop: stop('sell'),
        buy: okx.place('buy'),
        sell: okx.place('sell', { px: '110' }),
        other: okx.place('buy', { instId: INLINE_OTHER }),
      }
      await settle(okx, s)
      if (trouble === '推送断' || trouble === '正在重连') {
        if (trouble === '正在重连') okx.holdReconnect()
        s.link('down')
        if (trouble === '正在重连') s.link('up')
      } else if (trouble === '目录坏') {
        s.close()
        okx.failDirectory(Number.POSITIVE_INFINITY)
        s = await open(okx, false)
        await until(() => s.manager.status().link === 'live', '通道连上')
      } else if (trouble === '落盘坏') breakWrites(/./)
      else if (trouble === '队列积压 2000') {
        await congest(okx, s)
        okx.trade('sell')
        for (let index = 0; index < 2000; index += 1) okx.trade(index % 2 ? 'sell' : 'buy')
      }
      // 出事以后才有的：反手的成交、一张新挂的开仓单、一张只减仓的平仓单
      if (held === '刚反手') okx.trade('sell', 4)
      const fresh = okx.place('buy')
      const size = okx.position()
      const closing =
        size === 0 ? null : okx.place(size > 0 ? 'sell' : 'buy', { px: size > 0 ? '120' : '80', reduceOnly: 'true' })
      const result = await s.request('risk.estop')
      const guard = size === 0 ? null : size > 0 ? orders.sellStop : orders.buyStop
      const keep = [guard, closing].filter((id) => id !== null)
      const cancel = [...Object.values(orders), fresh].filter((id) => !keep.includes(id))
      expect(okx.events.filter((event) => event.startsWith('cancel ')).sort()).toEqual(
        cancel.map((id) => `cancel ${id}`).sort(),
      )
      expect(
        okx
          .resting()
          .map((order) => order.ordId)
          .sort(),
      ).toEqual(keep.sort())
      expect(result).toMatchObject({ ok: true, failed: [] })
      expect(result.okxUnconfirmed).toBeUndefined()
      expect((result.positions as { qty: string }[]).map((row) => Number(row.qty))).toEqual(size === 0 ? [] : [size])
      expect(result.kept as unknown[]).toHaveLength(keep.length)
      expect(await s.request('lock.set', { locked: true })).toBeDefined()
    },
  )
})

describe('随便穿插', () => {
  type Step =
    | { kind: 'trade' | 'rest' | 'partial'; side: 'buy' | 'sell'; size: number }
    | { kind: 'estop' | 'close' | 'restart' | 'pause' | 'balance' | 'stop' | 'flip' | 'broken' | 'dark' }
  function script(seed: number): Step[] {
    let state = seed
    const random = () => {
      state = (state * 1_103_515_245 + 12_345) % 2_147_483_648
      return state / 2_147_483_648
    }
    return Array.from({ length: 160 }, (): Step => {
      const roll = random()
      const side = random() < 0.6 ? 'buy' : 'sell'
      const size = 1 + Math.floor(random() * 3)
      if (roll < 0.55) return { kind: 'trade', side, size }
      if (roll < 0.7) return { kind: 'rest', side, size }
      if (roll < 0.78) return { kind: 'partial', side, size: size + 1 }
      if (roll < 0.84) return { kind: 'balance' }
      if (roll < 0.88) return { kind: 'estop' }
      if (roll < 0.93) return { kind: 'close' }
      if (roll < 0.94) return { kind: 'restart' }
      if (roll < 0.95) return { kind: 'dark' }
      if (roll < 0.96) return { kind: 'broken' }
      if (roll < 0.975) return { kind: 'stop' }
      if (roll < 0.99) return { kind: 'flip' }
      return { kind: 'pause' }
    })
  }

  /** faults：积压、落盘偶尔失败一次、重启后读不到目录；不带就是每一步都等它写完。 */
  async function play(steps: readonly Step[], faults: boolean) {
    const okx = createInlineOkx(clientOrderIdOf)
    let s = await open(okx)
    let failures = 0
    let diskDown = false
    /** 急停以后：限价开仓单都撤了；止损护着现在这个仓位的都在，会加仓的都撤了。 */
    const estop = async (index: number) => {
      const before = okx.resting().filter((order) => order.ordType === 'stop' && Number(order.cTime) > okx.flatAt())
      const { kept } = (await s.request('risk.estop')) as unknown as { kept: { id: string }[] }
      // 反方向的挂单还没确认撤掉时，说不准的止损留着，但要在清单里点名
      const named = new Set(kept.map((order) => s.records.orders.get(order.id)?.exchangeOrderId))
      const held = okx.position()
      const closes = (order: { side: string }) => held !== 0 && (order.side === 'sell') === held > 0
      const adds = okx
        .opening()
        .filter((order) => order.ordType !== 'stop' || !(closes(order) || named.has(order.ordId)))
      const after = okx.resting().filter((order) => order.ordType === 'stop' && closes(order))
      const alive = new Set(after.map((order) => order.ordId))
      expect(adds, `第 ${index} 步急停以后还有开仓单`).toEqual([])
      expect(
        before.filter((order) => closes(order) && !alive.has(order.ordId)),
        `第 ${index} 步急停撤了护着仓位的止损`,
      ).toEqual([])
      await s.request('lock.set', { locked: false })
    }
    if (faults) {
      const run = StatementSync.prototype.run
      let writes = 0
      vi.spyOn(StatementSync.prototype, 'run').mockImplementation(function (this: StatementSync, ...args) {
        if (/INTO ledger_(trades|orders)/.test(this.sourceSQL) && (diskDown || (writes += 1) % 101 === 0)) {
          failures += 1
          throw new Error('硬盘写不进去')
        }
        return run.apply(this, args as never)
      })
    }
    for (const [index, step] of steps.entries()) {
      if (step.kind === 'trade') okx.trade(step.side, step.size)
      else if (step.kind === 'rest') okx.place(step.side, { sz: String(step.size) })
      else if (step.kind === 'partial') okx.fill(okx.place(step.side, { sz: String(step.size) }), 1)
      else if (step.kind === 'balance') okx.balance(1000 + index)
      else if (step.kind === 'pause') await settle(okx, s)
      else if (step.kind === 'restart') {
        s.close()
        okx.failDirectory(faults ? 5 : 0)
        s = await open(okx, !faults)
        // 目录没读到以前也有推送进来
        if (faults) await until(() => s.manager.status().link === 'live', '通道连上')
      } else if (step.kind === 'dark') {
        // 目录一直没读到就关服务，那段时间有成交
        s.close()
        okx.failDirectory(faults ? Number.POSITIVE_INFINITY : 0)
        s = await open(okx, !faults)
        await until(() => s.manager.status().link === 'live', '通道连上')
        for (let count = 0; count < 3; count += 1) okx.trade('buy')
        if (!faults) await settle(okx, s)
        s.close()
        okx.failDirectory(0)
        s = await open(okx)
      } else if (step.kind === 'broken') {
        // 落盘连着失败时急停：看不到的单要写明；硬盘好了以后重连补上
        await until(linked(s), '连上')
        okx.place('buy')
        if (faults) {
          diskDown = true
          const result = await s.request('risk.estop')
          diskDown = false
          expect(result.ok).toBe(true)
          expect(
            okx.opening().filter((order) => order.ordType === 'limit'),
            `第 ${index} 步落盘坏着，还有开仓单`,
          ).toEqual([])
        } else await settle(okx, s)
        s.link('down')
        s.link('up')
        await until(linked(s), '重新连上')
        await estop(index)
      } else if (step.kind === 'stop') {
        await until(linked(s), '连上')
        const account = [...s.records.accounts.keys()][0]
        const side = okx.position() > 0 ? 'sell' : 'buy'
        const request = { account, instrument: INLINE_REF, side, type: 'stop', qty: '1', stopPrice: '110' }
        if ((await s.request('order.place', { request })).code === 'ledger') await s.request('order.place', { request })
      } else if (step.kind === 'flip') {
        // 反手成交刚到就急停
        await until(linked(s), '连上')
        const held = okx.position()
        if (held !== 0) okx.trade(held > 0 ? 'sell' : 'buy', Math.abs(held) * 2)
        await estop(index)
      } else {
        // 目录读不到的时候张数换不成数量，急停也没法知道：等它读到
        await until(linked(s), '连上')
        const account = [...s.records.accounts.keys()][0]
        if (step.kind === 'close') {
          const close = () => s.request('position.close', { account, instrument: INLINE_REF })
          // 平仓单自己没落盘：没有发出去，人看到提示再点一次
          if ((await close()).code === 'ledger') await close()
        } else {
          await estop(index)
        }
      }
      if (faults) s.slowWatch(index % 9 === 0 ? 35 : 0)
      else await settle(okx, s)
    }
    s.slowWatch(0)
    await settle(okx, s)
    vi.restoreAllMocks()
    // 委托号是随机的：换成交易所的委托号再比
    const exchangeId = new Map([...s.records.orders.values()].map((order) => [order.id, order.exchangeOrderId]))
    const result = {
      trades: [...s.records.trades.values()]
        .map((t) => ({
          execId: t.execId,
          side: t.side,
          qty: t.qty,
          price: t.price,
          fees: t.fees,
          order: exchangeId.get(t.orderId ?? ''),
        }))
        .sort((a, b) => Number(a.execId!.slice(1)) - Number(b.execId!.slice(1))),
      // 止损不比：仓位中途正好归零时，锁着和没锁着收不收它本来就不一样
      orders: [...s.records.orders.values()]
        .filter((o) => o.type !== 'stop')
        .map((o) => [o.exchangeOrderId, o.side, o.type, o.qty, o.price, o.state, o.filledQty, o.avgPrice])
        .sort((a, b) => Number(a[0]!.slice(1)) - Number(b[0]!.slice(1))),
      balance: [...s.records.accounts.values()][0]!.venue?.balances?.equityUsd,
      mismatch: [...s.records.accounts.values()][0]!.venue?.mismatch,
    }
    const exchange = { fills: okx.fills(), position: okx.position(), local: position(s) }
    s.close()
    service = null
    rmSync(path, { force: true })
    return { result, exchange, failures }
  }

  it.each([1, 122, 142])('种子 %i：最后的台账跟一步一步等着写的一样，急停以后没有开仓单', async (seed) => {
    const steps = script(seed)
    const busy = await play(steps, true)
    const calm = await play(steps, false)
    expect(busy.failures).toBeGreaterThan(0)
    expect(busy.exchange.local).toBe(busy.exchange.position)
    expect(busy.exchange).toEqual(calm.exchange)
    expect(busy.result).toEqual(calm.result)
  })
})
