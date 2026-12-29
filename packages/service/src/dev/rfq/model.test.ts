// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import fc from 'fast-check'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { createManualClock } from '../manual-clock.ts'
import { parseJsonUnknown } from '../../safe-json.ts'
import { createRfqDesk, type RfqAction, type RfqDesk, type RfqEvent, type RfqOptions } from './model.ts'
import { openRfqDesk } from './store.ts'

const start = Date.UTC(2026, 11, 29)
const request = { type: 'request', symbol: 'BTC/USD', side: 'buy', qty: 2, providers: ['A', 'B'] } as const
const ask = { ...request, providers: [...request.providers] }
const folders: string[] = []
const desks: RfqDesk[] = []
afterEach(() => {
  for (const desk of desks.splice(0)) desk.close()
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function database() {
  const directory = mkdtempSync(join(tmpdir(), 'rfq-'))
  folders.push(directory)
  return {
    open(options: RfqOptions = {}) {
      const desk = openRfqDesk(directory, { now: () => start, ...options })
      desks.push(desk)
      return desk
    },
    inspect() {
      const db = new DatabaseSync(join(directory, 'rfq.sqlite'), { readOnly: true })
      try {
        return new Map(
          db
            .prepare('SELECT key,value FROM kv')
            .all()
            .map(({ key, value }) => [String(key), parseJsonUnknown(String(value))]),
        )
      } finally {
        db.close()
      }
    },
    directory,
  }
}

async function quoteB(desk: RfqDesk) {
  const r = (await desk.dispatch(ask)).requests.at(-1)!
  return { request: r.id, quote: r.quotes.find((q) => q.provider === 'B')!.id }
}

describe('隔离询价的双向报价与执行边界', () => {
  it.each([
    { symbol: 'BTC/USD', side: 'buy', qty: 2, lp: 'B', price: 100002 },
    { symbol: 'BTC/USD', side: 'sell', qty: 2, lp: 'A', price: 99998 },
    { symbol: 'ETH/USD', side: 'buy', qty: 0.25, lp: 'B', price: 3002 },
  ] as const)('$symbol $side 由最优报价入账，另一方不能被记为成交', async ({ symbol, side, qty, lp, price }) => {
    const db = database()
    const desk = db.open()
    const s = await desk.dispatch({ ...ask, symbol, side, qty })
    const r = s.requests[0]
    expect(r.quotes.map((q) => q.provider)).toEqual(['B', 'A'])
    expect(r.quotes.every((q) => q.bid < q.ask && q.qty === qty)).toBe(true)
    const target = { request: r.id, quote: r.quotes.find((q) => q.provider === lp)!.id }
    await expect(desk.dispatch({ type: 'execute', ...target })).rejects.toThrow('先选择')
    await expect(
      desk.dispatch({ type: 'select', request: r.id, quote: r.quotes.find((q) => q.provider !== lp)!.id }),
    ).rejects.toThrow('最优')
    await desk.dispatch({ type: 'select', ...target })
    await desk.dispatch({ type: 'lock', locked: true })
    await expect(desk.dispatch({ type: 'execute', ...target })).rejects.toThrow('锁定')
    expect(desk.read().events.some((e) => e.kind === 'submit')).toBe(false)
    await desk.dispatch({ type: 'lock', locked: false })
    const [one, two] = await Promise.all([
      desk.dispatch({ type: 'execute', ...target }),
      desk.dispatch({ type: 'execute', ...target }),
    ])
    expect(one).toEqual(two)
    const fill = one.requests[0].fill!
    expect(fill).toMatchObject({ provider: lp, price, qty, quote: target.quote, settlement: 'pending' })
    for (const kind of ['execute', 'submit', 'fill', 'handoff', 'audit']) {
      const rows = one.events.filter((e) => e.kind === kind)
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ ...target, provider: lp })
    }
    desk.close()
    const records = db.inspect()
    for (const provider of ['A', 'B'])
      expect(records.get('rfq:delivery:' + r.id + ':1:' + provider)).toMatchObject({
        provider,
        symbol,
        side,
        qty,
        request: r.id,
      })
    expect(records.has('rfq:delivery:' + r.id + ':1:C')).toBe(false)
    expect(records.get('rfq:submit:' + fill.order)).toMatchObject({
      ...target,
      provider: lp,
      order: fill.order,
      price: String(price),
      qty: String(qty),
    })
    expect(records.get('rfq:receipt:' + r.id)).toMatchObject({
      ...target,
      provider: lp,
      order: { id: fill.order, state: 'filled', comment: target.quote },
      trade: {
        id: fill.id,
        orderId: fill.order,
        side,
        price: String(price),
        qty: String(qty),
        origin: 'adapter:replay',
      },
    })
    expect(records.get('rfq:handoff:' + r.id)).toMatchObject({
      ...target,
      provider: lp,
      fill: fill.id,
      order: fill.order,
      symbol,
      side,
      qty,
      price,
      settlement: 'pending',
    })
    const reopened = db.open()
    expect(reopened.read()).toEqual(one)
    expect(await reopened.dispatch({ type: 'execute', ...target })).toEqual(one)
  })

  it('不同询价不能串单，换价需重新选择，截止时失效，刷新后允许撤销', async () => {
    const clock = createManualClock(start)
    const desk = createRfqDesk({ now: clock.now })
    const first = await quoteB(desk)
    const second = await quoteB(desk)
    await expect(desk.dispatch({ type: 'select', ...first, quote: second.quote })).rejects.toThrow('不属于')
    await desk.dispatch({ type: 'select', ...first })
    const next = (await desk.dispatch({ type: 'refresh', request: first.request })).requests[0]
    expect(next.selected).toBeUndefined()
    expect(next.quotes).toHaveLength(4)
    expect(next.quotes[0].reason).toBe('已更新')
    await expect(desk.dispatch({ type: 'execute', ...first })).rejects.toThrow('已更新')
    await desk.dispatch({ type: 'select', ...second })
    clock.set(next.quotes.at(-1)!.expiresAt)
    await expect(desk.dispatch({ type: 'execute', ...second })).rejects.toThrow('已过期')
    expect(desk.read().requests.every((r) => r.status === 'expired')).toBe(true)
    await desk.dispatch({ type: 'refresh', request: first.request })
    await desk.dispatch({ type: 'cancel', request: first.request })
    await expect(desk.dispatch({ type: 'refresh', request: first.request })).rejects.toThrow('已撤销')
    expect(desk.read().events.some((e) => e.kind === 'submit')).toBe(false)
    desk.close()
  })

  it('拒绝名单不合法、数量越界或不足的报价，不信任调用方持有的快照', async () => {
    const desk = createRfqDesk()
    for (const bad of [
      { providers: ['A'] },
      { providers: ['A', 'A'] },
      { providers: ['A', 'X'] },
      { qty: 0 },
      { qty: NaN },
      { qty: 1e-9 },
    ]) {
      await expect(desk.dispatch({ ...ask, ...bad })).rejects.toThrow()
    }
    expect(desk.read().requests).toHaveLength(0)
    const r = (await desk.dispatch({ ...ask, providers: ['A', 'B', 'C'] })).requests[0]
    const c = r.quotes[0]
    delete c.reason
    c.qty = 10
    c.ask = 1
    await expect(desk.dispatch({ type: 'select', request: r.id, quote: c.id })).rejects.toThrow('数量不足')
    desk.close()
  })
})

describe('询价数据库重开', () => {
  it.each(['selected', 'pending', 'sent', 'submitted', 'filled'] as const)(
    '中断在 %s 后只核实原委托，不重发',
    async (cut) => {
      const db = database()
      const first = db.open({
        checkpoint(point) {
          if (point === cut) throw new Error('中断')
        },
      })
      const target = await quoteB(first)
      const select = first.dispatch({ type: 'select', ...target })
      if (cut === 'selected') await expect(select).rejects.toThrow('中断')
      else {
        await select
        await expect(first.dispatch({ type: 'execute', ...target })).rejects.toThrow('中断')
      }
      first.close()
      const second = db.open()
      if (cut === 'selected') {
        expect(second.read().requests[0].status).toBe('selected')
        await second.dispatch({ type: 'advance', ms: 90_000 })
        second.close()
        const third = db.open()
        expect(third.read().requests[0].status).toBe('expired')
        await expect(third.dispatch({ type: 'execute', ...target })).rejects.toThrow('已过期')
        return
      }
      const prior = second.read()
      expect(prior.requests[0].status).toBe(cut === 'filled' ? 'filled' : 'pending')
      expect(await second.dispatch({ type: 'execute', ...target })).toEqual(prior)
      for (let i = 0; i < 2; i++) await second.dispatch({ type: 'reconcile', request: target.request })
      const { events, requests } = second.read()
      const unknown = cut === 'pending' || cut === 'sent'
      expect(requests[0].status).toBe(unknown ? 'pending' : 'filled')
      expect(events.filter((e) => e.kind === 'execute')).toHaveLength(1)
      expect(events.filter((e) => e.kind === 'unknown')).toHaveLength(unknown ? 1 : 0)
      expect(events.filter((e) => e.kind === 'submit')).toHaveLength(cut === 'pending' ? 0 : 1)
      for (const kind of ['fill', 'audit', 'handoff'])
        expect(events.filter((e) => e.kind === kind)).toHaveLength(unknown ? 0 : 1)
    },
  )

  it.each(['submit', 'handoff', 'delivery'])('原始 %s 记录错配时，不能用快照覆盖', async (kind) => {
    const db = database()
    const first = db.open()
    const target = await quoteB(first)
    await first.dispatch({ type: 'select', ...target })
    await first.dispatch({ type: 'execute', ...target })
    first.close()
    const damaged = new DatabaseSync(join(db.directory, 'rfq.sqlite'))
    damaged
      .prepare("UPDATE kv SET value=json_set(value,'$.request','invalid') WHERE key LIKE ?")
      .run('rfq:' + kind + ':%')
    damaged.close()
    expect(() => db.open()).toThrow('原始记录不一致')
  })

  it.each(['$.trade.price', '$.order.comment'])('篡改回执 %s 后拒绝重开与沿用界面记录', async (field) => {
    const db = database()
    const first = db.open()
    const target = await quoteB(first)
    await first.dispatch({ type: 'select', ...target })
    await first.dispatch({ type: 'execute', ...target })
    first.close()
    const damaged = new DatabaseSync(join(db.directory, 'rfq.sqlite'))
    damaged.prepare("UPDATE kv SET value=json_set(value,?,'1') WHERE key=?").run(field, 'rfq:receipt:' + target.request)
    damaged.close()
    expect(() => db.open()).toThrow('回执不一致')
  })
})

// 借鉴 Antithesis 的可达性与不变量检查（2026-12-29），交错由本仓库 fast-check 驱动。
// https://github.com/antithesishq/antithesis-plugin/blob/b151cf06f36c3cea3de29b0c778f754d9e51f788/plugins/antithesis/skills/antithesis/references/properties/assertions.md
describe('同一询价双击确认与其他操作并发', () => {
  const schedule = fc.record({
    gateAt: fc.integer({ min: 0, max: 2 }),
    foreignAt: fc.integer({ min: 0, max: 3 }),
    readAt: fc.integer({ min: 0, max: 4 }),
    foreign: fc.constantFrom('select', 'execute'),
    remaining: fc.integer({ min: 1, max: 90_000 }), // 本地报价默认寿命，含截止前 1ms
  })
  // 双击的前、中、后三处插入竞争操作，再从四处插入相邻询价的报价。先穷举，再用等量随机样本变换时钟和读点。
  type Schedule = typeof schedule extends fc.Arbitrary<infer S> ? S : never
  const examples = Array.from({ length: 3 * 4 }, (_, i): [Schedule] => [
    { gateAt: Math.floor(i / 4), foreignAt: i % 4, readAt: i % 5, foreign: i % 2 ? 'select' : 'execute', remaining: 1 },
  ])
  const chain = ['execute', 'submit', 'fill', 'audit', 'handoff']
  function executionMatches(events: RfqEvent[], target: { request: string; quote: string }, filled: boolean) {
    const writes = events.filter((e) => chain.includes(e.kind))
    return (
      writes.length === (filled ? chain.length : 0) &&
      writes.every((e, i) => e.kind === chain[i] && e.request === target.request && e.quote === target.quote)
    )
  }

  it.each([
    ['cancel', 'cancelled'],
    ['refresh', 'open'],
    ['lock', 'selected'],
    ['expire', 'expired'],
  ] as const)('与 %s 竞争时按入队顺序生效，重开后保持同一结果', async (kind, blocked) => {
    const reached = new Set<string>()
    const outcomes = new Set<string>()
    await fc.assert(
      fc.asyncProperty(schedule, async ({ gateAt, foreignAt, readAt, foreign, remaining }) => {
        const clock = createManualClock(start)
        const db = database()
        const desk = db.open({ now: clock.now })
        const target = await quoteB(desk)
        const neighbor = await quoteB(desk)
        const selected = await desk.dispatch({ type: 'select', ...target })
        clock.set(selected.requests[0].quotes[0].expiresAt - remaining)
        const gate: RfqAction =
          kind === 'lock'
            ? { type: 'lock', locked: true }
            : kind === 'expire'
              ? { type: 'advance', ms: remaining }
              : { type: kind, request: target.request }
        const confirm = { type: 'execute', ...target } as const
        const wrong = { type: foreign, request: target.request, quote: neighbor.quote }
        const batch: RfqAction[] = [confirm, confirm]
        batch.splice(gateAt, 0, gate)
        batch.splice(foreignAt, 0, wrong)
        batch.splice(readAt, 0, { type: 'read' })
        const replies = await Promise.allSettled(batch.map((action) => desk.dispatch(action)))
        // 同一写者按入队顺序处理，首次确认胜出后撤销、重报不得覆盖成交，重复确认只返回同一结果。
        const filled = gateAt !== 0
        const status = filled ? 'filled' : blocked
        const gateAllowed = !filled || kind === 'lock' || kind === 'expire'
        expect(replies.map((reply) => reply.status === 'fulfilled')).toEqual(
          batch.map((action) => (action === confirm ? filled : action === gate ? gateAllowed : action !== wrong)),
        )
        const snapshot = replies[readAt]
        if (snapshot.status === 'rejected') throw snapshot.reason
        const decided = batch.slice(0, readAt).some((a) => a === gate || a === confirm)
        expect(snapshot.value.requests[0].status).toBe(decided ? status : 'selected')
        expect(executionMatches(snapshot.value.events, target, decided && filled)).toBe(true)
        const final = desk.read()
        expect(final.requests[0].status).toBe(status)
        expect(final.requests[0].fill?.quote).toBe(filled ? target.quote : undefined)
        expect(final.requests[1].status).toBe(kind === 'expire' ? 'expired' : 'open')
        expect(final.requests[1].fill).toBeUndefined()
        expect(final.locked).toBe(kind === 'lock')
        expect(executionMatches(final.events, target, filled)).toBe(true)
        if (filled) {
          for (const [i, reply] of replies.entries()) {
            if (batch[i] === confirm && reply.status === 'fulfilled')
              expect(reply.value.requests[0].fill).toEqual(final.requests[0].fill)
          }
          // 仅损坏观测副本，确认检查能识别重复提交和相邻询价串单。
          const submit = final.events.find((e) => e.kind === 'submit')!
          const mixed = final.events.map((e) => (e === submit ? { ...e, quote: neighbor.quote } : e))
          expect(executionMatches([...final.events, submit], target, true)).toBe(false)
          expect(executionMatches(mixed, target, true)).toBe(false)
        }
        desk.close()
        const stored = db.inspect()
        for (const prefix of ['submit', 'receipt', 'handoff'])
          expect([...stored.keys()].filter((k) => k.startsWith('rfq:' + prefix + ':'))).toHaveLength(filled ? 1 : 0)
        const cold = db.open({ now: clock.now })
        expect(cold.read()).toEqual(final)
        if (filled) expect(await cold.dispatch(confirm)).toEqual(final)
        else await expect(cold.dispatch(confirm)).rejects.toThrow()
        expect(cold.read()).toEqual(final)
        cold.close()
        expect(db.inspect()).toEqual(stored)
        reached.add(gateAt + '/' + foreignAt)
        outcomes.add(final.requests[0].status)
      }),
      { seed: 20261229, examples, numRuns: examples.length * 2 },
    )
    expect(reached.size).toBe(examples.length)
    expect(outcomes).toEqual(new Set(['filled', blocked]))
  })
})
