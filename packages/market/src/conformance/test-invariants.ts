// SPDX-License-Identifier: AGPL-3.0-only
import type { Instrument } from '../instruments'
import {
  isTradingDay,
  limitPrices,
  localClock,
  previousTradingDay,
  rulesFor,
  sessionOf,
  boardOf,
  type TradingRules,
} from '../rules'
import {
  FIXED_SCALE,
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
  toFixed,
  isKnownStatType,
  isOhlcvSchema,
  isKnownVenue,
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
  /** 内置登记表以外、这个源另外认的场所（用户登记的，#2258）。 */
  venues?: readonly string[]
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
  // 品种 id 是「代码.场所」，场所在登记表里（决策记录 0044 第 3 条）；请求的 id 不合格，源不该接。
  const parsed = parseInstrumentId(instrument)
  if (!parsed || !(isKnownVenue(parsed.venue) || envelope.venues?.includes(parsed.venue)))
    out.push(fail('instrument-id', `品种 id 要是「代码.场所」且场所已登记：${instrument}`))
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
  const venue = definition.exchange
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
  const venue = parsed?.venue
  if (!parsed || !venue || !isKnownVenue(venue)) return null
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
    const buy = bar.x_buy_volume
    // 主动买入量是成交量的一部分：0 ≤ x_buy_volume ≤ volume。数量类型本身不许负，这里查「比总量还多」。
    if (buy !== undefined && (buy < 0n || buy > bar.volume))
      out.push(fail('buy-volume-range', `主动买入量 ${buy} 不在 [0, 成交量 ${bar.volume}] 里`, index))
    const { x_amount: amount } = bar
    if (amount !== undefined) {
      // 成交额是每一笔「价 × 量」之和，每笔的价都在 [最低, 最高] 里，所以成交额在 [最低 × 量, 最高 × 量] 里；
      // 定点相乘要除以 FIXED_SCALE，转换层向下取整，所以两头各容 1 个定点单位。成交额与成交量有一个是 0 另一个也得是 0。
      if (
        amount * FIXED_SCALE < low * bar.volume - FIXED_SCALE ||
        amount * FIXED_SCALE > high * bar.volume + FIXED_SCALE
      )
        out.push(fail('amount-range', `成交额 ${amount} 不在 [最低 × 量, 最高 × 量] 里（量 ${bar.volume}）`, index))
      if ((amount === 0n) !== (bar.volume === 0n))
        out.push(fail('amount-zero', `成交额 ${amount} 与成交量 ${bar.volume} 一个是 0、一个不是`, index))
    }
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

export type UncheckedDay = { date: string; reason: 'ex-rights' | 'no-previous' | 'trading-gap' | 'not-daily' }
export type LimitReport = {
  violations: Violation[]
  /** 用源给的涨跌停价核对的日子。 */
  checkedDays: string[]
  /** 源没给涨跌停价，由前一根日线的收盘价推出前收盘、再按规则算出涨跌停价核对的日子。 */
  derivedDays: string[]
  /** 两样都没有、没核对的日子（不判不合格，体检报告里列出）。 */
  uncheckedDays: UncheckedDay[]
  /** 规则里当天不设涨跌幅（新股上市前几个交易日，按定义里的上市日期算）。 */
  exemptDays: string[]
}

/**
 * 涨跌幅（A 股）：K 线的开高低收不超出当日涨跌停价。每一天按下面的次序找涨跌停价，找到哪条用哪条：
 * 1. 源以 statistics 给了涨跌停价（UPPER_PRICE_LIMIT、LOWER_PRICE_LIMIT，ts_ref 是交易日）：用它核对 K 线；
 *    源同时给了前收盘价（X_PREV_CLOSE）的，再核对涨跌停价本身等于按规则（板块、ST）从前收盘价算出来的（取到最小价位）。
 * 2. 没给：当天有除权除息（actions 里有这一天）的不推，前收盘价是除权参考价、不是昨收盘（深交所交易规则 5.2.3），记「未核对」。
 * 3. 否则日线（ohlcv-1d）取同一序列里紧挨着的前一个交易日那一根的收盘价当前收盘价，按规则算涨跌停价核对；前一个交易日没有这一根
 *    （停牌后复牌首日、窗口的第一根）不推，记「未核对」。
 * 4. 分钟线等非日线又没给涨跌停价的，记「未核对」。
 * 算涨跌停价的规则与取整（前收盘价 ×（1 ± 涨跌幅），四舍五入到最小价位）就是 rules.ts 的 limitPrices，出处在那里
 * （深交所《交易规则（2026年修订）》3.3.14、3.3.19；各板块的涨跌幅比例见 RULE_LAYERS）。
 * bars 里早于 since（ts_event）的只当「前一根」用，不核对也不记录，用来给窗口的第一天补前收盘价。
 */
export function checkPriceLimits(
  bars: readonly OhlcvRecord[],
  statistics: readonly Statistic[],
  instrument: Instrument,
  options: { actions?: readonly RecordOf<'cn-corporate-action'>[]; since?: bigint } = {},
): LimitReport {
  const violations: Violation[] = []
  const checkedDays = new Set<string>()
  const derivedDays = new Set<string>()
  const exemptDays = new Set<string>()
  const unchecked = new Map<string, UncheckedDay>()
  const days = new Map<string, { up?: bigint; down?: bigint; prev?: bigint }>()
  for (const statistic of statistics) {
    if (statistic.update_action !== 1 || statistic.ts_ref === UNDEF_TIMESTAMP) continue
    const entry = days.get(dayOf(statistic)) ?? {}
    if (statistic.stat_type === STAT_TYPES.UPPER_PRICE_LIMIT) entry.up = statistic.price
    if (statistic.stat_type === STAT_TYPES.LOWER_PRICE_LIMIT) entry.down = statistic.price
    if (statistic.stat_type === STAT_TYPES.X_PREV_CLOSE) entry.prev = statistic.price
    days.set(dayOf(statistic), entry)
  }
  const exRightsDays = new Set((options.actions ?? []).map((action) => isoDate(action.hd.ts_event)))
  const closes = new Map<string, bigint>()
  for (const bar of bars)
    if (bar.hd.rtype === RTYPE['ohlcv-1d']) {
      const rules = rulesFor(instrument, toMs(bar.hd.ts_event))
      if (rules) closes.set(localClock(toMs(bar.hd.ts_event), rules.timeZone).date, bar.close)
    }
  const formulaDone = new Set<string>()
  const compare = (date: string, bar: OhlcvRecord, up: bigint, down: bigint, rule: string, index: number) => {
    for (const [name, price] of [
      ['开', bar.open],
      ['高', bar.high],
      ['低', bar.low],
      ['收', bar.close],
    ] as const) {
      if (price > up || price < down)
        violations.push(fail(rule, `${date} ${name} ${price} 超出涨跌停 [${down}, ${up}]`, index))
    }
  }
  bars.forEach((bar, index) => {
    if (options.since !== undefined && bar.hd.ts_event < options.since) return
    const time = toMs(bar.hd.ts_event)
    const rules = rulesFor(instrument, time)
    if (!rules) return
    const date = localClock(time, rules.timeZone).date
    if (rules.priceLimitPercent === null) {
      exemptDays.add(date)
      return
    }
    const tick = rules.tickSize ?? instrument.tickSize
    const day = days.get(date)
    if (day?.up !== undefined && day.down !== undefined && day.up !== UNDEF_PRICE && day.down !== UNDEF_PRICE) {
      checkedDays.add(date)
      compare(date, bar, day.up, day.down, 'price-limit', index)
      if (!formulaDone.has(date) && day.prev !== undefined) {
        formulaDone.add(date)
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
      return
    }
    const skip = (reason: UncheckedDay['reason']) => {
      if (!unchecked.has(date)) unchecked.set(date, { date, reason })
    }
    if (exRightsDays.has(date)) return skip('ex-rights')
    if (bar.hd.rtype !== RTYPE['ohlcv-1d']) return skip('not-daily')
    const before = closes.get(previousTradingDay(date, rules.calendar))
    if (before === undefined)
      return skip([...closes.keys()].some((earlier) => earlier < date) ? 'trading-gap' : 'no-previous')
    const expected = limitPrices(rules as Pick<TradingRules, 'priceLimitPercent'>, fromFixed(before), tick)
    if (!expected) return skip('no-previous')
    derivedDays.add(date)
    compare(date, bar, toFixed(expected.up), toFixed(expected.down), 'price-limit-derived', index)
  })
  return {
    violations,
    checkedDays: [...checkedDays],
    derivedDays: [...derivedDays],
    uncheckedDays: [...unchecked.values()].filter((day) => !checkedDays.has(day.date) && !derivedDays.has(day.date)),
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

// ---------- 强平 ----------

export function checkLiquidations(records: readonly RecordOf<'x-liquidation'>[]): Violation[] {
  const out: Violation[] = []
  const ids = new Set<string>()
  records.forEach((record, index) => {
    if (record.price <= 0n) out.push(fail('liquidation-price', `强平价 ${record.price} 要大于 0`, index))
    if (record.size <= 0n) out.push(fail('liquidation-size', `强平量 ${record.size} 要大于 0`, index))
    const id = record.x_trade_id
    if (id !== undefined) {
      if (ids.has(id)) out.push(fail('liquidation-id', `强平编号 ${id} 重复`, index))
      ids.add(id)
    }
  })
  return out
}

// ---------- 全深度盘口增量 ----------

/**
 * 重放 x-book-delta：按价位设绝对量，量为 0 删掉这一档。检查：次序（sequence 严格递增、ts_event 不倒退）、一次更新（以 LAST 结尾）
 * 的记录同一个 ts_event、同是或同不是快照，流从快照开始，快照里没有量为 0 的价位，删掉的价位原来要在盘里，每次更新之后盘口不交叉。
 */
export function checkBookDeltas(records: readonly RecordOf<'x-book-delta'>[]): Violation[] {
  const out: Violation[] = []
  const book = { A: new Map<bigint, bigint>(), B: new Map<bigint, bigint>() }
  let group: RecordOf<'x-book-delta'>[] = []
  let previous: RecordOf<'x-book-delta'> | null = null
  let started = false
  records.forEach((record, index) => {
    if (record.price <= 0n) out.push(fail('delta-price', `价位 ${record.price} 要大于 0`, index))
    if (previous) {
      if (record.sequence <= previous.sequence)
        out.push(fail('delta-sequence', `sequence 没有严格递增：${previous.sequence} → ${record.sequence}`, index))
      if (record.hd.ts_event < previous.hd.ts_event)
        out.push(fail('delta-time', `ts_event 倒退：${previous.hd.ts_event} → ${record.hd.ts_event}`, index))
    }
    const first = group[0]
    if (first) {
      if (record.hd.ts_event !== first.hd.ts_event)
        out.push(fail('delta-group', '同一次更新（到 LAST 为止）的记录 ts_event 不一样', index))
      if ((record.flags & FLAGS.SNAPSHOT) !== (first.flags & FLAGS.SNAPSHOT))
        out.push(fail('delta-group', '同一次更新里有的记录带快照标记、有的没有', index))
    } else {
      const snapshot = (record.flags & FLAGS.SNAPSHOT) !== 0
      if (!started && !snapshot) out.push(fail('delta-start', '流的第一次更新不是快照，没法重放出整本', index))
      if (snapshot) {
        book.A.clear()
        book.B.clear()
      }
      started = true
    }
    group.push(record)
    const side = book[record.side]
    if (record.size === 0n) {
      if (record.flags & FLAGS.SNAPSHOT) out.push(fail('delta-snapshot-zero', '快照里不该有量为 0 的价位', index))
      else if (!side.delete(record.price))
        out.push(fail('delta-phantom', `删除的价位 ${record.price} 原来不在盘里`, index))
    } else side.set(record.price, record.size)
    if (record.flags & FLAGS.LAST) {
      const bid = [...book.B.keys()].reduce<bigint | null>((best, p) => (best === null || p > best ? p : best), null)
      const ask = [...book.A.keys()].reduce<bigint | null>((best, p) => (best === null || p < best ? p : best), null)
      if (bid !== null && ask !== null && bid >= ask)
        out.push(fail('delta-crossed', `更新之后最优买价 ${bid} 不低于最优卖价 ${ask}`, index))
      group = []
    }
    previous = record
  })
  if (group.length > 0) out.push(fail('delta-last', '最后一次更新没有以 LAST 标记结尾', records.length - 1))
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
  const venue = definition.exchange
  if (venue === 'XSHG' || venue === 'XSHE' || venue === 'BJSE') {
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
