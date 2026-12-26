// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { OrderState } from '@katanaview/ledger'
import {
  createEstopStore,
  enginePhase,
  ESTOP_KEY,
  estopAccounts,
  openItems,
  parseEstop,
  readAnswer,
  type EstopDone,
  type EstopLive,
  type EstopReceipt,
} from './estop'

const order = (account: string, id: string, change = {}) => ({
  account,
  id,
  instrument: 'BTCUSDT-PERP.OKX',
  side: 'buy',
  type: 'limit',
  qty: '1',
  filledQty: '0',
  price: '100',
  state: 'working',
  ...change,
})
const stop = (id: string, change = {}) => ({
  ...order('a', id, { type: 'stop', side: 'sell', ...change }),
  reduceOnly: true,
})
const position = { account: 'a', instrument: 'BTCUSDT-PERP.OKX', leg: 'net', qty: '1', avgPrice: '100' }
const done = (change: Partial<EstopDone> = {}): EstopDone => ({
  ok: true,
  id: 'e1',
  at: 1000,
  alreadyLocked: false,
  engineRequested: false,
  canceled: [],
  closed: [],
  requested: [],
  kept: [],
  failed: [],
  positions: [],
  ...change,
})
/** 台账里的一张单。 */
const row = (listed: ReturnType<typeof order>, change: Partial<EstopLive['orders'][number]> = {}) =>
  ({
    ...listed,
    accountId: listed.account,
    endedAt: null,
    exchangeOrderId: null,
    ...change,
  }) as EstopLive['orders'][number]
const held = { ...position, accountId: 'a' }
const memory = () => {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  }
}
/** 一页；编号按 prefix1、prefix2 排。 */
const page = (storage = memory(), prefix = 'e', now = () => 5) => {
  let n = 0
  return createEstopStore(
    () => storage,
    now,
    () => `${prefix}${(n += 1)}`,
  )
}
const receipt = (change: Partial<EstopReceipt> = {}): EstopReceipt => ({
  at: 1001,
  ok: true,
  estopId: 'e1',
  stoppedAt: null,
  running: [],
  ...change,
})

describe('急停清单归类', () => {
  const result = done({
    canceled: [order('a', 'done', { state: 'canceled' })],
    kept: [stop('stop')],
    requested: [order('a', 'sent')],
    failed: [{ ...order('b', 'stuck'), reason: '场所拒了' }],
    positions: [position],
  })

  it('撤失败、待确认排最前，然后已撤、留着的止损；有没撤掉的账户在前', () => {
    const accounts = estopAccounts(
      { ...result, failed: [...result.failed, { ...order('a', 'bad'), reason: '断线' }] },
      null,
    )
    expect(accounts.map((item) => [item.account, item.unsettled])).toEqual([
      ['a', 2],
      ['b', 1],
    ])
    expect(accounts[0]?.rows.map((item) => [item.order.id, item.fate])).toEqual([
      ['bad', 'failed'],
      ['sent', 'pending'],
      ['done', 'canceled'],
      ['stop', 'kept'],
    ])
    expect(accounts[0]?.rows[0]?.reason).toBe('断线')
  })

  it('台账还没跟上这个账户：不拿它当现在，按急停时交易所报的写；跟上了的，交易所说撤了就是撤了', () => {
    const listed = done({
      canceled: [order('a', 'E1', { state: 'canceled' })],
      kept: [stop('S1')],
      positions: [position],
    })
    const live: EstopLive = { orders: [row(order('a', 'E1'))], positions: [] }
    const [behind] = estopAccounts(listed, { ...live, behind: new Set(['a']) })
    expect(behind!.rows.map((item) => item.fate)).toEqual(['canceled', 'kept'])
    expect(behind!.positions).toMatchObject([{ now: null, naked: false }])
    const [current] = estopAccounts(listed, live)
    expect(current!.rows[0]).toMatchObject({ fate: 'canceled' })
    expect(current!.positions).toMatchObject([{ now: '0' }])
  })

  it('台账没同步时不拿旧数当现在：待确认还是待确认，余仓不写现在的数量', () => {
    const [a] = estopAccounts({ ...result, failed: [] }, null)
    expect(a?.rows[0]).toMatchObject({ fate: 'pending', state: 'working' })
    expect(a?.positions[0]).toMatchObject({ now: null, naked: false })
  })

  it('待确认的单后来有了结局就按结局归：撤掉、成交、被拒各写各的；还挂着的不动', () => {
    const later = (state: OrderState, endedAt: number | null = null) =>
      estopAccounts(done({ requested: [order('a', 'sent')] }), {
        orders: [row(order('a', 'sent'), { state, endedAt })],
        positions: [],
      })[0]
    expect(later('canceled', 2000)).toMatchObject({ unsettled: 0, rows: [{ fate: 'canceled', at: 2000 }] })
    expect(later('filled', 2000)).toMatchObject({ unsettled: 0, rows: [{ fate: 'filled' }] })
    expect(later('rejected', 2000)).toMatchObject({ unsettled: 0, rows: [{ fate: 'rejected' }] })
    expect(later('working')).toMatchObject({ unsettled: 1, rows: [{ fate: 'pending', at: 1000 }] })
  })

  it('买 0.1 成交 0.04 后撤掉：带着成交多少；撤完后台账又补来的成交也算进去', () => {
    const partly = order('a', 'part', { qty: '0.1', filledQty: '0.04', state: 'canceled' })
    const rows = (live: EstopLive | null) => estopAccounts(done({ canceled: [partly] }), live)[0]?.rows
    expect(rows(null)).toMatchObject([{ fate: 'canceled', qty: '0.1', filledQty: '0.04' }])
    expect(rows({ orders: [row(partly, { state: 'canceled', filledQty: '0.05' })], positions: [] })).toMatchObject([
      { fate: 'canceled', filledQty: '0.05' },
    ])
  })

  it('余仓带着现在的数量：台账里没有这一腿了就是 0，也不再说它没有止损', () => {
    const now = (qty: string | null) =>
      estopAccounts(done({ positions: [position] }), {
        orders: [],
        positions: qty === null ? [] : [{ ...held, qty }],
      })[0]?.positions[0]
    expect(now('0.4')).toMatchObject({ now: '0.4', naked: true })
    expect(now(null)).toMatchObject({ now: '0', naked: false })
  })

  it('留着的止损后来没了、仓位还在：不再写留着，仓位标成没有止损，那个账户排最前', () => {
    const accounts = estopAccounts(result, {
      orders: [
        row(order('a', 'sent'), { state: 'canceled' }),
        row(stop('stop'), { state: 'canceled' }),
        row(order('b', 'stuck')),
      ],
      positions: [held],
    })
    expect(accounts.map((item) => item.account)).toEqual(['a', 'b'])
    expect(accounts[0]?.positions).toMatchObject([{ naked: true }])
    expect(accounts[0]?.rows.find((item) => item.order.id === 'stop')?.fate).toBe('gone')
    // 方向不对的止损护不住：空仓要的是买入止损
    const [short] = estopAccounts(done({ kept: [stop('stop')], positions: [{ ...position, qty: '-1' }] }), null)
    expect(short?.positions[0]?.naked).toBe(true)
  })

  it('留着的单不是只减仓：跟着现在的仓位写最多会反向多少，单独计数，不算没确认；只减仓的不写', () => {
    const loose = { ...stop('loose', { qty: '3' }), reduceOnly: false, reverse: '2' }
    const see = (qty: string | null, kept = loose) =>
      estopAccounts(done({ kept: [kept], positions: [position] }), {
        orders: [row(kept)],
        positions: qty === null ? [] : [{ ...held, qty }],
      })[0]
    expect(see('1')).toMatchObject({ unsettled: 0, reversible: 1, rows: [{ reduceOnly: false, reverse: '2' }] })
    expect(see('3')).toMatchObject({ reversible: 0, rows: [{ reduceOnly: false, reverse: null }] })
    expect(see(null)).toMatchObject({ reversible: 1, rows: [{ reverse: '3' }] })
    expect(see('1', { ...loose, reduceOnly: true })).toMatchObject({ reversible: 0, rows: [{ reverse: null }] })
    // 台账没同步：用急停那一刻服务算的
    expect(estopAccounts(done({ kept: [loose], positions: [position] }), null)[0]).toMatchObject({ reversible: 1 })
  })

  it('止损只护住一部分时写护住多少', () => {
    const [a] = estopAccounts(done({ kept: [stop('stop')], positions: [position] }), {
      orders: [row(stop('stop'), { qty: '0.4' })],
      positions: [held],
    })
    expect(a?.positions).toMatchObject([{ naked: false, covered: '0.4' }])
  })

  it('没成交的入场单带着的止损不算护着现有仓位', () => {
    const offline = done({ kept: [{ ...stop('leg'), idle: true as const }], positions: [position] })
    expect(estopAccounts(offline, null)[0]?.positions[0]?.naked).toBe(true)
    const [a] = estopAccounts(done({ requested: [order('a', 'sent')], kept: [stop('leg')], positions: [position] }), {
      orders: [row(order('a', 'sent')), row(stop('leg'), { parentId: 'sent' })],
      positions: [held],
    })
    expect(a?.positions[0]?.naked).toBe(true)
  })

  it('挂单零成交撤掉，解锁后另外开的仓不算急停路上成交的', () => {
    const [a] = estopAccounts(done({ requested: [order('a', 'sent')] }), {
      orders: [row(order('a', 'sent'), { state: 'canceled' })],
      positions: [held],
    })
    expect(a?.positions).toEqual([])
  })

  it('撤单路上又成交出来的仓位也列上；别的品种后来的仓位不算', () => {
    const [a] = estopAccounts(done({ requested: [order('a', 'sent')] }), {
      orders: [row(order('a', 'sent'), { state: 'filled', filledQty: '1' })],
      positions: [held, { ...held, instrument: 'ETHUSDT-PERP.OKX' }],
    })
    expect(a?.positions).toMatchObject([{ late: true, naked: true, position: { instrument: position.instrument } }])
  })
})

describe('没收到回复不当成停妥', () => {
  it('只有带这一次清单的 ok 是已执行；断线、写到一半出错、空的 ok、别一次的清单都是未确认；没发出去是没有执行', () => {
    const no = (code: 'unknown' | 'ledger' | 'venue') =>
      readAnswer({ ok: false, code, message: 'x' as never }, 'e1').outcome
    expect(readAnswer(done(), 'e1').outcome).toBe('done')
    expect(readAnswer(done(), 'e2').outcome).toBe('unconfirmed')
    expect(readAnswer({ ok: true }, 'e1').outcome).toBe('unconfirmed')
    expect(no('unknown')).toBe('unconfirmed')
    expect(no('ledger')).toBe('unconfirmed')
    expect(no('venue')).toBe('refused')
  })

  it('等回复时是等待中，抛错或断线后是未确认，说不出还剩几项；上一次的清单留着但不算这一次的', async () => {
    const store = page()
    let fail = (_: Error) => {}
    const running = store.run(() => new Promise((_, reject) => (fail = reject)))
    expect(store.get()).toMatchObject({ outcome: 'waiting', result: null })
    expect(openItems(store.get()!, [])).toBeNull()
    fail(new Error('断了'))
    await running
    expect(store.get()).toMatchObject({ outcome: 'unconfirmed', result: null })

    await store.run(async (id) => done({ id }))
    await store.run(async () => ({ ok: false, code: 'unknown', message: 'x' }) as never)
    expect(store.get()).toMatchObject({ outcome: 'unconfirmed', result: { id: 'e2' } })
    expect(openItems(store.get()!, [])).toBeNull()
    expect(enginePhase(store.get()!)).toBe('unconfirmed')
  })

  it('第一次的清单迟到，第二次已经断线：第二次仍是未确认，刷新后也是；清单只当上一次的留着', async () => {
    const storage = memory()
    const store = page(storage)
    let reply = (_: EstopDone) => {}
    const first = store.run(() => new Promise((resolve) => (reply = resolve)))
    await store.run(async () => ({ ok: false, code: 'unknown', message: 'x' }) as never)
    reply(done({ id: 'e1', at: 1010 }))
    await first
    expect(store.get()).toMatchObject({ id: 'e2', outcome: 'unconfirmed', result: { id: 'e1' } })
    expect(page(storage).get()?.outcome).toBe('unconfirmed')
  })

  it('两个标签页：别的页刚按过一次（通知还没到），这一页迟到的清单不盖它', async () => {
    const storage = memory()
    const [one, two] = [page(storage, 'one'), page(storage, 'two')]
    let reply = (_: EstopDone) => {}
    const first = one.run(() => new Promise((resolve) => (reply = resolve)))
    await two.run(async () => ({ ok: false, code: 'unknown', message: 'x' }) as never)
    reply(done({ id: 'one1' }))
    await first
    for (const store of [one, page(storage)])
      expect(store.get()).toMatchObject({ id: 'two1', outcome: 'unconfirmed', result: { id: 'one1' } })
  })

  it('存储写不进去：这一页照样记得这一次，不退回存储里更早的那份', async () => {
    const storage = memory()
    await page(storage, 'old').run(async (id) => done({ id }))
    const store = page(
      {
        ...storage,
        setItem: () => {
          throw new Error('满了')
        },
      },
      'new',
    )
    await store.run(async (id) => done({ id, at: 2000 }))
    expect(store.get()).toMatchObject({ id: 'new1', outcome: 'done', result: { at: 2000 } })
  })

  it('引擎：没回执、回执说没停、收到了却没看到停，都算没确认；别一次的回执不收；快照里停了才算停', async () => {
    const store = page()
    await store.run(async (id) => done({ id, engineRequested: true }))
    const left = () => [enginePhase(store.get()!), openItems(store.get()!, [])]
    store.receipt(receipt({ estopId: 'other', at: 9999, stoppedAt: 9999 }))
    store.receipt(receipt({ estopId: undefined, at: 9999, stoppedAt: 9999 }))
    expect(left()).toEqual(['waiting', 1])
    store.receipt(receipt({ ok: false, message: 'not connected' }))
    expect(left()).toEqual(['failed', 1])
    store.receipt(receipt({ running: ['trend-btc'] }))
    expect(left()).toEqual(['acked', 1])
    store.receipt(receipt({ stoppedAt: 1500 }))
    expect(left()).toEqual(['stopped', 0])
    store.receipt(receipt({ running: ['trend-btc'] }))
    expect(left()).toEqual(['acked', 1])
  })
})

describe('刷新后找回', () => {
  it('新开的页面从存储读回同一份清单和引擎回执', async () => {
    const storage = memory()
    const first = page(storage)
    await first.run(async (id) => done({ id, engineRequested: true, canceled: [order('a', 'done')] }))
    first.receipt(receipt({ stoppedAt: 1001 }))
    const second = page(storage)
    expect(second.get()).toEqual(first.get())
    expect(second.get()).toMatchObject({ outcome: 'done', receipt: { ok: true } })
  })

  it('等回复时刷新：读回来是未确认，不是还在等，更不是已执行', () => {
    const storage = memory()
    void page(storage).run(() => new Promise(() => {}))
    expect(page(storage).get()?.outcome).toBe('unconfirmed')
  })

  it('说是已执行却没有清单、清单是别一次的、读不懂的内容，都不当成已执行', () => {
    const read = (result: unknown) =>
      parseEstop(JSON.stringify({ id: 'e2', askedAt: 1, outcome: 'done', result }))?.outcome
    expect(read({ ok: true })).toBe('unconfirmed')
    expect(read(done({ id: 'e1' }))).toBe('unconfirmed')
    expect(read(done({ id: 'e2' }))).toBe('done')
    expect(parseEstop('{')).toBeNull()
    const storage = memory()
    storage.setItem(ESTOP_KEY, 'null')
    expect(page(storage).get()).toBeNull()
  })
})
