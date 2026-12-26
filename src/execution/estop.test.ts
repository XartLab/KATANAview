// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  createEstopStore,
  enginePhase,
  ESTOP_KEY,
  estopAccounts,
  openItems,
  parseEstop,
  readAnswer,
  type EstopDone,
} from './estop'

const order = (account: string, id: string) => ({
  account,
  id,
  instrument: 'BTCUSDT-PERP.OKX',
  side: 'buy',
  type: 'limit',
  qty: '1',
  price: '100',
})
const position = { account: 'a', instrument: 'BTCUSDT-PERP.OKX', leg: 'net', qty: '1', avgPrice: '100' }
const done = (change: Partial<EstopDone> = {}): EstopDone => ({
  ok: true,
  at: 1000,
  alreadyLocked: false,
  engineRequested: false,
  canceled: [],
  requested: [],
  kept: [],
  failed: [],
  positions: [],
  ...change,
})
const memory = () => {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  }
}
/** 整条测试共用一份存储。 */
const once = () => {
  const storage = memory()
  return () => storage
}
const state = (value: 'working' | 'filled' | 'canceled', endedAt: number | null = null) => ({
  state: value,
  endedAt,
  exchangeOrderId: null,
})

describe('急停清单归类', () => {
  const result = done({
    canceled: [order('a', 'done')],
    kept: [order('a', 'stop')],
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
    expect(accounts[0]?.rows.map((row) => [row.order.id, row.fate])).toEqual([
      ['bad', 'failed'],
      ['sent', 'pending'],
      ['done', 'canceled'],
      ['stop', 'kept'],
    ])
    expect(accounts[0]?.rows[0]?.reason).toBe('断线')
  })

  it('台账没同步时不拿旧数当现在：待确认还是待确认，余仓不写现在的数量', () => {
    const [a] = estopAccounts({ ...result, failed: [] }, null)
    expect(a?.rows[0]).toMatchObject({ fate: 'pending', now: null })
    expect(a?.positions[0]?.now).toBeNull()
  })

  it('待确认的单后来有了结局就按结局归：撤掉了算已撤，成交了算撤前已成交；还挂着的不动', () => {
    const later = (value: ReturnType<typeof state>) =>
      estopAccounts(done({ requested: [order('a', 'sent')] }), { orders: new Map([['sent', value]]), positions: [] })[0]
    expect(later(state('canceled', 2000))).toMatchObject({ unsettled: 0, rows: [{ fate: 'canceled', at: 2000 }] })
    expect(later(state('filled', 2000))).toMatchObject({ unsettled: 0, rows: [{ fate: 'filled' }] })
    expect(later(state('working'))).toMatchObject({ unsettled: 1, rows: [{ fate: 'pending', at: 1000 }] })
  })

  it('余仓带着现在的数量：台账里没有这一腿了就是 0', () => {
    const now = (qty: string | null) =>
      estopAccounts(done({ positions: [position] }), {
        orders: new Map(),
        positions: qty === null ? [] : [{ accountId: 'a', instrument: position.instrument, leg: 'net', qty }],
      })[0]?.positions[0]?.now
    expect(now('0.4')).toBe('0.4')
    expect(now(null)).toBe('0')
  })
})

describe('没收到回复不当成停妥', () => {
  it('只有带清单的 ok 是已执行；断线、写到一半出错、空的 ok 都是未确认；没发出去是没有执行', () => {
    const no = (code: 'unknown' | 'ledger' | 'venue') => readAnswer({ ok: false, code, message: 'x' as never }).outcome
    expect(readAnswer(done()).outcome).toBe('done')
    expect(readAnswer({ ok: true }).outcome).toBe('unconfirmed')
    expect(no('unknown')).toBe('unconfirmed')
    expect(no('ledger')).toBe('unconfirmed')
    expect(no('venue')).toBe('refused')
  })

  it('等回复时是等待中，抛错或断线后是未确认，说不出还剩几项；上一次的清单留着但不算这一次的', async () => {
    const store = createEstopStore(once(), () => 5)
    let fail = (_: Error) => {}
    const running = store.run(() => new Promise((_, reject) => (fail = reject)))
    expect(store.get()).toMatchObject({ outcome: 'waiting', result: null })
    expect(openItems(store.get()!, [])).toBeNull()
    fail(new Error('断了'))
    await running
    expect(store.get()).toMatchObject({ outcome: 'unconfirmed', result: null })

    await store.run(async () => done())
    await store.run(async () => ({ ok: false, code: 'unknown', message: 'x' }) as never)
    expect(store.get()).toMatchObject({ outcome: 'unconfirmed', result: { at: 1000 } })
    expect(openItems(store.get()!, [])).toBeNull()
    expect(enginePhase(store.get()!)).toBe('unconfirmed')
  })

  it('引擎没回执、回执说没停都算没确认；急停之前的旧回执不收', async () => {
    const store = createEstopStore(once())
    await store.run(async () => done({ engineRequested: true }))
    const left = () => [enginePhase(store.get()!), openItems(store.get()!, [])]
    store.receipt({ at: 999, ok: true })
    expect(left()).toEqual(['waiting', 1])
    store.receipt({ at: 1001, ok: false, message: 'not connected' })
    expect(left()).toEqual(['failed', 1])
    store.receipt({ at: 3000, ok: true })
    expect(left()).toEqual(['failed', 1])
  })
})

describe('刷新后找回', () => {
  it('新开的页面从存储读回同一份清单和引擎回执', async () => {
    const storage = memory()
    const first = createEstopStore(() => storage)
    await first.run(async () => done({ engineRequested: true, canceled: [order('a', 'done')] }))
    first.receipt({ at: 1001, ok: true })
    const second = createEstopStore(() => storage)
    expect(second.get()).toEqual(first.get())
    expect(second.get()).toMatchObject({ outcome: 'done', receipt: { ok: true } })
  })

  it('等回复时刷新：读回来是未确认，不是还在等，更不是已执行', () => {
    const storage = memory()
    void createEstopStore(() => storage).run(() => new Promise(() => {}))
    expect(createEstopStore(() => storage).get()?.outcome).toBe('unconfirmed')
  })

  it('说是已执行却没有清单、读不懂的内容，都不当成已执行', () => {
    expect(parseEstop(JSON.stringify({ askedAt: 1, outcome: 'done', result: { ok: true } }))?.outcome).toBe(
      'unconfirmed',
    )
    expect(parseEstop('{')).toBeNull()
    const storage = memory()
    storage.setItem(ESTOP_KEY, 'null')
    expect(createEstopStore(() => storage).get()).toBeNull()
  })
})
