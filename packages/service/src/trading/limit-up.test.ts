// SPDX-License-Identifier: AGPL-3.0-only
import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Order } from '@katanaview/ledger'
import type { Venue } from '@katanaview/execution/venues'
import { createVenueSpy } from '@katanaview/execution/testing'
import type { Quote24h } from '@katanaview/market/instruments'
import type {
  LimitUpConfirmResult,
  LimitUpDraft,
  LimitUpReviewResult,
  LimitUpRule,
  LimitUpState,
} from '@katanaview/market/wire/limit-up'
import type { TradingWatchItem } from '@katanaview/market/wire/trading'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { createReplayRegistry } from '@katanaview/market/wire/clock'
import { createManualClock } from '../dev/manual-clock.ts'
import { createTrading, type Trading } from './ops.ts'
import type { ReplayScope } from './venues.ts'

// 打板（#2453）经真的交易模块：假数据源（表与行情由测试给）→ 选票 → 草稿 → 核对 → 确认 → 网关 → 模拟撮合 → 台账。
// 不变式：没人确认永不下单；网关之外的闸（版本号、重启、过期、总额、交易锁）一个都不少。
// 主板 10%：昨收 10 元，涨停 11.00、跌停 9.00。2026-12-25 是周五，下一个交易日是 12-28（周一）。

const A = '600001.XSHG'
const B = '600002.XSHG'
const at = (text: string) => Date.parse(`${text}:00+08:00`)
const OPEN = at('2026-12-25T10:00')

const dirs: string[] = []
const running: Trading[] = []
afterEach(() => {
  for (const trading of running.splice(0)) trading.close()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const rule = (patch: Partial<LimitUpRule> = {}): LimitUpRule => ({
  id: 'r1',
  name: '首板排队',
  enabled: true,
  mode: 'queue',
  streakMin: 1,
  streakMax: 1,
  sealRatioMin: null,
  sealedFrom: null,
  sealedTo: null,
  breaksMax: null,
  gapMax: null,
  themes: [],
  excludeSt: true,
  excludeWide: true,
  ticketCash: '20000',
  addPercent: null,
  maxDrafts: 5,
  ...patch,
})
const sweep = (patch: Partial<LimitUpRule> = {}) =>
  rule({ mode: 'sweep', streakMin: null, streakMax: null, gapMax: 3, addPercent: 0.5, ...patch })

/** 测试自己的市场：表、行情、日线都在这里改；换服务进程时留着。 */
function createMarket(start = OPEN) {
  const clock = createManualClock(start)
  const quotes = new Map<string, number>([
    [A, 11],
    [B, 11],
  ])
  const market = {
    clock,
    quotes,
    tables: {
      'cn.limitUp': [
        { symbol: A, name: '甲', streak: 1, firstSealedAt: at('2026-12-25T09:35') },
        { symbol: B, name: '乙', streak: 1, firstSealedAt: at('2026-12-25T09:40') },
      ] as object[],
      'cn.nearLimit': [] as object[],
      'cn.limitUpReasons': [] as object[],
    } as Record<string, object[]>,
    asOf: null as number | null,
    /** 只给涨停原因表的时刻；不写跟 asOf 一样。 */
    reasonsAsOf: null as number | null,
    failing: null as string | null,
    bars: [] as object[],
    queried: 0,
    /** 盖在行情上的字段：旧时刻、停牌、交易所的涨停价。 */
    patch: {} as Partial<Quote24h>,
    /** 最近一次开的行情订阅问了几只。 */
    asked: [] as number[],
    push: (_: string, _last: number) => {},
    /** 行情订阅报中断（false）与恢复（true）。 */
    status: (_up: boolean) => {},
  }
  const listeners = new Set<(batch: Map<string, Quote24h>) => void>()
  const statuses = new Set<(up: boolean) => void>()
  market.status = (up) => {
    for (const listener of statuses) listener(up)
  }
  const quoteOf = (ref: string) =>
    ({
      last: quotes.get(ref)!,
      prevClose: 10,
      changePercent: 0,
      quoteVolume: 1,
      quoteTime: clock.now(),
      limitUp: 11,
      limitDown: 9,
      ...market.patch,
    }) as Quote24h
  market.push = (ref, last) => {
    quotes.set(ref, last)
    // 撮合只认下单之后的成交：每一笔行情都往后走一秒
    clock.set(clock.now() + 1000)
    for (const listener of listeners) listener(new Map([[ref, quoteOf(ref)]]))
  }
  const source = {
    query: async (dataset: string) => {
      market.queried += 1
      if (market.failing) throw new Error(market.failing)
      const own = dataset === 'cn.limitUpReasons' ? market.reasonsAsOf : null
      const asOf = own ?? market.asOf ?? clock.now()
      return {
        dataset,
        asOf,
        availableAt: asOf,
        source: { provider: 'test', fallback: false },
        rows: market.tables[dataset],
      }
    },
    subscribeQuotes: (
      refs: string[],
      onQuotes: (batch: Map<string, Quote24h>) => void,
      onStatus?: (up: boolean) => void,
    ) => {
      if (onStatus) statuses.add(onStatus)
      market.asked.push(refs.length)
      const mine = (batch: Map<string, Quote24h>) => {
        const own = new Map([...batch].filter(([ref]) => refs.includes(ref)))
        if (own.size > 0) onQuotes(own)
      }
      listeners.add(mine)
      const known = refs.filter((ref) => quotes.has(ref))
      if (known.length > 0) queueMicrotask(() => onQuotes(new Map(known.map((ref) => [ref, quoteOf(ref)]))))
      return () => {
        listeners.delete(mine)
        if (onStatus) statuses.delete(onStatus)
      }
    },
    feed: { getBars: async () => market.bars },
  }
  const scope = {
    clock,
    replays: createReplayRegistry(clock),
    resolve: () => source,
    sources: {
      list: () => [
        {
          id: 'cn',
          state: 'ready',
          venues: ['XSHG', 'XSHE', 'BJSE'],
          datasets: Object.keys(market.tables).map((id) => ({ id })),
        },
      ],
    },
  } as unknown as ReplayScope
  return Object.assign(market, { scope })
}

let counter = 0
async function boot(market = createMarket(), path = ':memory:', decorate?: (venue: Venue) => Venue) {
  const spy = createVenueSpy()
  const trading = createTrading({
    scope: market.scope,
    path,
    replayVenues: [],
    paperVenues: ['cn'],
    decorateVenue: (venue) => spy.decorate(decorate ? decorate(venue) : venue),
    testing: true,
  })
  running.push(trading)
  await trading.ready
  const signal = new AbortController().signal
  const connection = {}
  const ask = <T>(op: string, params: object, role: 'ui' | 'agent' = 'ui', call: object = {}) =>
    trading.host.request(op as never, params, { role, signal, connection, ...call }) as Promise<T>
  const send = <T = { ok: boolean; id?: string; code?: string }>(op: string, params: object = {}) =>
    ask<T>(op, { cid: `c${(counter += 1)}`, ...params })
  let state: LimitUpState | null = null
  trading.host.stream(
    'limitup.watch',
    {},
    {
      role: 'ui',
      signal,
      data: (body: unknown) => void (state = (body as LimitUpState[]).at(-1)!),
      fail: (error: unknown) => {
        throw error
      },
    },
  )
  let stalled: string[] = []
  trading.host.stream(
    'trading.watch',
    {},
    {
      role: 'ui',
      signal,
      data: (body: unknown) => {
        for (const item of body as TradingWatchItem[]) if (item.kind === 'state') stalled = item.state.stalled
      },
      fail: () => {},
    },
  )
  const orders = new Map<string, Order>()
  trading.host.stream(
    'ledger.watch',
    {},
    {
      role: 'ui',
      signal,
      data: (body: unknown) => {
        for (const item of body as { type: string; kind?: string; record?: Order }[])
          if (item.type === 'record' && item.kind === 'orders') orders.set(item.record!.id, item.record!)
      },
      fail: () => {},
    },
  )
  const until = async (test: () => boolean, what: string) => {
    for (let i = 0; i < 300; i += 1) {
      if (test()) return
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    throw new Error(`等不到：${what}；现在是 ${JSON.stringify(state).slice(0, 900)}`)
  }
  await until(() => state !== null, '首推')
  const pass = async (...items: LimitUpDraft[]) =>
    (await ask<LimitUpReviewResult>('limitup.review', { drafts: items.map((item) => item.id) })).pass
  return {
    trading,
    market,
    spy,
    ask,
    send,
    until,
    state: () => state!,
    draft: (symbol = A) => state!.drafts.find((item) => item.symbol === symbol)!,
    orders: () => [...orders.values()],
    /** 撮合行情断着的挂单（trading.watch 推的）。 */
    stalled: () => stalled,
    /** 核对一遍，拿确认要带的一次性号。 */
    pass,
    /** 确认；不给号就先核对一遍再确认，跟确认框的两步一样。 */
    confirm: async (items: LimitUpDraft[], given?: string, call: object = {}) =>
      ask<LimitUpConfirmResult>(
        'limitup.confirm',
        {
          cid: `c${(counter += 1)}`,
          pass: given ?? (await pass(...items)),
          items: items.map((item) => ({ draft: item.id, version: item.version })),
        },
        'ui',
        call,
      ),
    review: (...items: LimitUpDraft[]) =>
      ask<LimitUpReviewResult>('limitup.review', { drafts: items.map((item) => item.id) }),
  }
}

/** 绕过服务改库：造出崩在半路、别处改过的样子。 */
function edit<T>(path: string, run: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(path)
  try {
    return run(db)
  } finally {
    db.close()
  }
}
const DRAFTS = 'katana.limitup.drafts'
const readDrafts = (path: string): LimitUpDraft[] =>
  edit(path, (db) =>
    JSON.parse((db.prepare('SELECT value FROM kv WHERE key=?').get(DRAFTS) as { value: string }).value),
  )
/** 服务开着库（独占）时这一刻落了盘的草稿：抄一份出来读，等于此刻崩掉以后重启看到的。 */
const storedDraft = (path: string) => {
  copyFileSync(path, `${path}.copy`)
  if (existsSync(`${path}-wal`)) copyFileSync(`${path}-wal`, `${path}.copy-wal`)
  return readDrafts(`${path}.copy`).find((item) => item.symbol === A)!
}
const editDrafts = (path: string, change: (draft: LimitUpDraft) => LimitUpDraft) => {
  const next = JSON.stringify(readDrafts(path).map(change))
  edit(path, (db) => db.prepare('UPDATE kv SET value=? WHERE key=?').run(next, DRAFTS))
}

/** 开好 A 股模拟账户、设好总额、存一条规则，等草稿写出来。 */
async function ready(
  patch: LimitUpRule = rule(),
  options: {
    market?: ReturnType<typeof createMarket>
    path?: string
    dayCash?: string
    decorate?: (venue: Venue) => Venue
  } = {},
) {
  const env = await boot(options.market, options.path, options.decorate)
  const opened = await env.send('account.paper.open', {
    input: { name: '打板练习', market: 'ashare', initialCash: '100000' },
  })
  expect(opened.ok).toBe(true)
  await env.send('limitup.settings', { settings: { account: opened.id!, dayCash: options.dayCash ?? '50000' } })
  await env.send('limitup.rule.save', { rule: patch })
  env.market.clock.set(env.market.clock.now() + 1000)
  await env.until(() => env.state().scans.length > 0, '选过一遍')
  return { ...env, account: opened.id! }
}

describe('打板：选票与写草稿', () => {
  it('没有自带的规则；规则关着只列票，不写草稿', async () => {
    const env = await boot()
    expect(env.state()).toMatchObject({ rules: [], drafts: [], settings: { account: null, dayCash: null }, open: true })
    await env.send('limitup.rule.save', { rule: rule({ enabled: false }) })
    await env.ask('limitup.scan', { rule: 'r1' })
    expect(env.state().scans[0]!.candidates.map((item) => [item.symbol, item.skip])).toEqual([
      [A, 'disabled'],
      [B, 'disabled'],
    ])
    env.market.clock.set(OPEN + 120_000)
    expect(env.state().drafts).toEqual([])
  })

  it('没选账户或没设总额，开着的规则也不写草稿', async () => {
    const env = await boot()
    await env.send('limitup.rule.save', { rule: rule() })
    await env.ask('limitup.scan', { rule: 'r1' })
    expect(env.state().scans[0]!.candidates[0]!.skip).toBe('setup')
  })

  it('排板草稿：涨停价、单票金额含费用取整到手、占用资金、涨跌停、T+1、到 15:00、写明理由与数据时刻', async () => {
    const env = await ready()
    expect(env.state().drafts).toHaveLength(2)
    expect(env.draft()).toMatchObject({
      state: 'draft',
      mode: 'queue',
      version: 1,
      day: '2026-12-25',
      validUntil: at('2026-12-25T15:00'),
      reasons: [{ kind: 'streak', value: 1, min: 1, max: 1 }],
      quote: { last: '11', limitUp: '11', limitDown: '9', sealed: true },
      ticket: { price: '11', qty: '1800', lotMin: 100, lotStep: 100, settlement: 'T+1' },
    })
    // 1800 × 11 = 19800，加费用不超过 20000
    expect(Number(env.draft().ticket.cash)).toBeGreaterThan(19_800)
    expect(Number(env.draft().ticket.cash)).toBeLessThanOrEqual(20_000)
    expect(env.draft().asOf).toBe(env.state().scans[0]!.asOf)
  })

  it('扫板草稿：最新价加价，不超过涨停价；写单时已经封上的不写', async () => {
    const market = createMarket()
    market.quotes.set(A, 10.8)
    market.tables['cn.nearLimit'] = [
      { symbol: A, name: '甲', gap: 1.85, prevStreak: 0 },
      { symbol: B, name: '乙', gap: 0.5, prevStreak: 0 },
    ]
    const env = await ready(sweep(), { market })
    expect(env.state().drafts.map((item) => [item.symbol, item.ticket.price])).toEqual([[A, '10.86']])
    expect(env.state().scans[0]!.candidates.find((item) => item.symbol === B)!.skip).toBe('moved')
  })

  it('一只票一天只写一张：再选、丢掉以后、服务重启以后都不再写', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kv-limitup-'))
    dirs.push(dir)
    const path = join(dir, 'trading.sqlite')
    const env = await ready(rule(), { path })
    await env.send('limitup.discard', { drafts: [env.draft().id] })
    for (let i = 1; i <= 4; i += 1) {
      env.market.clock.set(OPEN + i * 31_000)
      await env.ask('limitup.scan', { rule: 'r1' })
    }
    expect(env.state().drafts.map((item) => item.state)).toEqual(['discarded', 'draft'])
    env.trading.close()
    const again = await boot(env.market, path)
    await again.ask('limitup.scan', { rule: 'r1' })
    expect(again.state().drafts.map((item) => item.state)).toEqual(['discarded', 'draft'])
  })

  it('写满张数就停；不够一手写明；表取不到、表是旧的都不写', async () => {
    const full = await ready(rule({ maxDrafts: 1 }))
    expect(full.state().drafts).toHaveLength(1)
    expect(full.state().scans[0]!.candidates.map((item) => item.skip)).toEqual([null, 'full'])
    const poor = await ready(rule({ ticketCash: '1100' }))
    expect(poor.state().scans[0]!.candidates[0]!.skip).toBe('lot')
    const market = createMarket()
    market.asOf = OPEN - 600_000
    const stale = await ready(rule(), { market })
    expect(stale.state()).toMatchObject({ drafts: [], scans: [{ error: { id: 'service.limitUp.tableStale' } }] })
    const down = createMarket()
    down.failing = '上游 502'
    expect((await ready(rule(), { market: down })).state()).toMatchObject({
      drafts: [],
      scans: [{ error: { id: 'service.limitUp.tables' } }],
    })
  })

  it('收盘后、周末只列票，不写草稿，也不自己去取表', async () => {
    const market = createMarket(at('2026-12-26T10:00'))
    market.asOf = at('2026-12-25T15:00')
    const env = await boot(market)
    const opened = await env.send('account.paper.open', {
      input: { name: '打板练习', market: 'ashare', initialCash: '100000' },
    })
    await env.send('limitup.settings', { settings: { account: opened.id, dayCash: '50000' } })
    await env.send('limitup.rule.save', { rule: rule() })
    market.clock.set(market.clock.now() + 120_000)
    expect(market.queried).toBe(0)
    await env.ask('limitup.scan', { rule: 'r1' })
    expect(env.state().scans[0]).toMatchObject({ error: null, candidates: [{ skip: 'closed' }, { skip: 'closed' }] })
    expect(env.state().drafts).toEqual([])
  })

  it('改规则、关规则、换账户收走没确认的草稿', async () => {
    const env = await ready()
    await env.send('limitup.rule.save', { rule: rule({ enabled: false }) })
    expect(env.state().drafts).toEqual([])
  })
})

describe('打板：没有人确认永不下单', () => {
  it('选票、定时、核对、改设置、重启、过期都不碰场所', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kv-limitup-'))
    dirs.push(dir)
    const path = join(dir, 'trading.sqlite')
    const env = await ready(rule(), { path })
    for (let i = 1; i <= 5; i += 1) {
      env.market.clock.set(OPEN + i * 40_000)
      await env.ask('limitup.scan', { rule: 'r1' })
      await env.review(env.draft(A), env.draft(B))
    }
    await env.send('limitup.settings', { settings: { account: env.account, dayCash: '90000' } })
    expect(env.spy.calls.submit).toEqual([])
    env.trading.close()
    const again = await boot(env.market, path)
    await again.review(again.draft(A))
    env.market.clock.set(at('2026-12-25T15:00'))
    await again.until(() => again.state().drafts.every((item) => item.state === 'expired'), '过期')
    expect(again.spy.calls.submit).toEqual([])
    expect(again.orders()).toEqual([])
  })

  it('Agent 凭据一个 limitup 命令都调不了', async () => {
    const env = await ready()
    const draft = env.draft()
    const calls: [string, object][] = [
      ['limitup.confirm', { cid: 'x', pass: 'p', items: [{ draft: draft.id, version: 1 }] }],
      ['limitup.review', { drafts: [draft.id] }],
      ['limitup.scan', { rule: 'r1' }],
      ['limitup.rule.save', { cid: 'x', rule: rule() }],
      ['limitup.settings', { cid: 'x', settings: { account: null, dayCash: null } }],
    ]
    for (const [op, params] of calls)
      await expect(env.ask(op, params, 'agent')).rejects.toMatchObject({ code: 'forbidden' })
    expect(env.spy.calls.submit).toEqual([])
  })
})

describe('打板：确认', () => {
  it('没变就下：一张限价买单进模拟账户；同一张再确认不会下第二次', async () => {
    const env = await ready()
    const draft = env.draft()
    expect(await env.confirm([draft])).toEqual({ ok: true, items: [{ draft: draft.id, result: 'placed' }] })
    expect(env.spy.calls.submit).toHaveLength(1)
    expect(env.orders()).toMatchObject([{ side: 'buy', type: 'limit', price: '11', qty: '1800', state: 'working' }])
    expect(env.draft()).toMatchObject({ state: 'placed', order: env.orders()[0]!.id })
    expect((await env.confirm([draft])).items[0]).toMatchObject({ result: 'refused' })
    expect(env.spy.calls.submit).toHaveLength(1)
    expect(env.state().usedToday).toBe(draft.ticket.cash)
  })

  it('两次点击同时到、同一个 cid 重发，都只下一张', async () => {
    const env = await ready()
    const draft = env.draft()
    await Promise.all([env.confirm([draft]), env.confirm([draft])])
    const params = { cid: 'same', pass: await env.pass(env.draft(B)), items: [{ draft: env.draft(B).id, version: 1 }] }
    const first = await env.ask('limitup.confirm', params)
    expect(await env.ask('limitup.confirm', params)).toEqual(first)
    expect(env.spy.calls.submit).toHaveLength(2)
  })

  it('开板了：不下，版本加一、写明变了什么；排板的票没封着就一直不下，封回去、看过新的才下', async () => {
    const env = await ready()
    const draft = env.draft()
    const pass = await env.pass(draft)
    env.market.push(A, 10.9)
    expect((await env.confirm([draft], pass)).items).toEqual([{ draft: draft.id, result: 'changed' }])
    expect(env.draft()).toMatchObject({
      version: 2,
      picked: false,
      changes: ['sealed', 'unpicked'],
      quote: { sealed: false, last: '10.9' },
    })
    expect((await env.confirm([draft])).items[0]!.result).toBe('changed')
    expect((await env.confirm([env.draft()])).items[0]).toMatchObject({
      result: 'refused',
      message: { id: 'service.limitUp.unpicked' },
    })
    expect(env.spy.calls.submit).toEqual([])
    env.market.push(A, 11)
    await env.review(env.draft())
    expect(env.draft()).toMatchObject({ version: 3, picked: true, changes: ['sealed', 'repicked'] })
    expect((await env.confirm([env.draft()])).items[0]!.result).toBe('placed')
  })

  it('扫板的票确认时离涨停远过了规则的门槛：出价和量没变也不下，理由里写现在差多少', async () => {
    const market = createMarket()
    market.quotes.set(A, 10.98)
    market.tables['cn.nearLimit'] = [{ symbol: A, name: '甲', gap: 0.18, prevStreak: 0 }]
    const env = await ready(sweep({ gapMax: 1, addPercent: 5 }), { market })
    const draft = env.draft()
    const pass = await env.pass(draft)
    market.quotes.set(A, 10.7)
    expect((await env.confirm([draft], pass)).items).toEqual([{ draft: draft.id, result: 'changed' }])
    expect(env.draft()).toMatchObject({
      picked: false,
      changes: ['unpicked'],
      reasons: [{ kind: 'gap', value: 2.8, max: 1 }],
      ticket: { price: draft.ticket.price, qty: draft.ticket.qty },
    })
    expect(env.spy.calls.submit).toEqual([])
  })

  it('不再符合规则也算变了', async () => {
    const env = await ready()
    const pass = await env.pass(env.draft())
    env.market.tables['cn.limitUp'] = []
    env.market.clock.set(OPEN + 200_000)
    expect((await env.confirm([env.draft()], pass)).items[0]!.result).toBe('changed')
    expect(env.draft()).toMatchObject({ picked: false, changes: ['unpicked'] })
    expect(env.spy.calls.submit).toEqual([])
  })

  it('批量确认逐张判：没变的下，变了的不下', async () => {
    const env = await ready()
    const [a, b] = [env.draft(A), env.draft(B)]
    const pass = await env.pass(a, b)
    env.market.push(B, 10.5)
    expect((await env.confirm([a, b], pass)).items).toEqual([
      { draft: a.id, result: 'placed' },
      { draft: b.id, result: 'changed' },
    ])
    expect(env.spy.calls.submit).toHaveLength(1)
  })

  it('当天总额：超过的那张不下，前面的照下；已经下过的一直算在里面', async () => {
    const env = await ready(rule(), { dayCash: '30000' })
    const result = await env.confirm([env.draft(A), env.draft(B)])
    expect(result.items).toMatchObject([
      { result: 'placed' },
      { result: 'refused', message: { id: 'service.limitUp.dayCash' } },
    ])
    expect(env.spy.calls.submit).toHaveLength(1)
    expect(env.draft(B).state).toBe('draft')
  })

  it('交易锁、急停后都不下；草稿留着、写明原因', async () => {
    const env = await ready()
    await env.send('risk.estop')
    const result = await env.confirm([env.draft()])
    expect(result.items[0]!.result).toBe('refused')
    expect(env.draft()).toMatchObject({ state: 'draft', message: expect.anything() })
    expect(env.spy.calls.submit).toEqual([])
    await env.send('lock.set', { locked: false })
    expect((await env.confirm([env.draft()])).items[0]!.result).toBe('placed')
  })

  it('资金不够由网关拒，草稿留着', async () => {
    const env = await ready(rule({ ticketCash: '200000' }), { dayCash: '900000' })
    expect((await env.confirm([env.draft()])).items[0]).toMatchObject({ result: 'refused' })
    expect(env.orders()).toEqual([])
  })

  it('核对时表或行情取不到：不下', async () => {
    const env = await ready()
    const pass = await env.pass(env.draft())
    env.market.failing = '上游 502'
    env.market.clock.set(OPEN + 200_000)
    expect((await env.confirm([env.draft()], pass)).items[0]).toMatchObject({
      result: 'refused',
      message: { id: 'service.limitUp.tables' },
    })
    expect(env.spy.calls.submit).toEqual([])
  })

  it('重启后草稿还在，要重新核对一次才能下', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kv-limitup-'))
    dirs.push(dir)
    const path = join(dir, 'trading.sqlite')
    const env = await ready(rule(), { path })
    const before = env.draft()
    env.trading.close()
    const again = await boot(env.market, path)
    expect(again.draft()).toMatchObject({ id: before.id, state: 'draft', version: 1 })
    expect(again.draft().epoch).not.toBe(again.state().epoch)
    expect((await again.confirm([before])).items[0]!.result).toBe('changed')
    expect(again.spy.calls.submit).toEqual([])
    expect(again.draft()).toMatchObject({ version: 2, changes: ['restarted'], epoch: again.state().epoch })
    expect((await again.confirm([again.draft()])).items[0]!.result).toBe('placed')
  })
})

describe('打板：确认要带核对给的一次性号', () => {
  const NO_PASS = { result: 'refused', message: { id: 'service.limitUp.noPass' } }

  it('没核对过、号是编的：不下，也不取价', async () => {
    const env = await ready()
    const { queried } = env.market
    const asked = env.market.asked.length
    expect((await env.confirm([env.draft()], 'made-up')).items[0]).toMatchObject(NO_PASS)
    expect([env.market.queried, env.market.asked.length]).toEqual([queried, asked])
    expect(env.spy.calls.submit).toEqual([])
  })

  it('号只管核对过的那几张、那个版本、那条连接，用一次就废', async () => {
    const env = await ready()
    const [a, b] = [env.draft(A), env.draft(B)]
    const pass = await env.pass(a)
    const asked = env.market.asked.length
    expect((await env.confirm([b], pass)).items[0]).toMatchObject(NO_PASS)
    expect(env.market.asked).toHaveLength(asked)
    expect((await env.confirm([a], pass)).items[0]).toMatchObject(NO_PASS)
    expect((await env.confirm([a], await env.pass(a), { connection: {} })).items[0]).toMatchObject(NO_PASS)
    expect((await env.confirm([a], await env.pass(a), { connection: undefined })).items[0]).toMatchObject(NO_PASS)
    expect((await env.confirm([{ ...a, version: 7 }])).items[0]!.result).toBe('changed')
    expect(env.spy.calls.submit).toEqual([])
    expect((await env.confirm([a])).items[0]!.result).toBe('placed')
  })

  it('同一个 cid 同时到两次：第二次等第一次写完，两边都是下成了，只下一张', async () => {
    const env = await ready()
    const draft = env.draft()
    const params = { cid: 'twice', pass: await env.pass(draft), items: [{ draft: draft.id, version: 1 }] }
    const answers = await Promise.all([env.ask('limitup.confirm', params), env.ask('limitup.confirm', params)])
    const placed = { ok: true, items: [{ draft: draft.id, result: 'placed' }] }
    expect(answers).toEqual([placed, placed])
    expect(env.spy.calls.submit).toHaveLength(1)
  })

  it('核对完过了一分钟才确认：不下；没核对成的那张也不在号里', async () => {
    const env = await ready()
    const start = performance.now()
    const pass = await env.pass(env.draft())
    const clock = vi.spyOn(performance, 'now').mockReturnValue(start + 90_000)
    try {
      expect((await env.confirm([env.draft()], pass)).items[0]).toMatchObject(NO_PASS)
    } finally {
      clock.mockRestore()
    }
    env.market.patch = { halted: true }
    const failed = await env.pass(env.draft())
    env.market.patch = {}
    expect((await env.confirm([env.draft()], failed)).items[0]).toMatchObject(NO_PASS)
    expect(env.spy.calls.submit).toEqual([])
  })

  it('确认取价的时候连接断了：取到了也不下，草稿还是草稿', async () => {
    const env = await ready()
    const draft = env.draft()
    const pass = await env.pass(draft)
    const channel = new AbortController()
    env.market.quotes.delete(A)
    const answer = env.confirm([draft], pass, { signal: channel.signal })
    await new Promise((resolve) => setTimeout(resolve, 20))
    channel.abort()
    env.market.push(A, 11)
    expect(await answer).toMatchObject({ ok: false })
    expect(env.spy.calls.submit).toEqual([])
    expect(env.draft()).toMatchObject({ state: 'draft', version: 1 })
  })

  it('选票的表自己过了五分钟就重取，不看上次是几时选的；重取还是旧的就不下', async () => {
    const market = createMarket()
    market.asOf = OPEN - 298_000
    const env = await ready(rule(), { market })
    const { queried } = market
    market.clock.set(OPEN + 10_000)
    const pass = await env.pass(env.draft())
    expect(market.queried).toBeGreaterThan(queried)
    expect((await env.confirm([env.draft()], pass)).items[0]!.result).toBe('refused')
    expect((await env.review(env.draft())).failed).toMatchObject([{ message: { id: 'service.limitUp.tableStale' } }])
    expect(env.spy.calls.submit).toEqual([])
    market.asOf = null
    expect((await env.confirm([env.draft()])).items[0]!.result).toBe('placed')
  })
})

describe('打板：规则设了题材', () => {
  it('当天的题材表过了五分钟也重取：题材已经换了就不下', async () => {
    const market = createMarket()
    market.tables['cn.limitUpReasons'] = [{ symbol: A, reasons: '芯片' }]
    market.reasonsAsOf = OPEN - 298_000
    const env = await ready(rule({ themes: ['芯片'] }), { market })
    const draft = env.draft()
    const pass = await env.pass(draft)
    market.tables['cn.limitUpReasons'] = [{ symbol: A, reasons: '光伏' }]
    market.reasonsAsOf = null
    market.clock.set(OPEN + 10_000)
    expect((await env.confirm([draft], pass)).items[0]!.result).toBe('changed')
    expect(env.draft()).toMatchObject({ picked: false, changes: ['unpicked'] })
    expect(env.spy.calls.submit).toEqual([])
  })
})

describe('打板：成交、到期与结果', () => {
  it('封着排队不成交；开板才按那一刻的价成交', async () => {
    const env = await ready()
    await env.confirm([env.draft()])
    for (let i = 0; i < 4; i += 1) env.market.push(A, 11)
    expect(env.state().fills).toMatchObject([{ state: 'working', filled: '0' }])
    env.market.push(A, 10.95)
    expect(env.state().fills).toMatchObject([{ state: 'filled', filled: '1800', avgPrice: '10.95' }])
  })

  it.each([
    ['前一天的', { quoteTime: at('2026-12-24T14:00') }],
    ['停牌的', { halted: true }],
    ['没有数据源时刻的', { quoteTime: undefined }],
    ['下单以前的', { quoteTime: OPEN - 5_000 }],
  ] as [string, Partial<Quote24h>][])('%s报价不撮合：打板的单与普通 A 股模拟限价单都不成交', async (_, patch) => {
    const env = await ready()
    await env.confirm([env.draft()])
    const placed = await env.send('order.place', {
      request: { account: env.account, instrument: A, side: 'buy', type: 'limit', qty: '100', price: '10.8' },
    })
    expect(placed).toMatchObject({ ok: true })
    env.market.patch = patch
    env.market.push(A, 10.6)
    expect(env.orders().map((order) => order.state)).toEqual(['working', 'working'])
    env.market.patch = {}
    env.market.push(A, 10.6)
    expect(env.orders().map((order) => order.state)).toEqual(['filled', 'filled'])
  })

  it('撮合只看能当委托依据的那一路：TDXCLI 显示开板、腾讯还封着，不成交', async () => {
    const market = createMarket()
    const source = market.scope.resolve('cn', market.clock)! as unknown as Record<string, unknown>
    const tdxcli = new Set<(batch: Map<string, Quote24h>) => void>()
    source.orderQuotes = source.subscribeQuotes
    source.subscribeQuotes = (_: string[], onQuotes: (batch: Map<string, Quote24h>) => void) => {
      tdxcli.add(onQuotes)
      onQuotes(new Map([[A, openedQuote()]]))
      return () => tdxcli.delete(onQuotes)
    }
    const openedQuote = (): Quote24h => ({
      last: 10.9,
      prevClose: 10,
      changePercent: 9,
      quoteVolume: 1,
      quoteTime: market.clock.now(),
    })
    const opened = () => {
      market.clock.set(market.clock.now() + 1000)
      for (const push of tdxcli) push(new Map([[A, openedQuote()]]))
    }
    const env = await ready(rule(), { market })
    await env.confirm([env.draft()])
    for (let i = 0; i < 3; i += 1) {
      market.push(A, 11)
      opened()
    }
    expect(env.state().fills).toMatchObject([{ state: 'working', filled: '0' }])
    market.push(A, 10.95)
    expect(env.state().fills).toMatchObject([{ state: 'filled', avgPrice: '10.95' }])
  })

  it('撮合行情断了：挂着的单与断着的时候新下的单都标出来，恢复后标记去掉、照常撮合', async () => {
    const env = await ready()
    await env.confirm([env.draft(A)])
    expect(env.stalled()).toEqual([])
    env.market.status(false)
    expect(env.state().fills).toMatchObject([{ state: 'working', trouble: 'feed' }])
    const placed = await env.send('order.place', {
      request: { account: env.account, instrument: A, side: 'buy', type: 'limit', qty: '100', price: '10.5' },
    })
    expect(placed).toMatchObject({ ok: true })
    expect(env.stalled().toSorted()).toEqual(
      env
        .orders()
        .map((order) => order.id)
        .toSorted(),
    )
    expect(env.stalled()).toHaveLength(2)
    env.market.status(true)
    expect(env.stalled()).toEqual([])
    env.market.push(A, 10.95)
    expect(env.state().fills).toMatchObject([{ state: 'filled', trouble: null }])
  })

  it('15:00 没成交的单撤掉，没确认的草稿作废；作废的确认不了', async () => {
    const env = await ready()
    const other = env.draft(B)
    const pass = await env.pass(other)
    await env.confirm([env.draft(A)])
    env.market.clock.set(at('2026-12-25T15:00'))
    await env.until(() => env.state().fills[0]?.state === 'canceled', '收盘撤单')
    expect(env.draft(B).state).toBe('expired')
    expect((await env.confirm([other], pass)).items[0]!.result).toBe('refused')
    expect(env.spy.calls.submit).toHaveLength(1)
  })

  it('次日 9:31 后取开盘、15:05 后取收盘；没成交的不算', async () => {
    const env = await ready()
    await env.confirm([env.draft(A), env.draft(B)])
    env.market.push(A, 10.9)
    env.market.clock.set(at('2026-12-25T15:06'))
    env.market.bars = [
      { time: Date.parse('2026-12-25T00:00:00Z'), open: 10.5, high: 11, low: 10.4, close: 11, volume: 1 },
      { time: Date.parse('2026-12-28T00:00:00Z'), open: 11.3, high: 11.9, low: 11, close: 11.6, volume: 1 },
    ]
    env.market.clock.set(at('2026-12-28T09:30'))
    expect(env.draft(A).next).toBeNull()
    env.market.clock.set(at('2026-12-28T09:32'))
    await env.until(() => env.draft(A).next !== null, '次日开盘')
    expect(env.draft(A).next).toEqual({ day: '2026-12-28', open: '11.3', close: null })
    env.market.clock.set(at('2026-12-28T15:06'))
    await env.until(() => env.draft(A).next?.close != null, '次日收盘')
    expect(env.draft(A).next).toEqual({ day: '2026-12-28', open: '11.3', close: '11.6' })
    expect(env.draft(B).next).toBeNull()
  })
})

describe('打板：行情要能当委托依据', () => {
  const YESTERDAY = at('2026-12-24T14:00')
  const cases: [string, Partial<Quote24h>, string, string][] = [
    ['前一天的', { quoteTime: YESTERDAY }, 'stale', 'service.limitUp.quoteDay'],
    ['当天但过旧的', { quoteTime: OPEN - 120_000 }, 'stale', 'service.limitUp.quoteStale'],
    ['没有数据源时刻的', { quoteTime: undefined }, 'untimed', 'service.limitUp.quoteUntimed'],
    ['停牌的', { halted: true }, 'halted', 'service.limitUp.halted'],
    ['停牌、行情又是前一天的', { halted: true, quoteTime: YESTERDAY }, 'halted', 'service.limitUp.halted'],
    ['数据源说不设涨跌幅的', { limitUp: null, limitDown: null }, 'noLimit', 'service.limitUp.noLimit'],
    ['数据源没给涨停价的', { limitUp: undefined }, 'noLimit', 'service.limitUp.noLimit'],
    ['比本机时钟还晚的', { quoteTime: OPEN + 300_000 }, 'stale', 'service.limitUp.quoteStale'],
    ['数据源的涨停价跟规则表对不上的', { limitUp: 12 }, 'limitOff', 'service.limitUp.limitOff'],
  ]
  it.each(cases)('%s：不写单，候选写明原因', async (_, patch, skip) => {
    const market = createMarket()
    market.patch = patch
    const env = await ready(rule(), { market })
    expect(env.state().drafts).toEqual([])
    expect(env.state().scans[0]!.candidates.map((item) => item.skip)).toEqual([skip, skip])
  })

  it.each(cases)('%s：写好的草稿也确认不了，写明原因', async (_, patch, _skip, id) => {
    const env = await ready()
    const pass = await env.pass(env.draft())
    env.market.patch = patch
    expect((await env.confirm([env.draft()], pass)).items[0]).toMatchObject({ result: 'refused', message: { id } })
    expect((await env.review(env.draft())).failed).toMatchObject([{ message: { id } }])
    expect(env.spy.calls.submit).toEqual([])
    expect(env.draft().state).toBe('draft')
  })

  it('草稿上的行情时刻是数据源的，不是收到的', async () => {
    const market = createMarket()
    market.patch = { quoteTime: OPEN - 20_000 }
    const env = await ready(rule(), { market })
    expect(env.draft().quote.at).toBe(OPEN - 20_000)
  })

  it('午休时间不算旧：13:00 刚开盘，11:30 的行情还能用', async () => {
    const market = createMarket(at('2026-12-25T13:00'))
    market.patch = { quoteTime: at('2026-12-25T11:30') }
    market.asOf = at('2026-12-25T11:30')
    expect((await ready(rule(), { market })).state().drafts).toHaveLength(2)
  })

  it('有「能当委托依据」的报价口就只问它', async () => {
    const market = createMarket()
    const source = market.scope.resolve('cn', market.clock)! as Record<string, unknown>
    source.orderQuotes = source.subscribeQuotes
    source.subscribeQuotes = () => {
      throw new Error('不该问它')
    }
    const env = await ready(rule(), { market })
    expect(env.state().drafts).toHaveLength(2)
  })

  it('候选超过 50 只也逐批问完，后面的一样写单', async () => {
    const market = createMarket()
    const refs = Array.from({ length: 70 }, (_, i) => `6001${String(i).padStart(2, '0')}.XSHG`)
    market.tables['cn.limitUp'] = refs.map((symbol, i) => ({
      symbol,
      name: `票${i}`,
      streak: 1,
      firstSealedAt: at('2026-12-25T09:35') + i * 1000,
    }))
    // 前 60 只此刻都没封着，轮到后面的才写得出单
    for (const [i, ref] of refs.entries()) market.quotes.set(ref, i < 60 ? 10.5 : 11)
    const env = await ready(rule(), { market })
    const skips = env.state().scans[0]!.candidates.map((item) => item.skip)
    expect(skips.slice(0, 60).every((skip) => skip === 'moved')).toBe(true)
    expect(skips.slice(60)).toEqual([null, null, null, null, null, 'full', 'full', 'full', 'full', 'full'])
    expect(Math.max(...market.asked)).toBeLessThanOrEqual(50)
  })
})

describe('打板：进网关前后的每一步', () => {
  it('14:57 到 15:00 选票的表过了时也不下', async () => {
    const market = createMarket(at('2026-12-25T14:56'))
    const env = await ready(rule(), { market })
    const pass = await env.pass(env.draft())
    market.asOf = at('2026-12-25T14:50')
    market.clock.set(at('2026-12-25T14:58'))
    expect((await env.confirm([env.draft()], pass)).items[0]).toMatchObject({
      result: 'refused',
      message: { id: 'service.limitUp.tableStale' },
    })
    expect(env.spy.calls.submit).toEqual([])
  })

  it('核对以后入选理由与表的时刻一起换成新的', async () => {
    const env = await ready(rule({ streakMax: 3 }))
    const later = OPEN + 200_000
    env.market.tables['cn.limitUp'] = [{ symbol: A, name: '甲', streak: 2, firstSealedAt: at('2026-12-25T09:35') }]
    env.market.clock.set(later)
    await env.review(env.draft())
    expect(env.draft()).toMatchObject({ reasons: [{ kind: 'streak', value: 2 }], picked: true })
    expect(env.draft().asOf).toBeGreaterThanOrEqual(later)
  })

  it('先存「下单中」再进网关：送到场所的那一刻库里已经是下单中', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kv-limitup-'))
    dirs.push(dir)
    const path = join(dir, 'trading.sqlite')
    const seen: string[] = []
    const env = await ready(rule(), {
      path,
      decorate: (venue) => ({
        ...venue,
        submit: (...args: Parameters<Venue['submit']>) => {
          seen.push(storedDraft(path).state)
          return venue.submit(...args)
        },
      }),
    })
    await env.confirm([env.draft()])
    expect(seen).toEqual(['placing'])
  })

  it('停在「下单中」重启：台账里有委托就接上，没有就一直是结果未知，都不重下', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kv-limitup-'))
    dirs.push(dir)
    const path = join(dir, 'trading.sqlite')
    const env = await ready(rule(), { path })
    await env.confirm([env.draft(A)])
    const order = env.orders()[0]!.id
    env.trading.close()
    editDrafts(path, (draft) => ({ ...draft, state: 'placing', order: null }))
    const again = await boot(env.market, path)
    expect(again.draft(A)).toMatchObject({ state: 'placed', order })
    expect(again.draft(B)).toMatchObject({ state: 'placing', order: null })
    expect((await again.confirm([again.draft(B)])).items[0]!.result).toBe('refused')
    expect(again.spy.calls.submit).toEqual([])
  })

  it('草稿的账户不是现在选的、过了期的，都进不了网关', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kv-limitup-'))
    dirs.push(dir)
    const path = join(dir, 'trading.sqlite')
    const env = await ready(rule(), { path })
    env.trading.close()
    editDrafts(path, (draft) =>
      draft.symbol === A ? { ...draft, account: 'other' } : { ...draft, validUntil: OPEN - 1000, day: '2026-12-24' },
    )
    const again = await boot(env.market, path)
    expect((await again.confirm([again.draft(A)])).items[0]).toMatchObject({
      result: 'refused',
      message: { id: 'service.limitUp.account' },
    })
    expect((await again.confirm([again.draft(B)])).items[0]!.result).toBe('refused')
    expect(again.spy.calls.submit).toEqual([])
  })

  it('定时作废还没轮到、已经过了收盘或换了日子：确认自己也拦', async () => {
    for (const late of [at('2026-12-25T15:00'), at('2026-12-28T10:00')]) {
      const env = await ready()
      const draft = env.draft()
      const pass = await env.pass(draft)
      // 只挪时间，不触发定时：作废那一步没有跑过
      env.market.clock.now = () => late
      expect((await env.confirm([draft], pass)).items[0]).toMatchObject({
        result: 'refused',
        message: { id: 'service.limitUp.expired' },
      })
      expect(env.spy.calls.submit).toEqual([])
    }
  })

  it('重启后接不回来的单标「待核实」，不当排着队', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kv-limitup-'))
    dirs.push(dir)
    const path = join(dir, 'trading.sqlite')
    const env = await ready(rule(), { path })
    await env.confirm([env.draft()])
    expect(env.state().fills).toMatchObject([{ state: 'working', trouble: null }])
    env.trading.close()
    // 发出去还没收到场所回话就崩了
    edit(path, (db) =>
      db
        .prepare(
          "INSERT OR REPLACE INTO inflight(order_id, account_id, venue, sent_at, status) VALUES(?, ?, ?, ?, 'sending')",
        )
        .run(env.orders()[0]!.id, env.account, 'paper', OPEN),
    )
    const again = await boot(env.market, path)
    expect(again.state().fills).toMatchObject([{ state: 'working', trouble: 'unverified' }])
  })

  it('收盘撤单没撤成：写明没撤掉，隔 30 秒再撤，撤到为止', async () => {
    let refuse = true
    let tried = 0
    const env = await ready(rule(), {
      decorate: (venue) => ({
        ...venue,
        cancel: (...args: Parameters<Venue['cancel']>) => {
          tried += 1
          return refuse
            ? { ok: false, code: 'venue', message: { id: 'test.no', message: '撤不了' } }
            : venue.cancel(...args)
        },
      }),
    })
    await env.confirm([env.draft()])
    env.market.clock.set(at('2026-12-25T15:00'))
    await env.until(() => env.state().fills[0]?.trouble === 'overdue', '写明没撤掉')
    const first = tried
    env.market.clock.set(at('2026-12-25T15:00') + 10_000)
    expect(tried).toBe(first)
    refuse = false
    env.market.clock.set(at('2026-12-25T15:00') + 31_000)
    await env.until(() => env.state().fills[0]?.state === 'canceled', '后来撤掉了')
    expect(env.state().fills[0]!.trouble).toBeNull()
  })
})
