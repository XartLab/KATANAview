// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import { createSimDataSource } from '../sim'
import { SIM_EPOCH } from '../sim/minute'
import { START, manualClock } from '../wire/test-support.ts'
import {
  FLAGS,
  STAT_TYPES,
  STATUS_ACTIONS,
  UNDEF_PRICE,
  UNDEF_TIMESTAMP,
  msToNs,
  type DataSource,
  type RecordOf,
  type SchemaName,
} from '../wire/standard/index.ts'
import {
  checkBook,
  checkCalendar,
  checkCorporateActions,
  checkDefinition,
  checkEnvelope,
  checkFactors,
  checkOhlcv,
  checkPriceLimits,
  checkStatistics,
  checkStatus,
  checkTrades,
  checkWireRoundTrip,
  instrumentOfDefinition,
  type Envelope,
  type Violation,
} from './test-invariants.ts'

// 每条不变量各有一个故意坏的样本（#1620 验收）：好样本取自模拟行情（先证明好样本不报这一条），坏样本是在好样本上改一处。
// 最后一个测试读 invariants.ts 与 suite.ts 的源码，要求里面每个规则名都出现在下面的表里，新增规则没有坏样本就红。

const at = (iso: string) => msToNs(Date.parse(iso))
const PERP = 'SIM1USDT-PERP.SIM'
const A = '004998.XSHE'
const MAIN = '605990.XSHG'
const DAY = 86_400_000_000_000n

const source: DataSource = createSimDataSource(manualClock(START))
const get = <S extends SchemaName>(schema: S, instrument: string, start: bigint, end: bigint) =>
  source.request!({ schema, instrument, start, end }) as Promise<RecordOf<S>[]>

/** 实时盘口：订阅一会儿，取回收到的记录。 */
async function liveBook(depth: 1 | 10): Promise<RecordOf<'mbp-10'>[]> {
  const clock = manualClock(START)
  const live = createSimDataSource(clock)
  const records: RecordOf<'mbp-10'>[] = []
  const stop = live.subscribe!({ schema: depth === 1 ? 'mbp-1' : 'mbp-10', instrument: PERP }, (batch) =>
    records.push(...(batch as RecordOf<'mbp-10'>[])),
  )
  for (let i = 0; i < 30; i += 1) clock.advance(100)
  stop()
  return records
}

const rules = (violations: Violation[]) => new Set(violations.map((v) => v.rule))

type Case = { rule: string; good: () => Promise<Violation[]>; bad: () => Promise<Violation[]> }
const cases: Case[] = []
const add = (rule: string, good: () => Promise<Violation[]>, bad: () => Promise<Violation[]>) =>
  cases.push({ rule, good, bad })

// ---------- 通用 ----------
const barsWindow = { start: at('2026-06-16T01:30:00Z'), end: at('2026-06-16T02:00:00Z') }
const bars = () => get('ohlcv-1m', A, barsWindow.start, barsWindow.end)
const envelope = (extra: Partial<Envelope> = {}): Envelope => ({
  schema: 'ohlcv-1m',
  instrument: A,
  window: barsWindow,
  ...extra,
})

add(
  'schema',
  async () => checkWireRoundTrip('ohlcv-1m', await bars()),
  async () => {
    const [bar] = await bars()
    return [
      ...checkWireRoundTrip('ohlcv-1m', [{ ...bar, extra: 1 }]),
      ...checkWireRoundTrip('ohlcv-1m', [{ ...bar, open: 2n ** 63n }]),
    ]
  },
)
add(
  'instrument',
  async () => checkEnvelope(await bars(), envelope()),
  async () =>
    checkEnvelope(
      (await bars()).map((b) => ({ ...b, hd: { ...b.hd, instrument: MAIN } })),
      envelope(),
    ),
)
add(
  'rtype',
  async () => checkEnvelope(await bars(), envelope()),
  async () =>
    checkEnvelope(
      (await bars()).map((b) => ({ ...b, hd: { ...b.hd, rtype: 0x20 } })),
      envelope(),
    ),
)
add(
  'window',
  async () => checkEnvelope(await bars(), envelope()),
  async () =>
    checkEnvelope(
      await bars(),
      envelope({ window: { start: barsWindow.start, end: barsWindow.start + 60_000_000_000n } }),
    ),
)
add(
  'aligned',
  async () => checkEnvelope(await bars(), envelope()),
  async () =>
    checkEnvelope(
      (await bars()).map((b) => ({ ...b, hd: { ...b.hd, ts_event: b.hd.ts_event + 1n } })),
      envelope({ window: undefined }),
    ),
)
add(
  'order',
  async () => checkEnvelope(await bars(), envelope()),
  async () => checkEnvelope([...(await bars())].reverse(), envelope()),
)
add(
  'recv-before-event',
  async () =>
    checkEnvelope(await get('trades', PERP, at('2026-10-06T12:00:00Z'), at('2026-10-06T12:00:05Z')), {
      schema: 'trades',
      instrument: PERP,
    }),
  async () => {
    const trades = await get('trades', PERP, at('2026-10-06T12:00:00Z'), at('2026-10-06T12:00:05Z'))
    return checkEnvelope(
      trades.map((t) => ({ ...t, flags: 0, ts_recv: t.hd.ts_event - 1n })),
      { schema: 'trades', instrument: PERP },
    )
  },
)

// ---------- K 线 ----------
add(
  'ohlc-order',
  async () => checkOhlcv(await bars()),
  async () => checkOhlcv((await bars()).map((b) => ({ ...b, high: b.low - 1n }))),
)
add(
  'positive-price',
  async () => checkOhlcv(await bars()),
  async () => checkOhlcv((await bars()).map((b) => ({ ...b, low: 0n, open: 0n }))),
)
add(
  'volume-nonneg',
  async () => checkOhlcv(await bars()),
  async () => checkOhlcv((await bars()).map((b) => ({ ...b, volume: -1n }))),
)

const aShare = async () =>
  instrumentOfDefinition((await get('definition', A, msToNs(SIM_EPOCH), at('2026-10-06T12:00:00Z')))[0])
add(
  'calendar',
  async () => checkCalendar('ohlcv-1m', await bars(), await aShare()),
  async () => {
    const [bar] = await bars()
    // 2026-06-16 12:00（当地）是午休；2026-06-13 是周六。
    const lunch = { ...bar, hd: { ...bar.hd, ts_event: at('2026-06-16T04:00:00Z') } }
    const saturday = { ...bar, hd: { ...bar.hd, ts_event: at('2026-06-13T02:00:00Z') } }
    return checkCalendar('ohlcv-1m', [lunch, saturday], await aShare())
  },
)

// 涨跌停：2026-06-08 起两周的日线加统计
const dayWindow = { start: at('2026-06-08T00:00:00Z'), end: at('2026-06-20T00:00:00Z') }
const limitInputs = async () => ({
  days: await get('ohlcv-1d', A, dayWindow.start, dayWindow.end),
  stats: await get('statistics', A, dayWindow.start, dayWindow.end),
  instrument: await aShare(),
})
add(
  'price-limit-missing',
  async () => {
    const { days, stats, instrument } = await limitInputs()
    return checkPriceLimits(days, stats, instrument).violations
  },
  async () => {
    const { days, stats, instrument } = await limitInputs()
    return checkPriceLimits(
      days,
      stats.filter((s) => s.stat_type !== STAT_TYPES.UPPER_PRICE_LIMIT),
      instrument,
    ).violations
  },
)
add(
  'price-limit',
  async () => {
    const { days, stats, instrument } = await limitInputs()
    return checkPriceLimits(days, stats, instrument).violations
  },
  async () => {
    const { days, stats, instrument } = await limitInputs()
    return checkPriceLimits(
      days.map((d) => ({ ...d, high: d.high * 2n })),
      stats,
      instrument,
    ).violations
  },
)
add(
  'price-limit-formula',
  async () => {
    const { days, stats, instrument } = await limitInputs()
    return checkPriceLimits(days, stats, instrument).violations
  },
  async () => {
    const { days, stats, instrument } = await limitInputs()
    const shifted = stats.map((s) =>
      s.stat_type === STAT_TYPES.UPPER_PRICE_LIMIT ? { ...s, price: s.price + 500_000_000n } : s,
    )
    return checkPriceLimits(days, shifted, instrument).violations
  },
)

// ---------- 逐笔 ----------
const trades = () => get('trades', PERP, at('2026-10-06T12:00:00Z'), at('2026-10-06T12:00:05Z'))
add(
  'trade-price',
  async () => checkTrades(await trades()),
  async () => checkTrades((await trades()).map((t) => ({ ...t, price: 0n }))),
)
add(
  'trade-size',
  async () => checkTrades(await trades()),
  async () => checkTrades((await trades()).map((t) => ({ ...t, size: 0n }))),
)

// ---------- 盘口 ----------
const lastOf = (records: RecordOf<'mbp-10'>[]) =>
  records.filter((r) => r.flags & FLAGS.LAST && r.action !== 'R' && r.levels[1].bid_px !== UNDEF_PRICE)
const level = (record: RecordOf<'mbp-10'>, at: number, patch: Partial<RecordOf<'mbp-10'>['levels'][number]>) => ({
  ...record,
  levels: record.levels.map((l, i) => (i === at ? { ...l, ...patch } : l)),
})
add(
  'book-sorted',
  async () => checkBook(await liveBook(10)),
  async () => {
    const [record] = lastOf(await liveBook(10))
    return checkBook([level(record, 1, { bid_px: record.levels[0].bid_px + 1n })])
  },
)
add(
  'book-gaps',
  async () => checkBook(await liveBook(10)),
  async () => {
    const [record] = lastOf(await liveBook(10))
    return checkBook([level(record, 0, { bid_px: UNDEF_PRICE, bid_sz: 0n }), level(record, 2, { ask_sz: 0n })])
  },
)
add(
  'book-crossed',
  async () => checkBook(await liveBook(10)),
  async () => {
    const [record] = lastOf(await liveBook(10))
    return checkBook([level(record, 0, { ask_px: record.levels[0].bid_px })])
  },
)
add(
  'book-event',
  async () => checkBook(await liveBook(10)),
  async () => {
    const adds = (await liveBook(10)).filter((r) => r.action === 'A' && r.depth < 10)
    const record = adds[adds.length - 1]
    return checkBook([
      { ...record, price: record.price + 1n },
      { ...record, depth: 10 },
      { ...record, side: 'N' as const },
    ])
  },
)

// ---------- 品种定义 ----------
const definition = async () => (await get('definition', A, msToNs(SIM_EPOCH), at('2026-10-06T12:00:00Z')))[0]
const perp = async () => (await get('definition', PERP, msToNs(SIM_EPOCH), at('2026-10-06T12:00:00Z')))[0]
add(
  'definition-id',
  async () => checkDefinition(await definition()),
  async () => checkDefinition({ ...(await definition()), raw_symbol: '000000' }),
)
add(
  'definition-tick',
  async () => checkDefinition(await perp()),
  async () => {
    const d = await perp()
    // SIM1 显示 1 位小数；最小价位 0.05 不是 0.1 的整数倍，0 更不行。
    return [
      ...checkDefinition({ ...d, min_price_increment: 0n }),
      ...checkDefinition({ ...d, min_price_increment: 50_000_000n }),
    ]
  },
)
add(
  'definition-quantity',
  async () => checkDefinition(await perp()),
  async () => checkDefinition({ ...(await perp()), x_qty_increment: 0n }),
)
add(
  'definition-lifetime',
  async () => checkDefinition({ ...(await perp()), activation: 5n, expiration: 9n }),
  async () => checkDefinition({ ...(await perp()), activation: 9n, expiration: 5n }),
)
add(
  'definition-board',
  async () => checkDefinition(await definition()),
  async () => {
    const d = await definition()
    const { x_board: _board, ...without } = d
    return [...checkDefinition({ ...d, x_board: 'star' }), ...checkDefinition(without)]
  },
)

// ---------- 统计与状态 ----------
const stats = () => get('statistics', A, dayWindow.start, dayWindow.end)
add(
  'stat-known',
  async () => checkStatistics(await stats()),
  async () => checkStatistics((await stats()).map((s) => ({ ...s, stat_type: 9999 }))),
)
add(
  'stat-value',
  async () => checkStatistics(await stats()),
  async () => checkStatistics((await stats()).map((s) => ({ ...s, price: UNDEF_PRICE }))),
)
add(
  'stat-ref',
  async () => checkStatistics(await stats()),
  async () => checkStatistics((await stats()).map((s) => ({ ...s, ts_ref: UNDEF_TIMESTAMP }))),
)
add(
  'stat-limits',
  async () => checkStatistics(await stats()),
  async () =>
    checkStatistics(
      (await stats()).map((s) => (s.stat_type === STAT_TYPES.UPPER_PRICE_LIMIT ? { ...s, price: 1n } : s)),
    ),
)
const status = () => get('status', A, at('2026-06-15T00:00:00Z'), at('2026-06-17T00:00:00Z'))
add(
  'status-known',
  async () => checkStatus(await status()),
  async () => checkStatus((await status()).map((s) => ({ ...s, action: 99 }))),
)
add(
  'status-trading',
  async () => checkStatus(await status()),
  async () =>
    checkStatus((await status()).map((s) => ({ ...s, action: STATUS_ACTIONS.TRADING, is_trading: 'N' as const }))),
)

// ---------- A 股扩展 ----------
const exWindow = { start: at('2026-06-01T00:00:00Z'), end: at('2026-07-01T00:00:00Z') }
const actions = () => get('cn-corporate-action', A, exWindow.start, exWindow.end)
const factors = () => get('cn-adjust-factor', A, exWindow.start, exWindow.end)
add(
  'corp-reference',
  async () => checkCorporateActions(await actions(), 0.01),
  async () =>
    checkCorporateActions(
      (await actions()).map((a) => ({ ...a, reference_price: a.reference_price + 1_000_000_000n })),
      0.01,
    ),
)
add(
  'factor-ex-date',
  async () => checkFactors(await factors(), await actions()),
  async () => {
    const [factor] = await factors()
    // 因子在没有除权事件的一天变了；有除权事件的一天因子没给；因子没变却有记录。
    const moved = { ...factor, hd: { ...factor.hd, ts_event: factor.hd.ts_event + DAY } }
    const same = [factor, { ...factor, hd: { ...factor.hd, ts_event: factor.hd.ts_event + 2n * DAY } }]
    return [
      ...checkFactors([moved], await actions()),
      ...checkFactors([], await actions()),
      ...checkFactors(same, await actions()),
    ]
  },
)
add(
  'factor-ratio',
  async () => checkFactors(await factors(), await actions()),
  async () =>
    checkFactors(
      (await factors()).map((f) => ({ ...f, factor: (f.factor * 11n) / 10n })),
      await actions(),
    ),
)

describe('每条不变量有一个故意坏的样本（好样本不报、坏样本报）', () => {
  it.each(cases)('$rule', async ({ rule, good, bad }) => {
    expect(rules(await good()), `好样本不该报 ${rule}`).not.toContain(rule)
    expect(rules(await bad()), `坏样本要报 ${rule}`).toContain(rule)
  })

  it('invariants.ts 里的每个规则名都有坏样本', () => {
    const here = new Set(cases.map((c) => c.rule))
    const text = readFileSync(new URL('./test-invariants.ts', import.meta.url), 'utf8')
    const named = [...text.matchAll(/fail\('([a-z-]+)'/g)].map((m) => m[1])
    expect(named.length).toBeGreaterThan(25)
    for (const rule of named) expect(here.has(rule), `规则 ${rule} 没有坏样本`).toBe(true)
  })

  it('不是空转：模拟 A 股的涨跌停核对了好几天，新股例外有明确的日子', async () => {
    const { days, stats: statistics, instrument } = await limitInputs()
    const report = checkPriceLimits(days, statistics, instrument)
    expect(report.violations).toEqual([])
    expect(report.checkedDays.length).toBeGreaterThanOrEqual(5)
    // 上市日期在窗口里的新股（2026-06-10 上市）：前 5 个交易日（10、11、12、15、16 日）不设涨跌幅，列为例外，不要求涨跌停价。
    const listed = { ...instrument, listedOn: '2026-06-10' }
    const exempt = checkPriceLimits(days, [], listed)
    expect(exempt.exemptDays.sort()).toEqual(['2026-06-10', '2026-06-11', '2026-06-12', '2026-06-15', '2026-06-16'])
  })
})
