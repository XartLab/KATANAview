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
  await until(() => okx.resting().every((order) => known().has(order.ordId)), '挂单都进台账')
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

  it('急停的次序：落锁停策略 → 撤别的品种已知的开仓单 → 写排着的 → 撤这个品种的；前两步不等积压', async () => {
    const okx = createInlineOkx(clientOrderIdOf)
    const s = await open(okx)
    const other = okx.place('buy', { instId: INLINE_OTHER })
    const same = okx.place('buy')
    await until(() => s.records.orders.size > 1, '挂单进台账')
    await congest(okx, s)
    for (let index = 0; index < 300; index += 1) okx.trade('buy')
    const fresh = okx.place('buy')
    const asked = s.request('risk.estop')
    for (let turn = 0; turn < 3; turn += 1) await Promise.resolve()
    // BTC 有还没入账的成交：它的单等清完队再判断
    expect(okx.events).toEqual(['engine.stop', `cancel ${other}`])
    expect(await s.booked()).toBeLessThan(okx.fills())
    const result = await asked
    expect(okx.events.slice(2).sort()).toEqual([`cancel ${fresh}`, `cancel ${same}`].sort())
    expect(okx.opening()).toEqual([])
    expect(result).toMatchObject({ ok: true, alreadyLocked: false, positions: [{ qty: '301' }], failed: [] })
    expect(result.okxUnsynced).toBeUndefined()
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

  it('挂单的回报连着两次都没写进台账：急停写明没同步，不许全空还说办妥；重连补上以后不再说', async () => {
    const okx = createInlineOkx(clientOrderIdOf)
    const s = await open(okx)
    breakWrites(/INTO ledger_orders/)
    okx.place('buy')
    const result = await s.request('risk.estop')
    expect(okx.opening()).toHaveLength(1)
    expect(result.okxUnsynced).toBe(true)
    vi.restoreAllMocks()
    s.link('down')
    s.link('up')
    await until(() => s.records.orders.size > 0, '补上')
    const again = await s.request('risk.estop')
    expect(okx.opening()).toEqual([])
    expect(again.okxUnsynced).toBeUndefined()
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

  it('每通知一次就又推来一笔：清队有上限，急停照样回来，写明没同步', async () => {
    const okx = createInlineOkx(clientOrderIdOf)
    const s = await open(okx)
    s.onWatch(() => okx.trade('buy'))
    okx.trade('buy')
    const result = await s.request('risk.estop')
    s.onWatch(null)
    expect(result).toMatchObject({ ok: true, okxUnsynced: true })
  }, 30_000)

  it('急停时 OKX 没同步（目录没读到、通道断着）：结果里说明，不算都办妥；同步了就不说', async () => {
    const okx = createInlineOkx(clientOrderIdOf)
    okx.failDirectory(Number.POSITIVE_INFINITY)
    const s = await open(okx, false)
    await until(() => s.manager.status().link === 'live', '通道连上')
    okx.trade('buy')
    expect((await s.request('risk.estop')).okxUnsynced).toBe(true)
    okx.failDirectory(0)
    await settle(okx, s)
    expect((await s.request('risk.estop')).okxUnsynced).toBeUndefined()
    s.link('down')
    expect((await s.request('risk.estop')).okxUnsynced).toBe(true)
  })

  it('急停的撤单发出去以后，排着的先停一会儿不写，不跟请求抢主线程', async () => {
    const okx = createInlineOkx(clientOrderIdOf)
    const s = await open(okx)
    okx.place('buy', { instId: INLINE_OTHER })
    await until(() => s.records.orders.size > 0, '挂单进台账')
    await congest(okx, s)
    for (let index = 0; index < 300; index += 1) okx.trade('buy')
    const asked = s.request('risk.estop')
    await Promise.resolve()
    expect(okx.events).toHaveLength(2)
    const before = await s.booked()
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(await s.booked()).toBe(before)
    await asked
    expect(await s.booked()).toBe(okx.fills())
  })

  // 急停先落锁、先撤已知的单，再清队（上面两条测它）；别的请求一律先清队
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
    // 一连上就是全的：没读全以前账户一直标着没连上
    expect(await s.booked()).toBe(501)
    const result = await s.request('risk.estop')
    expect(result).toMatchObject({ positions: [{ qty: '501' }] })
    expect(result.okxUnsynced).toBeUndefined()
    expect(okx.position()).toBe(501)
  }

  it('超限作废以后重新对账：501 手补齐，补齐以前急停写明没同步', async () => {
    const { okx, s } = await flooded()
    await idle()
    expect(linked(s)()).toBe(false)
    expect((await s.request('risk.estop')).okxUnsynced).toBe(true)
    okx.failDirectory(0)
    await whole(okx, s)
  })

  it('目录没恢复就关服务：再开以后先标着没同步，补齐 501 手才算连上', async () => {
    const { okx } = await flooded()
    service!.close()
    const s = await open(okx, false)
    expect((await s.request('risk.estop')).okxUnsynced).toBe(true)
    okx.failDirectory(0)
    await whole(okx, s)
  })
})

describe('成交核对跟队列接上（#1992）', () => {
  const account = (s: InlineService) => [...s.records.accounts.values()].find((item) => item.external)!
  const runs = (s: InlineService) => [...s.records.reconcileRuns.values()].sort((a, b) => a.at - b.at)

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
    await until(() => s.records.trades.size >= 600, '重新对账')
    // 有这种缺口，网关就不撤现货的止损（fill-audit.ts 的 spotFlatIsSure，okx-exits.test.ts 测它）
    expect(runs(s).at(-1)?.gaps).toContainEqual(expect.objectContaining({ kind: 'unreadable', count: 1 }))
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
      const closes = (order: { side: string }) => held === 0 || (order.side === 'sell') === held > 0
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
          if (result.ok && okx.opening().some((order) => order.ordType === 'limit'))
            expect(result.okxUnsynced, `第 ${index} 步没撤掉的单没写明`).toBe(true)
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
