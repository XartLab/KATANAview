// SPDX-License-Identifier: AGPL-3.0-only
import type { Instrument } from '../instruments'
import { isTradingDay, limitPrices, localClock, rulesFor, sessionOf, boardOf, type TradingRules } from '../rules'
import {
  FLAGS,
  OHLCV_INTERVAL_NS,
  PRICE_STAT_TYPES,
  QUANTITY_STAT_TYPES,
  RECORD_SCHEMAS,
  RTYPE,
  STATUS_ACTIONS,
  STAT_TYPES,
  UNDEF_PRICE,
  UNDEF_STAT_QUANTITY,
  UNDEF_TIMESTAMP,
  encodeRecord,
  fromFixed,
  isKnownStatType,
  isOhlcvSchema,
  legacyIdOfVenue,
  parseInstrumentId,
  type RecordOf,
  type SchemaName,
} from '../wire/standard/index.ts'

// 一致性套件的不变量（#1613 第 7 条、决策记录 0044）：全是纯函数，输入是一批记录（和需要的上下文），输出违反了哪条、在哪一条记录上。
// 不碰数据源、不用测试框架，所以将来「体检命令」可以对真上游与本地仓库的数据跑同一份。
// 每条不变量的规则名（rule）就是 invariants.test.ts 里「故意坏的样本」的名字：每个规则名都有一个坏样本证明它会报。

export type Violation = { rule: string; message: string; index?: number }

const fail = (rule: string, message: string, index?: number): Violation => ({
  rule,
  message,
  ...(index === undefined ? {} : { index }),
})

const MS = 1_000_000n
const DAY_NS = 86_400_000_000_000n
const toMs = (ns: bigint) => Number(ns / MS)
const isoDate = (ns: bigint) => new Date(toMs(ns)).toISOString().slice(0, 10)

type Header = { hd: { rtype: number; ts_event: bigint; instrument: string } }
type Timed = Header & { ts_recv?: bigint; flags?: number }

// ---------- 每种记录都要过的：形状、标识、窗口、次序 ----------

export type Envelope = {
  schema: SchemaName
  instrument: string
  /** 历史请求的窗口 [start, end)；实时不给。 */
  window?: { start: bigint; end: bigint }
  /** 实时：ohlcv 允许同一个 ts_event 重复（走动中的那根被替换）。 */
  live?: boolean
}

/** 比较用的写法：bigint 写成字符串、键按字母序（两条记录字段一样、只是写的次序不同，算一样）。 */
export const canonicalJson = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) => {
    if (typeof v === 'bigint') return v.toString()
    if (v && typeof v === 'object' && !Array.isArray(v))
      return Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    return v
  })

/** 记录能写成线上形状、再解回来，而且解回来的跟原来一样（字段齐全、没有多余字段、定点整数在范围里、枚举合法）。 */
export function checkWireRoundTrip(schema: SchemaName, records: readonly unknown[]): Violation[] {
  const out: Violation[] = []
  const parser = RECORD_SCHEMAS[schema] as unknown as {
    safeParse(value: unknown): { success: boolean; data?: unknown; error?: { message: string } }
  }
  records.forEach((record, index) => {
    let wire: unknown
    try {
      wire = JSON.parse(JSON.stringify(encodeRecord(schema, record as RecordOf<typeof schema>)))
    } catch (error) {
      out.push(fail('schema', `写不成线上形状：${error instanceof Error ? error.message : String(error)}`, index))
      return
    }
    const parsed = parser.safeParse(wire)
    if (!parsed.success)
      out.push(fail('schema', `不符合 ${schema} 的定义：${parsed.error?.message.slice(0, 300)}`, index))
    else if (canonicalJson(parsed.data) !== canonicalJson(record)) out.push(fail('schema', '线上往返之后不一样', index))
  })
  return out
}

export function checkEnvelope(records: readonly Timed[], envelope: Envelope): Violation[] {
  const out: Violation[] = []
  const { schema, instrument, window, live } = envelope
  const interval = isOhlcvSchema(schema) ? OHLCV_INTERVAL_NS[schema] : null
  let previous: Timed | null = null
  records.forEach((record, index) => {
    const { hd } = record
    if (hd.instrument !== instrument)
      out.push(fail('instrument', `品种是 ${hd.instrument}，请求的是 ${instrument}`, index))
    if (hd.rtype !== RTYPE[schema])
      out.push(fail('rtype', `rtype 是 ${hd.rtype}，${schema} 应是 ${RTYPE[schema]}`, index))
    if (window && (hd.ts_event < window.start || hd.ts_event >= window.end))
      out.push(fail('window', `ts_event ${hd.ts_event} 不在 [${window.start}, ${window.end}) 里`, index))
    if (interval !== null && hd.ts_event % interval !== 0n)
      out.push(fail('aligned', `ts_event ${hd.ts_event} 不是 ${schema} 周期的整数倍（按 UTC 对齐）`, index))
    if (record.ts_recv !== undefined && hd.ts_event > record.ts_recv && !((record.flags ?? 0) & FLAGS.BAD_TS_RECV))
      out.push(fail('recv-before-event', 'ts_recv 早于 ts_event，却没有 BAD_TS_RECV 标记', index))
    if (previous) {
      if (interval !== null || schema === 'cn-adjust-factor') {
        // K 线与复权因子：一个时间一条；实时的 K 线允许重复同一个 ts_event（替换），但不许倒退。
        const bad = live && interval !== null ? hd.ts_event < previous.hd.ts_event : hd.ts_event <= previous.hd.ts_event
        if (bad)
          out.push(
            fail(
              'order',
              `ts_event 没有${live ? '不倒退' : '严格递增'}：${previous.hd.ts_event} → ${hd.ts_event}`,
              index,
            ),
          )
      } else if (record.ts_recv !== undefined && previous.ts_recv !== undefined && record.ts_recv < previous.ts_recv) {
        out.push(fail('order', `ts_recv 倒退：${previous.ts_recv} → ${record.ts_recv}`, index))
      }
    }
    previous = record
  })
  return out
}

// ---------- 品种 ----------

type DefinitionLike = RecordOf<'definition'>

/** 定义换成市场包里交易规则认的 Instrument（交易时段、涨跌幅按它查）。 */
export function instrumentOfDefinition(definition: DefinitionLike): Instrument {
  const venue = legacyIdOfVenue(definition.exchange) ?? definition.exchange.toLowerCase()
  return {
    ref: definition.hd.instrument,
    code: definition.raw_symbol,
    symbol: definition.raw_symbol,
    venue,
    category: (definition.x_asset_class ?? 'stocks') as Instrument['category'],
    product: (definition.x_product ?? 'spot') as Instrument['product'],
    base: definition.asset,
    quote: definition.currency,
    precision: definition.x_price_precision ?? 2,
    tickSize: fromFixed(definition.min_price_increment),
    ...(definition.x_name === undefined ? {} : { name: definition.x_name }),
    ...(definition.x_board === undefined ? {} : { board: definition.x_board }),
    ...(definition.x_flags === undefined ? {} : { flags: definition.x_flags }),
    ...(definition.x_kind === undefined ? {} : { kind: definition.x_kind }),
    ...(definition.x_listed_on === undefined ? {} : { listedOn: definition.x_listed_on }),
  }
}

/** 没有定义时，只靠品种 id 认出的最小 Instrument（场所与代码；板块按代码段认）。 */
export function instrumentOfId(id: string): Instrument | null {
  const parsed = parseInstrumentId(id)
  const venue = parsed && legacyIdOfVenue(parsed.venue)
  if (!parsed || !venue) return null
  const board = boardOf(venue, parsed.symbol)
  return {
    ref: id,
    code: parsed.symbol,
    symbol: parsed.symbol,
    venue,
    category: 'stocks',
    product: 'spot',
    base: parsed.symbol,
    quote: 'CNY',
    precision: 2,
    tickSize: 0.01,
    ...(board ? { board } : {}),
  }
}

// ---------- K 线 ----------

/** 任一周期的 K 线记录；各周期的字段相同，只有 rtype 不同。 */
export type OhlcvRecord = RecordOf<'ohlcv-1s' | 'ohlcv-1m' | 'ohlcv-1h' | 'ohlcv-1d'>

export function checkOhlcv(records: readonly OhlcvRecord[]): Violation[] {
  const out: Violation[] = []
  records.forEach((bar, index) => {
    const { open, high, low, close } = bar
    if (low > high) out.push(fail('ohlc-order', `最低 ${low} 高于最高 ${high}`, index))
    if (open < low || open > high) out.push(fail('ohlc-order', `开盘 ${open} 不在 [${low}, ${high}] 里`, index))
    if (close < low || close > high) out.push(fail('ohlc-order', `收盘 ${close} 不在 [${low}, ${high}] 里`, index))
    if (open <= 0n || high <= 0n || low <= 0n || close <= 0n) out.push(fail('positive-price', '价格要大于 0', index))
    if (bar.volume < 0n) out.push(fail('volume-nonneg', `成交量 ${bar.volume} 小于 0`, index))
  })
  return out
}

/** 按品种的交易规则查：K 线 / 逐笔落在开市的时段与交易日里。没有交易规则的场所（加密货币）不查。 */
export function checkCalendar(
  schema: SchemaName,
  records: readonly Header[],
  instrument: Instrument | null,
): Violation[] {
  const out: Violation[] = []
  if (!instrument) return out
  records.forEach((record, index) => {
    const ns = record.hd.ts_event
    const rules = rulesFor(instrument, toMs(ns))
    if (!rules) return
    if (schema === 'ohlcv-1d' || schema === 'cn-adjust-factor' || schema === 'cn-corporate-action') {
      // 日线与「某一天生效」的记录：ts_event 是交易日（当地日期）的 UTC 零点。
      if (ns % DAY_NS !== 0n) out.push(fail('calendar', 'ts_event 不是日期的 UTC 零点', index))
      else if (!isTradingDay(isoDate(ns), rules.calendar))
        out.push(fail('calendar', `${isoDate(ns)} 不是交易日`, index))
      return
    }
    const open = (time: number) => {
      const phase = sessionOf(instrument, time)?.phase
      return schema === 'trades'
        ? phase !== 'break' && phase !== 'closed'
        : phase === 'continuous' || phase === 'close_auction'
    }
    const start = toMs(ns)
    // 小时线的一根跨整点，只要这一小时里有开市的分钟就算；秒、分钟线按起点查。
    const length = schema === 'ohlcv-1h' ? 60 : 1
    let any = false
    for (let minute = 0; minute < length && !any; minute += 1) any = open(start + minute * 60_000)
    if (!any) out.push(fail('calendar', `${new Date(start).toISOString()} 不在开市的时段里`, index))
  })
  return out
}

type Statistic = RecordOf<'statistics'>
const dayOf = (statistic: Statistic) => isoDate(statistic.ts_ref)

export type LimitReport = { violations: Violation[]; checkedDays: string[]; exemptDays: string[] }

/**
 * 涨跌幅（A 股）：K 线的开高低收不超出源给的当日涨跌停价；涨跌停价本身要等于按交易规则（板块、ST、新股）从前收盘价算出来的（取到最小价位）。
 * 前收盘价、涨跌停价都由数据源以 statistics 给（X_PREV_CLOSE、UPPER_PRICE_LIMIT、LOWER_PRICE_LIMIT，ts_ref 是交易日），不从 K 线推：
 * 除权除息日、新股首日的前收盘价与昨收盘不同（深交所交易规则 5.2.3，条号沿用 rules.ts 的出处）。
 * 例外：规则里当天不设涨跌幅（新股上市前几个交易日，按定义里的上市日期算）记在 exemptDays，源不用给涨跌停价。
 */
export function checkPriceLimits(
  bars: readonly OhlcvRecord[],
  statistics: readonly Statistic[],
  instrument: Instrument,
): LimitReport {
  const violations: Violation[] = []
  const checkedDays = new Set<string>()
  const exemptDays = new Set<string>()
  const days = new Map<string, { up?: bigint; down?: bigint; prev?: bigint }>()
  for (const statistic of statistics) {
    if (statistic.update_action !== 1 || statistic.ts_ref === UNDEF_TIMESTAMP) continue
    const entry = days.get(dayOf(statistic)) ?? {}
    if (statistic.stat_type === STAT_TYPES.UPPER_PRICE_LIMIT) entry.up = statistic.price
    if (statistic.stat_type === STAT_TYPES.LOWER_PRICE_LIMIT) entry.down = statistic.price
    if (statistic.stat_type === STAT_TYPES.X_PREV_CLOSE) entry.prev = statistic.price
    days.set(dayOf(statistic), entry)
  }
  const formulaDone = new Set<string>()
  bars.forEach((bar, index) => {
    const time = toMs(bar.hd.ts_event)
    const rules = rulesFor(instrument, time)
    if (!rules) return
    const date = localClock(time, rules.timeZone).date
    if (rules.priceLimitPercent === null) {
      exemptDays.add(date)
      return
    }
    const day = days.get(date)
    if (day?.up === undefined || day.down === undefined || day.up === UNDEF_PRICE || day.down === UNDEF_PRICE) {
      if (!checkedDays.has(`missing:${date}`))
        violations.push(fail('price-limit-missing', `${date} 的涨跌停价没给`, index))
      checkedDays.add(`missing:${date}`)
      return
    }
    checkedDays.add(date)
    for (const [name, price] of [
      ['开', bar.open],
      ['高', bar.high],
      ['低', bar.low],
      ['收', bar.close],
    ] as const) {
      if (price > day.up || price < day.down)
        violations.push(fail('price-limit', `${date} ${name} ${price} 超出涨跌停 [${day.down}, ${day.up}]`, index))
    }
    if (!formulaDone.has(date) && day.prev !== undefined) {
      formulaDone.add(date)
      const tick = rules.tickSize ?? instrument.tickSize
      const expected = limitPrices(rules as Pick<TradingRules, 'priceLimitPercent'>, fromFixed(day.prev), tick)
      if (expected) {
        const gotUp = Math.round(fromFixed(day.up) / tick)
        const gotDown = Math.round(fromFixed(day.down) / tick)
        if (gotUp !== Math.round(expected.up / tick) || gotDown !== Math.round(expected.down / tick))
          violations.push(
            fail(
              'price-limit-formula',
              `${date} 涨跌停价 [${fromFixed(day.down)}, ${fromFixed(day.up)}] 与按规则算的 [${expected.down}, ${expected.up}] 不符`,
              index,
            ),
          )
      }
    }
  })
  return {
    violations,
    checkedDays: [...checkedDays].filter((day) => !day.startsWith('missing:')),
    exemptDays: [...exemptDays],
  }
}

// ---------- 逐笔 ----------

export function checkTrades(records: readonly RecordOf<'trades'>[]): Violation[] {
  const out: Violation[] = []
  records.forEach((trade, index) => {
    if (trade.price <= 0n) out.push(fail('trade-price', `成交价 ${trade.price} 要大于 0`, index))
    if (trade.size <= 0n) out.push(fail('trade-size', `成交量 ${trade.size} 要大于 0`, index))
  })
  return out
}

// ---------- 盘口 ----------

type Book = RecordOf<'mbp-1'> | RecordOf<'mbp-10'>

export function checkBook(records: readonly Book[]): Violation[] {
  const out: Violation[] = []
  records.forEach((record, index) => {
    const { levels } = record
    let bidEnded = false
    let askEnded = false
    levels.forEach((level, at) => {
      const bidDefined = level.bid_px !== UNDEF_PRICE
      const askDefined = level.ask_px !== UNDEF_PRICE
      if (bidDefined && bidEnded) out.push(fail('book-gaps', `买盘第 ${at} 档有价，前面却有空档`, index))
      if (askDefined && askEnded) out.push(fail('book-gaps', `卖盘第 ${at} 档有价，前面却有空档`, index))
      if (!bidDefined) {
        bidEnded = true
        if (level.bid_sz !== 0n || level.bid_ct !== 0)
          out.push(fail('book-gaps', `买盘第 ${at} 档没有价，量与笔数要是 0`, index))
      } else if (level.bid_sz === 0n) out.push(fail('book-gaps', `买盘第 ${at} 档有价，量却是 0`, index))
      if (!askDefined) {
        askEnded = true
        if (level.ask_sz !== 0n || level.ask_ct !== 0)
          out.push(fail('book-gaps', `卖盘第 ${at} 档没有价，量与笔数要是 0`, index))
      } else if (level.ask_sz === 0n) out.push(fail('book-gaps', `卖盘第 ${at} 档有价，量却是 0`, index))
      if (at > 0) {
        const before = levels[at - 1]
        if (bidDefined && before.bid_px !== UNDEF_PRICE && level.bid_px >= before.bid_px)
          out.push(fail('book-sorted', `买盘第 ${at} 档价格没有比上一档低`, index))
        if (askDefined && before.ask_px !== UNDEF_PRICE && level.ask_px <= before.ask_px)
          out.push(fail('book-sorted', `卖盘第 ${at} 档价格没有比上一档高`, index))
      }
    })
    // 一次更新的中间状态可以交叉，事件的最后一条（LAST）不行。
    const best = levels[0]
    if (
      record.flags & FLAGS.LAST &&
      best.bid_px !== UNDEF_PRICE &&
      best.ask_px !== UNDEF_PRICE &&
      best.bid_px >= best.ask_px
    )
      out.push(fail('book-crossed', `最优买价 ${best.bid_px} 不低于最优卖价 ${best.ask_px}`, index))
    // 事件本身：新增 / 撤销要有价、有量、有方向，发生在 depth 档，新增之后那一档的价格就是事件价。
    if (record.action === 'R') {
      if (levels.some((level) => level.bid_px !== UNDEF_PRICE || level.ask_px !== UNDEF_PRICE))
        out.push(fail('book-event', 'R（清空）之后盘口应该是空的', index))
    } else if (record.action === 'A' || record.action === 'C' || record.action === 'M') {
      if (record.side === 'N' || record.price === UNDEF_PRICE || record.size === 0n)
        out.push(fail('book-event', `${record.action} 事件要有方向、价格和非零的量`, index))
      else if (record.depth >= levels.length)
        out.push(fail('book-event', `depth ${record.depth} 超出盘口的 ${levels.length} 档`, index))
      else if (record.action === 'A') {
        const level = levels[record.depth]
        const [px, sz] = record.side === 'B' ? [level.bid_px, level.bid_sz] : [level.ask_px, level.ask_sz]
        if (px !== record.price || sz < record.size)
          out.push(
            fail(
              'book-event',
              `新增 ${record.price} 之后 depth ${record.depth} 档应是这个价且量不少于 ${record.size}`,
              index,
            ),
          )
      }
    }
  })
  return out
}

// ---------- 品种定义、统计、状态 ----------

export function checkDefinition(definition: DefinitionLike): Violation[] {
  const out: Violation[] = []
  if (definition.hd.instrument !== `${definition.raw_symbol}.${definition.exchange}`)
    out.push(
      fail(
        'definition-id',
        `品种 id ${definition.hd.instrument} 与 raw_symbol.exchange（${definition.raw_symbol}.${definition.exchange}）不一致`,
      ),
    )
  if (definition.min_price_increment <= 0n) out.push(fail('definition-tick', '最小价位要大于 0'))
  else if (definition.x_price_precision !== undefined) {
    const grid = 10n ** BigInt(9 - definition.x_price_precision)
    if (definition.min_price_increment % grid !== 0n)
      out.push(
        fail(
          'definition-tick',
          `最小价位 ${definition.min_price_increment} 不是显示精度 ${definition.x_price_precision} 位小数的整数倍`,
        ),
      )
  }
  if (definition.x_qty_increment !== undefined && definition.x_qty_increment <= 0n)
    out.push(fail('definition-quantity', '数量步长要大于 0'))
  if (
    definition.expiration !== UNDEF_TIMESTAMP &&
    definition.activation !== UNDEF_TIMESTAMP &&
    definition.expiration <= definition.activation
  )
    out.push(fail('definition-lifetime', '到期时间要晚于上市（激活）时间'))
  const venue = legacyIdOfVenue(definition.exchange)
  if (venue === 'sse' || venue === 'szse' || venue === 'bse') {
    const board = boardOf(venue, definition.raw_symbol)
    const stock = (definition.x_kind ?? 'stock') === 'stock'
    if (board && definition.x_board !== undefined && definition.x_board !== board)
      out.push(fail('definition-board', `板块 ${definition.x_board} 与代码段认出的 ${board} 不一致`))
    if (board && stock && definition.x_board === undefined)
      out.push(fail('definition-board', `A 股股票要给 x_board（涨跌幅按它定），代码段认出的是 ${board}`))
  }
  return out
}

export function checkStatistics(records: readonly Statistic[]): Violation[] {
  const out: Violation[] = []
  const limits = new Map<string, { up?: bigint; down?: bigint }>()
  const dayBound = new Set<number>([
    STAT_TYPES.UPPER_PRICE_LIMIT,
    STAT_TYPES.LOWER_PRICE_LIMIT,
    STAT_TYPES.X_PREV_CLOSE,
    STAT_TYPES.CLOSE_PRICE,
    STAT_TYPES.SETTLEMENT_PRICE,
  ])
  records.forEach((record, index) => {
    const type = record.stat_type
    if (!isKnownStatType(type)) out.push(fail('stat-known', `不认识的统计类型 ${type}`, index))
    if (PRICE_STAT_TYPES.has(type) && record.price === UNDEF_PRICE)
      out.push(fail('stat-value', `统计 ${type} 要在 price 里给值`, index))
    if (QUANTITY_STAT_TYPES.has(type) && record.quantity === UNDEF_STAT_QUANTITY)
      out.push(fail('stat-value', `统计 ${type} 要在 quantity 里给值`, index))
    if (dayBound.has(type) && record.ts_ref === UNDEF_TIMESTAMP)
      out.push(fail('stat-ref', `统计 ${type} 要给 ts_ref（交易日）`, index))
    if (
      record.ts_ref !== UNDEF_TIMESTAMP &&
      (type === STAT_TYPES.UPPER_PRICE_LIMIT || type === STAT_TYPES.LOWER_PRICE_LIMIT)
    ) {
      const entry = limits.get(dayOf(record)) ?? {}
      if (type === STAT_TYPES.UPPER_PRICE_LIMIT) entry.up = record.price
      else entry.down = record.price
      limits.set(dayOf(record), entry)
    }
  })
  for (const [day, { up, down }] of limits) {
    if (up !== undefined && down !== undefined && (down <= 0n || up < down))
      out.push(fail('stat-limits', `${day} 的涨跌停价 [${down}, ${up}] 不合理（要 0 < 跌停 ≤ 涨停）`))
  }
  return out
}

/** 状态里 is_trading 与 action 要对得上（Y / N 与动作矛盾就报；~ 是不知道，不报）。 */
const TRADING_OF_ACTION: ReadonlyMap<number, 'Y' | 'N'> = new Map([
  [STATUS_ACTIONS.TRADING, 'Y'],
  [STATUS_ACTIONS.PRE_OPEN, 'N'],
  [STATUS_ACTIONS.HALT, 'N'],
  [STATUS_ACTIONS.PAUSE, 'N'],
  [STATUS_ACTIONS.SUSPEND, 'N'],
  [STATUS_ACTIONS.CLOSE, 'N'],
  [STATUS_ACTIONS.POST_CLOSE, 'N'],
  [STATUS_ACTIONS.NOT_AVAILABLE_FOR_TRADING, 'N'],
])

export function checkStatus(records: readonly RecordOf<'status'>[]): Violation[] {
  const out: Violation[] = []
  const known = new Set<number>(Object.values(STATUS_ACTIONS))
  records.forEach((record, index) => {
    if (!known.has(record.action)) out.push(fail('status-known', `不认识的状态 ${record.action}`, index))
    const expected = TRADING_OF_ACTION.get(record.action)
    if (expected && record.is_trading !== '~' && record.is_trading !== expected)
      out.push(
        fail(
          'status-trading',
          `状态 ${record.action} 时 is_trading 应是 ${expected}，给的是 ${record.is_trading}`,
          index,
        ),
      )
  })
  return out
}

// ---------- A 股扩展：除权除息与复权因子 ----------

type Action = RecordOf<'cn-corporate-action'>
type Factor = RecordOf<'cn-adjust-factor'>

/** 除权（息）参考价 =（前收 − 每股红利 + 配股价 × 每股配股）÷（1 + 每股送转 + 每股配股），交易所按最小价位四舍五入，所以差不超过半个价位。公式出处见 adjust.ts。 */
export function checkCorporateActions(actions: readonly Action[], tick: number): Violation[] {
  const out: Violation[] = []
  actions.forEach((action, index) => {
    const exact =
      (fromFixed(action.prev_close) -
        fromFixed(action.cash_per_share) +
        fromFixed(action.rights_price) * fromFixed(action.rights_per_share)) /
      (1 + fromFixed(action.bonus_per_share) + fromFixed(action.rights_per_share))
    if (Math.abs(fromFixed(action.reference_price) - exact) > tick / 2 + 1e-9)
      out.push(
        fail(
          'corp-reference',
          `参考价 ${fromFixed(action.reference_price)} 与公式算出的 ${exact} 差超过半个价位`,
          index,
        ),
      )
  })
  return out
}

/**
 * 复权因子只在除权除息日变：因子的生效日与除权除息事件的日期一一对应；每一项相对前一项的变化等于那天的前收 ÷ 参考价
 * （最早一项之前是 1）；没有变化的因子不该有记录。
 */
export function checkFactors(factors: readonly Factor[], actions: readonly Action[]): Violation[] {
  const out: Violation[] = []
  const byDay = new Map(actions.map((action) => [action.hd.ts_event, action]))
  let previous = 1_000_000_000n
  factors.forEach((factor, index) => {
    const action = byDay.get(factor.hd.ts_event)
    if (!action) {
      out.push(fail('factor-ex-date', `${isoDate(factor.hd.ts_event)} 没有除权除息事件，因子却变了`, index))
    } else {
      const ratio = fromFixed(action.prev_close) / fromFixed(action.reference_price)
      const got = fromFixed(factor.factor) / fromFixed(previous)
      if (Math.abs(got / ratio - 1) > 1e-6)
        out.push(
          fail(
            'factor-ratio',
            `${isoDate(factor.hd.ts_event)} 因子变化 ${got} 与 前收 ÷ 参考价 = ${ratio} 不符`,
            index,
          ),
        )
    }
    if (factor.factor === previous)
      out.push(fail('factor-ex-date', `${isoDate(factor.hd.ts_event)} 的因子没有变化，不该有记录`, index))
    previous = factor.factor
  })
  const factorDays = new Set(factors.map((factor) => factor.hd.ts_event))
  for (const action of actions) {
    if (!factorDays.has(action.hd.ts_event))
      out.push(fail('factor-ex-date', `${isoDate(action.hd.ts_event)} 有除权除息事件，因子没给`))
  }
  return out
}
