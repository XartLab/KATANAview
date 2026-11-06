// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { rulesFor } from '../rules'
import {
  DataSourceError,
  SCHEMA_INFO,
  SCHEMA_NAMES,
  UINT64_MAX,
  capabilitySchema,
  declares,
  isOhlcvSchema,
  parseInstrumentId,
  type DataSource,
  type RecordOf,
  type SchemaName,
} from '../wire/standard/index.ts'
import {
  checkBook,
  checkBookDeltas,
  checkCalendar,
  checkCorporateActions,
  checkDefinition,
  checkEnvelope,
  checkFactors,
  checkLiquidations,
  checkOhlcv,
  checkPriceLimits,
  checkStatistics,
  checkStatus,
  checkTrades,
  canonicalJson,
  checkWireRoundTrip,
  instrumentOfDefinition,
  instrumentOfId,
  type Violation,
} from './test-invariants.ts'

// 数据接口一致性套件（决策记录 0044）：任何数据源（内置、本地通达信、YAML 自定义源、以后的插件）要接入，就要过同一套。
// 用法：给一个「源的工厂」（create 造一个源，每个测试一个新的）和要问的窗口（cases），defineConformanceSuite 注册全部测试。
// 套件只认标准（wire/standard 的记录、DataSource 接口），不认源的内部；每条不变量在 invariants.ts，是纯函数，
// 这里负责去问源、拿回记录、把上下文（品种定义、涨跌停价、除权事件）备齐再交给它们。

/** 一个测试用的源，加上推动它的手段。 */
export type ConformanceRig = {
  source: DataSource
  /** 实时源按时钟走的，测试用它往前拨（毫秒）；真上游不需要。 */
  advance?: (ms: number) => void
  dispose?: () => void | Promise<void>
}

/** 历史：问 [start, end) 里的 schema，至少要有 minRecords 条（默认 1，防止「空也算过」）。 */
export type HistoryCase = { schema: SchemaName; instrument: string; start: bigint; end: bigint; minRecords?: number }
/** 实时：订阅后把时钟总共拨 advanceMs（每步 stepMs，默认 250），至少收到 minRecords 条（默认 1）。 */
export type LiveCase = {
  schema: SchemaName
  instrument: string
  advanceMs: number
  stepMs?: number
  minRecords?: number
}

export type ConformanceSubject = {
  name: string
  create: () => ConformanceRig | Promise<ConformanceRig>
  history: readonly HistoryCase[]
  live?: readonly LiveCase[]
}

const DAY_NS = 86_400_000_000_000n
const MAX_END = UINT64_MAX - 1n

const wire = canonicalJson
const tagged = (violations: Violation[], prefix: string): Violation[] =>
  violations.map((violation) => ({ ...violation, message: `${prefix}${violation.message}` }))

const request = <S extends SchemaName>(
  source: DataSource,
  schema: S,
  instrument: string,
  start: bigint,
  end: bigint,
  limit?: number,
): Promise<RecordOf<S>[]> => {
  if (!source.request) throw new Error('源没有 request')
  return source.request({ schema, instrument, start, end, ...(limit === undefined ? {} : { limit }) })
}

const rejectsWith = async (task: () => unknown, code: string): Promise<string | null> => {
  try {
    await task()
  } catch (error) {
    if (error instanceof DataSourceError && error.code === code) return null
    return `抛的不是 DataSourceError(${code})：${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`
  }
  return `应该抛 DataSourceError(${code})，却成功了`
}

/** 品种的最新一版定义（源没声明 definition 就是 null）；窗口取全部时间。 */
async function definitionOf(source: DataSource, instrument: string): Promise<RecordOf<'definition'> | null> {
  if (!declares(source, 'definition', 'history', instrument)) return null
  return (await request(source, 'definition', instrument, 0n, MAX_END)).at(-1) ?? null
}

/** 体检报告里列出但不判不合格的事：没核对的日子等。 */
export type ConformanceNote = { rule: string; message: string }
export type HistoryReport = { violations: Violation[]; notes: ConformanceNote[] }

const UNCHECKED_REASON = {
  'ex-rights': '源没给涨跌停价，当天除权除息，前收盘价是除权参考价，不能从昨收推',
  'no-previous': '源没给涨跌停价，窗口里没有前一个交易日的收盘价可推',
  'trading-gap': '源没给涨跌停价，前一个交易日没有日线（停牌后复牌首日等），不推',
  'not-daily': '源没给涨跌停价，又不是日线，没法推前收盘价',
} as const

const LOOKBACK_NS = 12n * DAY_NS

/** 取一段历史并按标准检查：形状、标识、窗口、次序，加上这个 schema 自己的不变量与需要的上下文。 */
export async function auditHistory(rig: ConformanceRig, c: HistoryCase): Promise<Violation[]> {
  return (await auditHistoryReport(rig, c)).violations
}

/** 同 auditHistory，另外列出「没核对」的事（notes）。 */
export async function auditHistoryReport(rig: ConformanceRig, c: HistoryCase): Promise<HistoryReport> {
  const { source } = rig
  const { schema, instrument, start, end } = c
  const notes: ConformanceNote[] = []
  if (!declares(source, schema, 'history', instrument))
    return { violations: [{ rule: 'case', message: `用例问了没声明的 ${schema} 历史（${instrument}）` }], notes }
  const records = await request(source, schema, instrument, start, end)
  const out: Violation[] = []
  if (records.length < (c.minRecords ?? 1))
    out.push({ rule: 'empty', message: `只有 ${records.length} 条，至少要 ${c.minRecords ?? 1}` })
  out.push(...checkWireRoundTrip(schema, records))
  out.push(...checkEnvelope(records as never, { schema, instrument, window: { start, end } }))

  const definition = await definitionOf(source, instrument)
  const instrumentInfo = definition ? instrumentOfDefinition(definition) : instrumentOfId(instrument)
  const tick = instrumentInfo?.tickSize ?? 0.01
  if (isOhlcvSchema(schema) || schema === 'trades' || schema === 'cn-adjust-factor' || schema === 'cn-corporate-action')
    out.push(...checkCalendar(schema, records as never, instrumentInfo))

  if (isOhlcvSchema(schema)) {
    out.push(...checkOhlcv(records as never))
    if (instrumentInfo && records.length > 0 && rulesFor(instrumentInfo, Number(start / 1_000_000n)) !== null) {
      // 涨跌停价、前收盘价按日产出，窗口可能只截到半天，取整天的；除权事件按窗口取。
      const from = (start / DAY_NS) * DAY_NS
      const to = ((end + DAY_NS - 1n) / DAY_NS) * DAY_NS
      const statistics = declares(source, 'statistics', 'history', instrument)
        ? await request(source, 'statistics', instrument, from, to)
        : []
      const actions = declares(source, 'cn-corporate-action', 'history', instrument)
        ? await request(source, 'cn-corporate-action', instrument, from, to)
        : []
      // 日线没有统计时要靠前一根的收盘价推前收盘，窗口的第一根往前多取一段当「前一根」。
      const before =
        schema === 'ohlcv-1d' && statistics.length === 0 && start > 0n
          ? await request(source, schema, instrument, start > LOOKBACK_NS ? start - LOOKBACK_NS : 0n, start)
          : []
      const report = checkPriceLimits([...before, ...records] as never, statistics, instrumentInfo, {
        actions,
        since: start,
      })
      out.push(...report.violations)
      for (const day of report.uncheckedDays)
        notes.push({
          rule: 'price-limit-unchecked',
          message: `${day.date} 的涨跌幅没核对（${UNCHECKED_REASON[day.reason]}）`,
        })
    }
  } else if (schema === 'trades') {
    out.push(...checkTrades(records as never))
  } else if (schema === 'x-liquidation') {
    out.push(...checkLiquidations(records as never))
  } else if (schema === 'x-book-delta') {
    out.push(...checkBookDeltas(records as never))
  } else if (schema === 'mbp-1' || schema === 'mbp-10') {
    out.push(...checkBook(records as never))
  } else if (schema === 'definition') {
    for (const record of records as RecordOf<'definition'>[]) out.push(...checkDefinition(record))
  } else if (schema === 'statistics') {
    out.push(...checkStatistics(records as never))
  } else if (schema === 'status') {
    out.push(...checkStatus(records as never))
  } else if (schema === 'cn-corporate-action') {
    out.push(...checkCorporateActions(records as never, tick))
  } else if (schema === 'cn-adjust-factor') {
    if (!declares(source, 'cn-corporate-action', 'history', instrument)) {
      out.push({ rule: 'factor-ex-date', message: '源给了复权因子，却没声明除权除息事件，没法核对因子只在除权日变' })
    } else {
      out.push(...checkFactors(records as never, await request(source, 'cn-corporate-action', instrument, start, end)))
    }
  }

  // 同一个问题问两次，答案一样（窗口都在过去）；窗口一切为二，两半拼起来等于整段；limit 取最早的那些。
  const again = await request(source, schema, instrument, start, end)
  if (wire(again) !== wire(records)) out.push({ rule: 'repeatable', message: '同一个请求问两次，答案不一样' })
  const middle = start + (end - start) / 2n
  if (middle > start && records.length > 0) {
    const [head, tail] = await Promise.all([
      request(source, schema, instrument, start, middle),
      request(source, schema, instrument, middle, end),
    ])
    if (wire([...head, ...tail]) !== wire(records))
      out.push({ rule: 'partition', message: '窗口一切为二，两半拼起来和整段不一样' })
  }
  if (records.length > 3) {
    const limited = await request(source, schema, instrument, start, end, 3)
    if (wire(limited) !== wire(records.slice(0, 3)))
      out.push({ rule: 'limit', message: 'limit 返回的不是最早的那几条' })
  }
  const prefix = `${schema} ${instrument}：`
  return {
    violations: tagged(out, prefix),
    notes: notes.map((note) => ({ ...note, message: `${prefix}${note.message}` })),
  }
}

/** 订阅一段时间，按标准检查收到的记录；退订之后不能再收到。 */
export async function auditLive(rig: ConformanceRig, c: LiveCase): Promise<Violation[]> {
  const { source } = rig
  const { schema, instrument } = c
  if (!declares(source, schema, 'live', instrument))
    return [{ rule: 'case', message: `用例订了没声明的 ${schema} 实时（${instrument}）` }]
  if (!source.subscribe) return [{ rule: 'capability', message: '声明了实时能力，源却没有 subscribe' }]
  if (!rig.advance) return [{ rule: 'case', message: '实时用例需要 rig.advance 推动时钟' }]
  const out: Violation[] = []
  const records: RecordOf<typeof schema>[] = []
  const stop = source.subscribe({ schema, instrument }, (batch) => records.push(...batch))
  const step = c.stepMs ?? 250
  for (let elapsed = 0; elapsed < c.advanceMs; elapsed += step) rig.advance(step)
  const received = records.length
  if (received < (c.minRecords ?? 1))
    out.push({ rule: 'live-empty', message: `只收到 ${received} 条，至少要 ${c.minRecords ?? 1}` })
  out.push(...checkWireRoundTrip(schema, records))
  out.push(...checkEnvelope(records as never, { schema, instrument, live: true }))
  if (isOhlcvSchema(schema)) {
    out.push(...checkOhlcv(records as never))
    out.push(...checkLiveBars(records as never))
  } else if (schema === 'trades') out.push(...checkTrades(records as never))
  else if (schema === 'x-liquidation') out.push(...checkLiquidations(records as never))
  else if (schema === 'x-book-delta') out.push(...checkBookDeltas(records as never))
  else if (schema === 'mbp-1' || schema === 'mbp-10') out.push(...checkBook(records as never))
  stop()
  rig.advance(c.advanceMs)
  if (records.length !== received)
    out.push({ rule: 'live-unsubscribe', message: `退订之后又收到 ${records.length - received} 条` })
  return tagged(out, `${schema} ${instrument} 实时：`)
}

/** 实时 K 线：同一个 ts_event 重复推是「走动中的那根被替换」，开盘不变、最高只升、最低只降、成交量只增。 */
export function checkLiveBars(bars: readonly RecordOf<'ohlcv-1m'>[]): Violation[] {
  const out: Violation[] = []
  bars.forEach((bar, index) => {
    const before = bars[index - 1]
    if (!before || before.hd.ts_event !== bar.hd.ts_event) return
    if (bar.open !== before.open) out.push({ rule: 'live-ohlcv-replace', message: '同一根的开盘价变了', index })
    if (bar.high < before.high) out.push({ rule: 'live-ohlcv-replace', message: '同一根的最高价降了', index })
    if (bar.low > before.low) out.push({ rule: 'live-ohlcv-replace', message: '同一根的最低价升了', index })
    if (bar.volume < before.volume) out.push({ rule: 'live-ohlcv-replace', message: '同一根的成交量减了', index })
  })
  return out
}

/** 能力声明本身：格式对、有对应方法、每一项都有用例覆盖；没声明的请求要被拒绝；不认识的品种、不对的窗口要报对的错。 */
export async function auditCapabilities(rig: ConformanceRig, subject: ConformanceSubject): Promise<Violation[]> {
  const { source } = rig
  const out: Violation[] = []
  const capabilities = source.capabilities()
  for (const capability of capabilities) {
    const parsed = capabilitySchema.safeParse(capability)
    if (!parsed.success)
      out.push({ rule: 'capability', message: `能力声明格式不对：${parsed.error.message.slice(0, 200)}` })
    if (!SCHEMA_INFO[capability.schema].implemented)
      out.push({ rule: 'capability', message: `${capability.schema} 在 v1 里只定义不实现，不该声明` })
    if (capability.mode === 'history' && !source.request)
      out.push({ rule: 'capability', message: '声明了历史，源没有 request' })
    if (capability.mode === 'live' && !source.subscribe)
      out.push({ rule: 'capability', message: '声明了实时，源没有 subscribe' })
    const covered = (capability.mode === 'history' ? subject.history : (subject.live ?? [])).some(
      (c) =>
        c.schema === capability.schema &&
        declares(source, c.schema, capability.mode, c.instrument) &&
        capability.venues.includes(parseInstrumentId(c.instrument)?.venue ?? ''),
    )
    if (!covered)
      out.push({
        rule: 'uncovered',
        message: `${capability.schema} ${capability.mode} 的 ${capability.venues.join('、')} 没有用例覆盖`,
      })
  }
  const first = subject.history[0]
  if (!first || !source.request) return out
  const undeclared = SCHEMA_NAMES.find((schema) => !declares(source, schema, 'history', first.instrument))
  if (undeclared) {
    const problem = await rejectsWith(
      () => request(source, undeclared, first.instrument, first.start, first.end),
      'unsupported',
    )
    if (problem) out.push({ rule: 'unsupported', message: `没声明的 ${undeclared} 历史：${problem}` })
  }
  const venue = parseInstrumentId(first.instrument)?.venue
  if (venue) {
    const problem = await rejectsWith(
      () => request(source, first.schema, `NOPE.${venue}`, first.start, first.end),
      'unknown_instrument',
    )
    if (problem) out.push({ rule: 'unknown-instrument', message: `不认识的品种：${problem}` })
  }
  const bad = await rejectsWith(
    () => request(source, first.schema, first.instrument, first.end, first.start),
    'bad_request',
  )
  if (bad) out.push({ rule: 'bad-window', message: `终点早于起点：${bad}` })
  const liveFirst = subject.live?.[0]
  if (liveFirst && source.subscribe) {
    const undeclaredLive = SCHEMA_NAMES.find((schema) => !declares(source, schema, 'live', liveFirst.instrument))
    if (undeclaredLive) {
      const problem = await rejectsWith(
        () => source.subscribe!({ schema: undeclaredLive, instrument: liveFirst.instrument }, () => {}),
        'unsupported',
      )
      if (problem) out.push({ rule: 'unsupported', message: `没声明的 ${undeclaredLive} 实时：${problem}` })
    }
  }
  return out
}

const render = (violations: Violation[]) =>
  violations.slice(0, 12).map((v) => `${v.rule}${v.index === undefined ? '' : `[${v.index}]`}：${v.message}`)

/** 注册一个源的全部一致性测试。 */
export function defineConformanceSuite(subject: ConformanceSubject): void {
  const rigs: ConformanceRig[] = []
  const make = async () => {
    const rig = await subject.create()
    rigs.push(rig)
    return rig
  }
  afterEach(async () => {
    for (const rig of rigs.splice(0)) await rig.dispose?.()
  })
  describe(`数据接口一致性：${subject.name}`, () => {
    it('能力声明：格式、方法、用例覆盖，没声明的被拒绝，错误报对', async () => {
      expect(render(await auditCapabilities(await make(), subject))).toEqual([])
    })
    for (const c of subject.history)
      it(`历史 ${c.schema} ${c.instrument}`, async () => {
        expect(render(await auditHistory(await make(), c))).toEqual([])
      })
    for (const c of subject.live ?? [])
      it(`实时 ${c.schema} ${c.instrument}`, async () => {
        expect(render(await auditLive(await make(), c))).toEqual([])
      })
  })
}
