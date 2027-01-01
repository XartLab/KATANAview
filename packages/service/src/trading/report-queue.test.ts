// SPDX-License-Identifier: AGPL-3.0-only
import { copyFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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
    expect(result.exchangeUnconfirmed).toBeUndefined()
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
    expect(result.exchangeUnconfirmed).toBeUndefined()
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
  }, 90_000)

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
    // 一标成断开就核对：那一刻之前到的成交都该写完了。
    await until(() => !linked(s)(), '标成断开')
    expect(position(s)).toBe(okx.position())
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
    // 上限 10 秒：retryMs 要是没传下去会改走指数退避，实测要 15 秒，这里得先红
    await until(() => okx.directoryReads() > before + 3, '接着重试', 10_000)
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
    expect(result.exchangeUnconfirmed).toBeUndefined()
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
      expect.objectContaining({ kind: 'unread', count: 1, fills: expect.arrayContaining([`${INLINE_REF}:T1`]) }),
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
    expect(result.exchangeUnconfirmed).toBeUndefined()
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
    await until(() => lastRun(s)?.status === 'incomplete', '连上就写着没核全')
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
    await until(
      () => lastRun(s)?.gaps?.some((gap) => gap.kind === 'unread' && gap.count === 1) === true,
      '记着 T1 没读回来',
    )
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
    expect(result).toMatchObject({ ok: true, exchangeUnconfirmed: true })
    expect(cancels(okx)).toEqual([`cancel ${buy}`])
    expect(okx.resting().map((order) => order.ordId)).toEqual([stop])
    expect(closed).toMatchObject({ ok: false, message: { id: 'service.trading.okxNotConfirmed' } })
  }, 90_000)
})

/** 进程一下子没了：没有关闭流程，盘上是什么就是什么。 */
let copies = 0
function kill(s: InlineService) {
  const next = join(dir, `killed-${(copies += 1)}.db`)
  for (const tail of ['', '-wal']) if (existsSync(path + tail)) copyFileSync(path + tail, next + tail)
  s.close()
  service = null
  path = next
}
const lastRunOf = (s: InlineService) =>
  [...s.records.reconcileRuns.values()].sort((a, b) => a.at - b.at || a.rev - b.rev).at(-1)
const ledgerAccount = (s: InlineService) => [...s.records.accounts.values()].find((item) => item.external)!.id
const relink = (s: InlineService) => {
  s.link('down')
  s.link('up')
}

// 一份仓位 = 品种 + 全仓还是逐仓 + 方向腿
describe('全仓和逐仓并存', () => {
  const setup = async (cross: number, isolated: number) => {
    const okx = createInlineOkx(clientOrderIdOf)
    const s = await open(okx)
    const trade = (size: number, tdMode: string) => {
      if (size !== 0)
        okx.fill(okx.place(size > 0 ? 'buy' : 'sell', { sz: String(Math.abs(size)), tdMode }), Math.abs(size))
    }
    trade(cross, 'cross')
    trade(isolated, 'isolated')
    await settle(okx, s)
    return { okx, s, target: { account: ledgerAccount(s), instrument: INLINE_REF } }
  }

  it('全仓多 2、逐仓空 1：逐仓的买入止损是护仓的，急停不撤；同样的单押在全仓就是加仓，撤掉', async () => {
    const { okx, s } = await setup(2, -1)
    const guard = okx.place('buy', { ordType: 'stop', px: '110', tdMode: 'isolated', reduceOnly: '' })
    const adds = okx.place('buy', { ordType: 'stop', px: '110', tdMode: 'cross', reduceOnly: '' })
    const result = await s.request('risk.estop')
    expect(okx.events.filter((event) => event.startsWith('cancel '))).toEqual([`cancel ${adds}`])
    expect(okx.resting().map((order) => order.ordId)).toEqual([guard])
    expect(result).toMatchObject({
      kept: [{ marginMode: 'isolated' }],
      positions: [
        { qty: '2', marginMode: 'cross' },
        { qty: '-1', marginMode: 'isolated' },
      ],
    })
  })

  it.each([
    ['连着', 2, 3],
    ['推送断', 2, 3],
    ['连着', 2, -2],
    ['推送断', 0, 3],
    ['连着', 0, 3],
  ])('%s，全仓 %i、逐仓 %i：全部平仓把每一份都平掉', async (link, cross, isolated) => {
    const { okx, s, target } = await setup(cross, isolated)
    if (link === '推送断') s.link('down')
    const targets = [{ accountId: target.account, instrument: INLINE_REF }]
    expect(await s.request('position.flatten', { targets })).toMatchObject({ ok: true })
    expect(okx.books).toEqual({ cross: 0, isolated: 0 })
  })

  it('一份平不掉不挡另一份，写明是哪一份', async () => {
    const { okx, s, target } = await setup(2, 3)
    s.link('down')
    okx.refuse.add('isolated')
    const result = await s.request('position.close', target)
    expect(okx.books).toEqual({ cross: 0, isolated: 3 })
    expect(result).toMatchObject({ ok: false, message: { id: 'execution.position.booksPartly', values: { done: 1 } } })
    expect(JSON.stringify(result.message)).toContain('execution.position.book.isolatedLong')
  })

  it('反手：每一份各反各的', async () => {
    const { okx, s, target } = await setup(2, -1)
    expect(await s.request('position.reverse', target)).toMatchObject({ ok: true })
    await until(() => okx.books.cross === -2 && okx.books.isolated === 1, `反完 ${JSON.stringify(okx.books)}`)
    await settle(okx, s)
    expect(position(s)).toBe(-1)
  })

  describe('平这一份先撤这一份的挂单', () => {
    const onlyCross = [{ mode: 'cross', leg: 'net', seen: '2' }]
    const withOrders = async () => {
      const t = await setup(2, -1)
      const adds = t.okx.place('buy', { px: '50', sz: '2', tdMode: 'cross' })
      const sells = t.okx.place('sell', { px: '120', sz: '1', tdMode: 'cross' })
      const stop = t.okx.place('sell', { ordType: 'stop', px: '80', sz: '2', tdMode: 'cross', reduceOnly: 'true' })
      const other = t.okx.place('sell', { px: '130', sz: '1', tdMode: 'isolated' })
      const otherStop = t.okx.place('buy', { ordType: 'stop', px: '110', tdMode: 'isolated', reduceOnly: 'true' })
      await until(() => t.s.records.orders.size >= 7, '挂单进了台账')
      return { ...t, adds, sells, stop, other, otherStop }
    }

    it.each([
      ['连着', 'position.close', 'submit BTC-USDT-SWAP sell 2', 0],
      ['推送断', 'position.close', 'submit BTC-USDT-SWAP sell 2', 0],
      ['连着', 'position.reverse', 'submit BTC-USDT-SWAP sell 2', -2],
    ])('%s，%s：开仓单先撤干净再发平仓单，止损等平掉了再撤，另一份的不碰', async (link, op, submit, after) => {
      const t = await withOrders()
      if (link === '推送断') t.s.link('down')
      expect(await t.s.request(op, { ...t.target, books: onlyCross })).toMatchObject({ ok: true })
      await until(() => t.okx.books.cross === after, `仓位 ${JSON.stringify(t.okx.books)}`)
      await until(() => t.okx.resting().length === 2, '这一份的撤干净')
      const { events } = t.okx
      expect(events.slice(0, 3)).toEqual([`cancel ${t.adds}`, `cancel ${t.sells}`, submit])
      expect(new Set(events.filter((event) => event.startsWith('cancel ')))).toEqual(
        new Set([t.adds, t.sells, t.stop].map((id) => `cancel ${id}`)),
      )
      expect(events.filter((event) => event.startsWith('submit '))).toHaveLength(op === 'position.close' ? 1 : 2)
      expect(t.okx.resting().map((order) => order.ordId)).toEqual([t.other, t.otherStop])
      expect(t.okx.books.isolated).toBe(-1)
    })

    it('撤不掉的：平仓照样发，写明还有几张', async () => {
      const t = await withOrders()
      t.okx.stuck.add(t.adds)
      const result = await t.s.request('position.close', { ...t.target, books: onlyCross })
      expect(t.okx.books.cross).toBe(0)
      expect(result).toMatchObject({ ok: true, leftover: true })
      expect(JSON.stringify(result.message)).toContain('service.trading.openingLeft')
      expect(t.okx.resting().map((order) => order.ordId)).toEqual([t.adds, t.other, t.otherStop])
    }, 90_000)

    it('框开着的时候又挂了一张：不撤也不平，照新的重新确认', async () => {
      const t = await withOrders()
      const books = [{ ...onlyCross[0], orders: [t.adds, t.stop] }]
      const result = await t.s.request('position.close', { ...t.target, books })
      expect(result).toMatchObject({ ok: false, message: { id: 'service.trading.booksChanged' } })
      const asked = (result.ask as { books: { orders: { id: string }[] }[] }).books[0]!.orders.map(({ id }) => id)
      expect(new Set(asked)).toEqual(new Set([t.adds, t.sells, t.stop]))
      expect(t.okx.events).toEqual([])
    })

    it('撤的时候它抢先成交了：不照旧数发，重新问', async () => {
      const t = await withOrders()
      t.okx.fillsFirst.add(t.adds)
      const result = await t.s.request('position.close', { ...t.target, books: onlyCross })
      expect(result).toMatchObject({
        ok: false,
        message: { id: 'service.trading.booksChangedCleared' },
        ask: { books: [{ mode: 'cross', qty: '4' }] },
      })
      expect(t.okx.events.filter((event) => event.startsWith('submit '))).toEqual([])
    })

    it('只平一部分：一张都不撤', async () => {
      const t = await withOrders()
      const books = [{ ...onlyCross[0], qty: '1' }]
      expect(await t.s.request('position.close', { ...t.target, books })).toMatchObject({ ok: true })
      expect(t.okx.events).toEqual(['submit BTC-USDT-SWAP sell 1'])
    })
  })
})

describe('同一个品种一次只办一个', () => {
  it('反手平掉了、旧止损还没撤完时点平仓：等反手两步都有结果再平，最后没有仓位', async () => {
    const okx = createInlineOkx(clientOrderIdOf)
    const s = await open(okx)
    okx.trade('buy')
    await settle(okx, s)
    const target = { account: ledgerAccount(s), instrument: INLINE_REF }
    const stop = { ...target, side: 'sell', type: 'stop', qty: '1', stopPrice: '58000' }
    await s.request('order.place', { request: stop })
    // 平仓读仓位的那一刻正好是空仓，回话到的时候反手的开仓已经成交了
    okx.slowCancel(100)
    okx.positionDelays.push([0, 0], [40, 400])
    const [reversed, closed] = await Promise.all([
      s.request('position.reverse', target),
      s.request('position.close', target),
    ])
    expect([reversed.ok, closed.ok]).toEqual([true, true])
    await new Promise((resolve) => setTimeout(resolve, 800))
    await settle(okx, s)
    expect([okx.position(), position(s)]).toEqual([0, 0])
  })

  it('连点平仓：第二下说正在平，只发一张', async () => {
    const okx = createInlineOkx(clientOrderIdOf)
    const s = await open(okx)
    okx.trade('buy', 2)
    await settle(okx, s)
    const target = { account: ledgerAccount(s), instrument: INLINE_REF }
    const results = await Promise.all([s.request('position.close', target), s.request('position.close', target)])
    expect(results).toMatchObject([{ ok: true }, { ok: false, message: { id: 'service.trading.closing' } }])
    expect(okx.events).toHaveLength(1)
    expect(okx.position()).toBe(0)
  })

  it('现货：正在重连时连点两次全部平仓，一个币也不卖', async () => {
    const okx = createInlineOkx(clientOrderIdOf)
    okx.coins.total = 8
    const s = await open(okx)
    okx.tradeSpot('buy', 2)
    await settle(okx, s)
    okx.holdReconnect()
    relink(s)
    const targets = [{ accountId: ledgerAccount(s), instrument: INLINE_SPOT_REF }]
    for (let time = 0; time < 2; time += 1)
      expect(await s.request('position.flatten', { targets })).toMatchObject({ ok: false, legs: [{ skipped: true }] })
    expect(okx.events).toEqual([])
  })
})

// 连上就先写着「没核全」，核全了才擦
describe('没核全先写后擦', () => {
  /** T1 接口里查不到的时候不说核全，时刻不越过它；查到了自己补齐。 */
  async function neverSure(okx: InlineOkx, s: InlineService) {
    const t1 = Number(okx.rawFills()[0]!.ts)
    await until(linked(s), '连上')
    await until(() => lastRunOf(s)?.status === 'incomplete', '写着没核全')
    for (const from = performance.now(); performance.now() - from < 250;) {
      expect(lastRunOf(s)?.status).not.toBe('ok')
      expect((await s.accountNow()).venue!.checkedTo).toBeLessThan(t1)
      await idle()
    }
    okx.hiddenFills.clear()
    relink(s)
    await until(() => lastRunOf(s)?.status === 'ok', '补齐', 15_000)
    await settle(okx, s)
    expect(position(s)).toBe(okx.position())
  }

  it('重连途中推来 501 笔，成交接口漏了第一笔', async () => {
    const okx = createInlineOkx(clientOrderIdOf)
    const s = await open(okx)
    const release = okx.holdReconnect()
    relink(s)
    for (let index = 0; index < 501; index += 1) okx.trade(index % 2 ? 'sell' : 'buy')
    okx.hiddenFills.add('T1')
    okx.pass(65_000)
    release()
    await neverSure(okx, s)
  })

  it.each(['关服务', '杀进程'])('正在重连时买入 1 手就%s，65 秒后再开，成交接口漏了它', async (how) => {
    const okx = createInlineOkx(clientOrderIdOf)
    const s = await open(okx)
    const release = okx.holdReconnect()
    relink(s)
    okx.trade('buy')
    okx.hiddenFills.add('T1')
    if (how === '杀进程') kill(s)
    else s.close()
    release()
    okx.pass(65_000)
    await neverSure(okx, await open(okx))
  })

  it('标记写不进去就不算连好，写进去才连上；目录坏着买入 1 手、关掉再开，也不说核全', async () => {
    const okx = createInlineOkx(clientOrderIdOf)
    service = await open(okx)
    service.close()
    okx.failDirectory(Number.POSITIVE_INFINITY)
    const run = StatementSync.prototype.run
    let broken = true
    let refused = 0
    vi.spyOn(StatementSync.prototype, 'run').mockImplementation(function (this: StatementSync, ...args) {
      if (broken && /INTO ledger_reconcile/.test(this.sourceSQL)) {
        refused += 1
        throw new Error('盘满了')
      }
      return run.apply(this, args as never)
    })
    const s = await open(okx, false)
    await until(() => refused > 1, '写过')
    expect(s.manager.status().link).not.toBe('live')
    broken = false
    await until(() => s.manager.status().link === 'live', '连上')
    okx.trade('buy')
    okx.hiddenFills.add('T1')
    s.close()
    okx.failDirectory(0)
    okx.pass(65_000)
    await neverSure(okx, await open(okx))
  })

  // 每一步都可能正好断电；不管停在哪，再开都不会把没有的说成核全
  it.each([3, 7, 11, 19, 42, 77])(
    '种子 %i：两种保证金、反手途中平仓、连点平仓、随时杀进程',
    async (seed) => {
      let state = seed
      const random = () => (state = (state * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648
      const okx = createInlineOkx(clientOrderIdOf)
      let s = await open(okx)
      const side = () => (random() < 0.6 ? 'buy' : 'sell')
      /** 说核全到哪一刻，那以前的成交台账里就得都有。 */
      const honest = async (step: number) => {
        // 等它连上以后交出来的那一份：读台账是同一个时刻的
        const checkedTo = (await s.accountNow()).venue?.checkedTo ?? 0
        const have = await s.booked()
        const due = okx.rawFills().filter((fill) => Number(fill.ts) <= checkedTo)
        expect(have, `第 ${step} 步`).toBeGreaterThanOrEqual(due.length)
      }
      for (let step = 0; step < 70; step += 1) {
        const roll = random()
        const target = { account: ledgerAccount(s), instrument: INLINE_REF }
        if (roll < 0.45) {
          const size = 1 + Math.floor(random() * 3)
          const tdMode = random() < 0.5 ? 'cross' : 'isolated'
          okx.fill(okx.place(side(), { sz: String(size), tdMode }), size)
          if (random() < 0.3) okx.hiddenFills.add(`T${okx.fills()}`)
        } else if (roll < 0.55) okx.hiddenFills.clear()
        else if (roll < 0.62) okx.pass(40_000)
        else if (roll < 0.7) relink(s)
        else if (roll < 0.78) {
          const all = await Promise.all([1, 2, 3].map(() => s.request('position.close', target)))
          expect(all.filter((result) => result.ok).length, `第 ${step} 步`).toBeLessThanOrEqual(1)
          expect(okx.books, `第 ${step} 步`).toEqual({ cross: 0, isolated: 0 })
        } else if (roll < 0.86) {
          await Promise.all([s.request('position.reverse', target), s.request('position.close', target)])
          expect(okx.books, `第 ${step} 步`).toEqual({ cross: 0, isolated: 0 })
        } else {
          const release = random() < 0.5 ? okx.holdReconnect() : null
          if (release) {
            relink(s)
            okx.trade(side())
          }
          if (random() < 0.7) kill(s)
          else s.close()
          release?.()
          if (random() < 0.5) okx.pass(65_000)
          s = await open(okx)
        }
        await honest(step)
      }
      okx.hiddenFills.clear()
      okx.pass(65_000)
      relink(s)
      await until(() => lastRunOf(s)?.status === 'ok' && s.records.trades.size >= okx.fills(), '补齐', 20_000)
      const mine = [...s.records.trades.values()].map((trade) => [trade.execId, trade.side, trade.qty].join()).sort()
      expect(mine).toEqual(
        okx
          .rawFills()
          .map((fill) => [fill.tradeId, fill.side, fill.fillSz].join())
          .sort(),
      )
      expect(position(s)).toBe(okx.position())
    },
    90_000,
  )
})

// 人看到的数量带着发过来，发出去的就是那么多；存储坏着也照样平
describe('逐份平仓', () => {
  const setup = async (cross: number, isolated: number) => {
    const okx = createInlineOkx(clientOrderIdOf)
    const s = await open(okx)
    const hold = (size: number, tdMode: string) => {
      const order = { sz: String(Math.abs(size)), tdMode }
      if (size !== 0) okx.fill(okx.place(size > 0 ? 'buy' : 'sell', order), Math.abs(size))
    }
    hold(cross, 'cross')
    hold(isolated, 'isolated')
    await settle(okx, s)
    const books = () => account(s).venue?.positions ?? []
    await until(() => books().length === Number(cross !== 0) + Number(isolated !== 0), '逐份都写进来')
    return { okx, s, hold, books }
  }
  const account = (s: InlineService) => [...s.records.accounts.values()].find((item) => item.external)!
  const send = (
    s: InlineService,
    op: 'position.close' | 'position.reverse',
    books: readonly { mode: string; seen: string; qty?: string }[],
  ) =>
    s.request(op, {
      account: account(s).id,
      instrument: INLINE_REF,
      ref: account(s).external!.ref,
      books: books.map((book) => ({ leg: 'net', ...book })),
    })
  const isolatedLeg = (qty: string) => ({ instrument: INLINE_REF, mode: 'isolated', leg: 'net', qty })

  it('全仓多 2、逐仓空 2：净数是零，两份照样都在账户上；点哪份平哪份', async () => {
    const { okx, s, books } = await setup(2, -2)
    expect(books()).toMatchObject([{ mode: 'cross', qty: '2' }, isolatedLeg('-2')])
    expect(await send(s, 'position.close', [{ mode: 'isolated', seen: '-2' }])).toMatchObject({ ok: true })
    expect(okx.books).toEqual({ cross: 2, isolated: 0 })
    await until(() => books().length === 1, '平掉的那份没了')
  })

  it('只反手逐仓那一份：先平 1 再开 1，全仓不动', async () => {
    const { okx, s } = await setup(2, -1)
    expect(await send(s, 'position.reverse', [{ mode: 'isolated', seen: '-1' }])).toMatchObject({ ok: true })
    await until(() => okx.books.isolated === 1, '反过来了')
    expect(okx.books.cross).toBe(2)
    expect(okx.events).toEqual(['submit BTC-USDT-SWAP buy 1 isolated', 'submit BTC-USDT-SWAP buy 1 isolated'])
  })

  it('只有逐仓多 3、账户没存过保证金模式：平 1 张发的是逐仓单', async () => {
    const { okx, s } = await setup(0, 3)
    expect(await send(s, 'position.close', [{ mode: 'isolated', seen: '3', qty: '1' }])).toMatchObject({ ok: true })
    expect(okx.events).toEqual(['submit BTC-USDT-SWAP sell 1 isolated'])
    expect(okx.books.isolated).toBe(2)
  })

  it('看到的数量过时了：不发，带回现在的数', async () => {
    const { okx, s, hold } = await setup(2, 0)
    hold(1, 'cross')
    expect(await send(s, 'position.close', [{ mode: 'cross', seen: '2' }])).toMatchObject({
      ok: false,
      message: { id: 'service.trading.booksChanged' },
      ask: { kind: 'books', books: [{ mode: 'cross', leg: 'net', qty: '3' }] },
    })
    expect(okx.events).toEqual([])
  })

  it.each([
    ['写不进去', false],
    ['写不进去', true],
    ['提交不了', false],
    ['提交不了', true],
  ])('急停以后存储%s（部分平仓：%s）：永续照样平得掉，写明本机没记下来', async (how, part) => {
    const { okx, s } = await setup(3, 0)
    const run = StatementSync.prototype.run
    const exec = DatabaseSync.prototype.exec
    if (how === '写不进去')
      vi.spyOn(StatementSync.prototype, 'run').mockImplementation(function (this: StatementSync, ...args) {
        if (/^\s*(INSERT|UPDATE|DELETE|REPLACE)/i.test(this.sourceSQL)) throw new Error('盘满了')
        return run.apply(this, args as never)
      })
    else
      vi.spyOn(DatabaseSync.prototype, 'exec').mockImplementation(function (this: DatabaseSync, sql) {
        if (/^\s*COMMIT/i.test(sql)) throw new Error('盘满了')
        return exec.call(this, sql)
      })
    await s.request('risk.estop')
    const book = { mode: 'cross', seen: '3', ...(part ? { qty: '1' } : {}) }
    expect(await send(s, 'position.close', [book])).toMatchObject({
      ok: true,
      message: { id: 'service.trading.sentUnrecorded' },
    })
    expect(okx.position()).toBe(part ? 2 : 0)
    vi.restoreAllMocks()
    if (!part) return
    expect(await send(s, 'position.close', [{ mode: 'cross', seen: '2' }])).toMatchObject({ ok: true })
    expect(okx.position()).toBe(0)
  })

  it('一开始库就读不出来：照请求里交易所那边的编号平', async () => {
    const { okx, s } = await setup(2, 0)
    const { id, external } = account(s)
    s.close()
    writeFileSync(path, 'not a database at all, just text '.repeat(200))
    for (const tail of ['-wal', '-shm']) rmSync(path + tail, { force: true })
    const broken = await open(okx, false)
    const params = {
      account: id,
      instrument: INLINE_REF,
      ref: external!.ref,
      books: [{ mode: 'cross', leg: 'net', seen: '2' }],
    }
    await until(() => broken.manager.status().link === 'live', '通道连上')
    expect(await broken.request('position.close', params)).toMatchObject({
      ok: true,
      message: { id: 'service.trading.sentUnrecorded' },
    })
    expect(okx.position()).toBe(0)
  })
})

// 现货交易所只有余额，分不出哪些是在这里买的：成交没核全时不替人猜要卖多少。
describe('现货平仓', () => {
  const account = (s: InlineService) => [...s.records.accounts.values()].find((item) => item.external)!.id
  const sold = (okx: InlineOkx) => okx.events.filter((event) => event.startsWith('submit '))
  type Sale = { qty: string; booked: string; available: string; orders?: string[]; cancel?: boolean }
  const close = (s: InlineService, sale?: Sale) =>
    s.request('position.close', {
      account: account(s),
      instrument: INLINE_SPOT_REF,
      ...(sale ? { spot: { orders: [], cancel: true, ...sale } } : {}),
    })
  const flatten = (s: InlineService, ...instruments: string[]) =>
    s.request('position.flatten', {
      targets: instruments.map((instrument) => ({ accountId: account(s), instrument })),
    })
  const unread = async (okx: InlineOkx, s: InlineService) => {
    okx.failFills(Number.POSITIVE_INFINITY)
    s.link('down')
    s.link('up')
    await until(linked(s), '连上')
  }

  it.each([
    ['核全了', true],
    ['没核全', false],
  ])('%s：都先问要卖多少，写明记着买了 2、可用 7；确认了才卖，卖的就是确认的数', async (_, sure) => {
    const okx = createInlineOkx(clientOrderIdOf)
    okx.coins.total = 5
    const s = await open(okx)
    okx.tradeSpot('buy', 2)
    await settle(okx, s)
    if (!sure) await unread(okx, s)
    const asked = { kind: 'spot', ccy: 'ETH', booked: '2', available: '7', tied: '0', sure }
    expect(await close(s)).toMatchObject({ ok: false, ask: asked })
    expect(sold(okx)).toEqual([])
    expect(await close(s, { qty: '3', booked: '2', available: '7' })).toMatchObject({ ok: true })
    expect(sold(okx)).toEqual([`submit ${INLINE_SPOT} sell 3`])
    expect(okx.coins.total).toBe(4)
  })

  it('确认的工夫数变了：不卖，照新的再问；要卖的比可用的多也不卖', async () => {
    const okx = createInlineOkx(clientOrderIdOf)
    const s = await open(okx)
    okx.tradeSpot('buy', 2)
    await settle(okx, s)
    okx.coins.frozen = 1
    expect(await close(s, { qty: '2', booked: '2', available: '2' })).toMatchObject({
      ok: false,
      message: { id: 'service.trading.spotChanged' },
      ask: { available: '1' },
    })
    expect(await close(s, { qty: '2', booked: '2', available: '1' })).toMatchObject({
      message: { id: 'service.trading.spotTooMuch' },
    })
    expect(sold(okx)).toEqual([])
  })

  it('全部平仓：永续平掉，现货跳过，写明没动几个；反手不卖现货', async () => {
    const okx = createInlineOkx(clientOrderIdOf)
    const s = await open(okx)
    okx.tradeSpot('buy', 2)
    okx.trade('buy', 1)
    await settle(okx, s)
    const result = await flatten(s, INLINE_REF, INLINE_SPOT_REF)
    expect(result).toMatchObject({ ok: true, legs: [{ ok: true }, { ok: false, skipped: true }] })
    expect(JSON.stringify(result.message)).toContain('execution.position.spotUntouched')
    expect(await flatten(s, INLINE_SPOT_REF)).toMatchObject({ ok: false, legs: [{ skipped: true }] })
    const target = { account: account(s), instrument: INLINE_SPOT_REF }
    expect(await s.request('position.reverse', target)).toMatchObject({ ok: false })
    expect(sold(okx)).toEqual([`submit BTC-USDT-SWAP sell 1`])
  })

  it('接入前挂的卖单重连时成交、成交接口漏了它：怎么点都不自动卖原有的币', async () => {
    const okx = createInlineOkx(clientOrderIdOf)
    okx.coins.total = 8
    const old = okx.place('sell', { instId: INLINE_SPOT, sz: '2' })
    okx.pass(90_000)
    let s = await open(okx)
    okx.tradeSpot('buy', 2)
    await settle(okx, s)
    const release = okx.holdReconnect()
    relink(s)
    okx.fill(old, 2)
    okx.hiddenFills.add(`T${okx.fills()}`)
    s.close()
    release()
    okx.pass(65_000)
    s = await open(okx)
    await flatten(s, INLINE_SPOT_REF)
    await close(s)
    expect(sold(okx)).toEqual([])
    expect(okx.coins.total).toBe(8)
  })

  it('卖单成交了 1.999 和 0.001，漏了后一笔：不算核全，也不自动卖', async () => {
    const okx = createInlineOkx(clientOrderIdOf)
    okx.coins.total = 8
    let s = await open(okx)
    okx.tradeSpot('buy', 2)
    const sell = okx.place('sell', { instId: INLINE_SPOT, sz: '2' })
    await settle(okx, s)
    const release = okx.holdReconnect()
    relink(s)
    okx.fill(sell, 1.999)
    okx.fill(sell, 0.001)
    okx.hiddenFills.add(`T${okx.fills()}`)
    s.close()
    release()
    okx.pass(65_000)
    s = await open(okx)
    await until(() => s.records.trades.size === 2, '读得到的都补上')
    await until(() => (lastRunOf(s)?.gaps?.length ?? 0) > 0, '写着没核全')
    await flatten(s, INLINE_SPOT_REF)
    expect(sold(okx)).toEqual([])
  })

  describe('挂着的卖单', () => {
    const selling = async () => {
      const okx = createInlineOkx(clientOrderIdOf)
      okx.coins.total = 8
      const s = await open(okx)
      okx.tradeSpot('buy', 2)
      await settle(okx, s)
      const same = okx.place('sell', { instId: INLINE_SPOT, sz: '2', px: '3000' })
      const usdc = okx.place('sell', { instId: 'ETH-USDC', sz: '3', px: '3100' })
      await until(() => [...s.records.orders.values()].some((order) => order.exchangeOrderId === same), '挂单进台账')
      return { okx, s, same, usdc, orders: [same, usdc] }
    }

    it('都列出来，别处挂的标明；先撤再卖，卖一部分也不挂回', async () => {
      const { okx, s, orders } = await selling()
      expect(await close(s)).toMatchObject({
        ask: {
          booked: '2',
          available: '10',
          tied: '5',
          orders: [
            { id: orders[0], qty: '2', outside: true },
            { id: orders[1], qty: '3', outside: true, instrument: 'ETHUSDC.OKX' },
          ],
        },
      })
      expect(await close(s, { qty: '1', booked: '2', available: '10', orders })).toMatchObject({ ok: true })
      await until(() => sold(okx).length === 1, '卖出')
      expect(new Set(okx.events.slice(0, 2))).toEqual(new Set(orders.map((id) => `cancel ${id}`)))
      expect(okx.events.slice(2)).toEqual([`submit ${INLINE_SPOT} sell 1`])
      expect(okx.resting()).toEqual([])
      expect(okx.coins.total).toBe(9)
    })

    it('人选了不撤：一张不动，最多卖没占着的；挂单变了就重新问', async () => {
      const { okx, s, orders } = await selling()
      const sale = { qty: '6', booked: '2', available: '10', orders, cancel: false }
      expect(await close(s, sale)).toMatchObject({ message: { id: 'service.trading.spotTooMuch' } })
      expect(await close(s, { ...sale, qty: '1', orders: [orders[0]!] })).toMatchObject({
        message: { id: 'service.trading.spotChanged' },
      })
      expect(okx.events).toEqual([])
      expect(await close(s, { ...sale, qty: '1' })).toMatchObject({ ok: true })
      expect(okx.events).toEqual([`submit ${INLINE_SPOT} sell 1`])
      expect(okx.resting()).toHaveLength(2)
    })

    it('有一张撤不掉：不卖，免得两边都卖', async () => {
      const { okx, s, orders, usdc } = await selling()
      okx.stuck.add(usdc)
      const result = await close(s, { qty: '1', booked: '2', available: '10', orders })
      expect(result).toMatchObject({ ok: false, message: { id: 'service.trading.spotStuck' } })
      expect(sold(okx)).toEqual([])
    }, 90_000)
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
      expect(result).toMatchObject({
        ok: true,
        exchangeUnconfirmed: true,
        exchangeUnread: [kind],
        canceled: [{ side: 'buy' }],
      })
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
      expect(result.exchangeUnconfirmed).toBeUndefined()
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
          const close = async () => {
            for (;;) {
              const result = await s.request('position.close', { account, instrument: INLINE_REF })
              // 上一张平仓单的结果没落盘，要等重新报
              if ((result.message as { id?: string } | undefined)?.id !== 'service.trading.closing') return result
              await idle()
            }
          }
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
