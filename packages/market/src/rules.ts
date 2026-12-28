// SPDX-License-Identifier: AGPL-3.0-only
import { venueById } from './catalog'
import type { Instrument } from './instruments'
import type { Message } from './wire/message'
import { BSE_RULES, RULE_LAYERS, TRADING_CALENDARS } from './rules-cn'
import { ETF_RULE_HISTORY, ETF_SAME_DAY, ETF_TWENTY_PERCENT } from './etf-rules-cn'

// 交易规则（决策记录 0019）：规则跟着品种走，写成「交易所默认值 + 板块 / 标记 / 品种类别的分层 + 数据源按品种的覆盖」，面板只读规则、不按市场写分支。
// 形状照 TradingView 图表库的 LibrarySymbolInfo（时区、交易时段、最小价位由数据源随品种给，2026-10-15 读，见 0019）。
// A 股的事实出处见 #454 的调研笔记（2026-10-21 读，交易所原文优先）：条号写在各张表旁边，「待核对」的照笔记标出。

/** 一天里的阶段。open_auction 开盘集合竞价，close_auction 收盘集合竞价，after_hours 盘后固定价格交易，break 午休。 */
export type SessionPhase = 'open_auction' | 'continuous' | 'break' | 'close_auction' | 'after_hours' | 'closed'

/** 交易所当地时间的一段（'HH:MM'，含起点不含终点）。cancellable：这一段里能不能撤单。 */
export type SessionSpan = { phase: SessionPhase; from: string; to: string; cancellable: boolean }

export type Board = 'main' | 'chinext' | 'star' | 'bse'
/** st：简称带 ST（其他风险警示）；delist_risk：简称带 *ST（退市风险警示）。 */
export type InstrumentFlag = 'st' | 'delist_risk'
/** 品种类别：股票、基金（ETF / LOF）、可转债。 */
export type SecurityKind = 'stock' | 'fund' | 'convertible'

export type TradingRules = {
  /** IANA 时区名。 */
  timeZone: string
  /** 一个交易日里的各段，按时间排；没列到的时刻是 closed。 */
  sessions: readonly SessionSpan[]
  /** 休市日历（TRADING_CALENDARS 的键）；没有就是周一至周五都开（日历外不知道节假日）。 */
  calendar?: string
  /** 涨跌幅，百分数（10 = ±10%）；null 是不设涨跌幅。 */
  priceLimitPercent: number | null
  /** 新上市的前几个交易日不设涨跌幅（沪深 5 天，北交所只有首日）；0 或不写是没有这条。 */
  noLimitListingDays?: number
  /** 申报数量：最少 min，超过 min 的部分按 step 递增，单笔最多 max（不写是不限）。单位是股（份、张）。 */
  lot: { min: number; step: number; max?: number }
  /** 最小变动价位；不写就用品种自己的 tickSize。 */
  tickSize?: number
  /** 交收：T+1 当天买的当天不能卖，T+0 能。 */
  settlement: 'T+0' | 'T+1'
  /** 异常波动的偏离值口径：不写是这个品种没有这条规则；null 是这一天的规则原文没核对过、不判。 */
  deviation?: DeviationRule | null
}

/**
 * 偏离值 = 个股区间涨跌幅 − 基准指数同期涨跌幅。benchmark 是交易所指定的那一个指数，缺数就判不了，不拿别的顶。
 * 每个窗口是「连续 days 个交易日内」，up / down 是向上、向下的阈值（小数，都写正数）；
 * group 是一起重新起算的一组：交易所公告过异常波动（严重异常波动）之后，那一组从下一个交易日起重新计算。
 */
export type DeviationRule = {
  benchmark: string
  windows: readonly { days: number; group: 'abnormal' | 'severe'; up: number; down: number }[]
}

export type RulesPatch = Partial<TradingRules>

/** 一层规则：品种匹配 when 的全部条件、日期落在 [from, until) 里，就把 rules 叠上去。日期是交易所当地的 'YYYY-MM-DD'。 */
export type RuleLayer = {
  when: {
    venues?: readonly string[]
    boards?: readonly Board[]
    flags?: readonly InstrumentFlag[]
    kinds?: readonly SecurityKind[]
    /** 上市日早于这个日期（'YYYY-MM-DD'）才匹配；品种没有 listedOn 时不匹配。用来按注册制改革的日期分层。 */
    listedBefore?: string
  }
  from?: string
  until?: string
  rules: RulesPatch
  /** 出处。 */
  source: string
}

const DAY = 86_400_000

const formatters = new Map<string, Intl.DateTimeFormat>()

/** 这一刻在交易所当地是哪天几点（'YYYY-MM-DD'、'HH:MM'）。市场包不引图表包的实现（依赖规则），这里用 Intl 自己换。 */
export function localClock(time: number, timeZone: string): { date: string; clock: string; weekday: number } {
  let formatter = formatters.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
    formatters.set(timeZone, formatter)
  }
  const parts: Record<string, string> = {}
  for (const part of formatter.formatToParts(time)) parts[part.type] = part.value
  const date = `${parts.year}-${parts.month}-${parts.day}`
  return { date, clock: `${parts.hour}:${parts.minute}`, weekday: new Date(`${date}T00:00:00Z`).getUTCDay() }
}

/** 这一天开不开市。日历里没有这一年时按周一至周五算（不知道节假日）。 */
export function isTradingDay(date: string, calendar?: string): boolean {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
  if (weekday === 0 || weekday === 6) return false
  const closed = calendar ? TRADING_CALENDARS[calendar]?.[Number(date.slice(0, 4))] : undefined
  return !closed?.includes(date)
}

/** 上一个交易日（'YYYY-MM-DD'），按 calendar 的休市日历。 */
export function previousTradingDay(date: string, calendar?: string): string {
  let at = Date.parse(`${date}T00:00:00Z`)
  do at -= DAY
  while (!isTradingDay(new Date(at).toISOString().slice(0, 10), calendar))
  return new Date(at).toISOString().slice(0, 10)
}

/** 交易所当地 date 那天 clock（'HH:MM'）这一刻的毫秒时间戳。偏移从同一刻的当地钟点反推（同 sim/ashare 的 barSpans）。 */
function zonedTime(date: string, clock: string, timeZone: string): number {
  const guess = Date.parse(`${date}T${clock}:00Z`)
  const local = localClock(guess, timeZone)
  return guess - (Date.parse(`${local.date}T${local.clock}:00Z`) - guess)
}

/** 交易日从哪一刻算起：当地时区、休市日历、第一段（沪深是 09:15 开盘集合竞价）的开始钟点。Worker 里没有品种，传这个就够。 */
export type TradingDayClock = { timeZone: string; calendar?: string; open: string }

/** 这个品种的交易日起点；交易所没有规则（7×24 的加密货币等）是 null。 */
export function tradingDayClockOf(instrument: Instrument, time: number): TradingDayClock | null {
  const rules = rulesFor(instrument, time)
  const first = rules?.sessions[0]
  if (!rules || !first) return null
  return { timeZone: rules.timeZone, calendar: rules.calendar, open: first.from }
}

/**
 * time 那一刻（含）之前最近一个已经开盘的交易日的开盘时刻：当天开过盘就是当天的，盘前、周末、休市日是上一个交易日的。
 * 逐笔委托这类有状态的增量从它起重放才完整（#2638）。
 */
export function tradingDayOpen(day: TradingDayClock, time: number): number {
  const { date, clock } = localClock(time, day.timeZone)
  const opened = isTradingDay(date, day.calendar) && clock >= day.open
  return zonedTime(opened ? date : previousTradingDay(date, day.calendar), day.open, day.timeZone)
}

/** 从 from 到 to（都含）一共几个交易日。 */
function tradingDaysBetween(from: string, to: string, calendar?: string): number {
  let count = 0
  for (let at = Date.parse(`${from}T00:00:00Z`); at <= Date.parse(`${to}T00:00:00Z`); at += DAY)
    if (isTradingDay(new Date(at).toISOString().slice(0, 10), calendar)) count += 1
  return count
}

const matches = (layer: RuleLayer, instrument: PricedInstrument, date: string): boolean => {
  const { when } = layer
  if (when.venues && !when.venues.includes(instrument.venue)) return false
  if (when.boards && (!instrument.board || !when.boards.includes(instrument.board))) return false
  if (when.flags && !when.flags.some((flag) => instrument.flags?.includes(flag))) return false
  if (when.kinds && !when.kinds.includes(instrument.kind ?? 'stock')) return false
  if (when.listedBefore && !(instrument.listedOn && instrument.listedOn < when.listedBefore)) return false
  if (layer.from && date < layer.from) return false
  if (layer.until && date >= layer.until) return false
  return true
}

/**
 * 这个品种在这一刻（毫秒时间戳）适用的规则：交易所默认值，叠板块 / 标记 / 类别的分层，再叠数据源给的品种覆盖；
 * 新上市前几个交易日不设涨跌幅。交易所没有规则（加密货币交易所等）时是 null，调用方当「没有这些规则」处理。
 */
/**
 * 沪深 ETF 按交易所名单（etf-rules-cn.ts，#3039）：名单上的从生效日起 T+0、涨跌幅 20%；不在名单上的照交易所默认（±10%、T+1）。
 * 不按简称、不按代码段猜（同 TSP etf_rules.py 的口径）。叠在分层之后、数据源的品种覆盖之前。
 */
function etfPatch(instrument: PricedInstrument, date: string): RulesPatch {
  if (instrument.kind !== 'fund' || !instrument.symbol) return {}
  const ref = `${instrument.symbol}.${instrument.venue}`
  const patch: RulesPatch = {}
  const sameDay = ETF_SAME_DAY[ref]
  if (sameDay && sameDay <= date) patch.settlement = 'T+0'
  const twenty = ETF_TWENTY_PERCENT[ref]
  if (twenty && twenty <= date) patch.priceLimitPercent = 20
  for (const span of ETF_RULE_HISTORY)
    if (span.ref === ref && span.from <= date && date <= span.until) {
      if (span.priceLimitPercent !== undefined) patch.priceLimitPercent = span.priceLimitPercent
      if (span.settlement !== undefined) patch.settlement = span.settlement
    }
  return patch
}

/** 这个品种在名单上的那几个生效日（priceLimitSchedule 取样用）。 */
function etfDates(instrument: PricedInstrument): string[] {
  if (instrument.kind !== 'fund' || !instrument.symbol) return []
  const ref = `${instrument.symbol}.${instrument.venue}`
  const dates = [ETF_TWENTY_PERCENT[ref]].filter((date): date is string => date !== undefined)
  for (const span of ETF_RULE_HISTORY) if (span.ref === ref) dates.push(span.from, nextDay(span.until))
  return dates
}

export function rulesFor(instrument: PricedInstrument, time: number): TradingRules | null {
  const base = venueById(instrument.venue)?.rules
  if (!base) return null
  const { date } = localClock(time, base.timeZone)
  let rules: TradingRules = { ...base }
  for (const layer of RULE_LAYERS) if (matches(layer, instrument, date)) rules = { ...rules, ...layer.rules }
  rules = { ...rules, ...etfPatch(instrument, date), ...instrument.rules }
  const days = rules.noLimitListingDays ?? 0
  if (days > 0 && instrument.listedOn && instrument.listedOn <= date) {
    if (tradingDaysBetween(instrument.listedOn, date, rules.calendar) <= days)
      rules = { ...rules, priceLimitPercent: null }
  }
  return rules
}

/** 交易所当地某一天（'YYYY-MM-DD'）适用的规则：取那天的 UTC 正午，各市场的时区（±11 小时以内）里都还是同一天。 */
const rulesOn = (instrument: Instrument, date: string) => rulesFor(instrument, Date.parse(`${date}T12:00:00Z`))

const nextDay = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) + DAY).toISOString().slice(0, 10)

/**
 * 涨跌幅按日期生效的沿革（图表的涨跌停标记逐根取用）：按 from 升序的几段，每段管到下一段的 from 之前，第一段 from 是 null。
 * 跟 rulesFor 同一套规则，只在规则可能变的那几天取样：各分层的 from / until（创业板 2020-08-24 改制、主板 ST 2026-07-06 等）、
 * 上市日与上市初期窗口过后的第一个交易日（按休市日历数交易日，同 rulesFor）；相邻同值的并成一段。
 * 风险警示标记是品种现在的（数据源只给当下的简称），历史上戴帽摘帽的日子不知道，跟 TSP 按当前简称判一样。
 * 交易所没有规则时是 null。
 */
export function priceLimitSchedule(instrument: Instrument): { from: string | null; percent: number | null }[] | null {
  const first = venueById(instrument.venue)?.rules
  if (!first) return null
  const dates = new Set<string>()
  for (const layer of RULE_LAYERS) {
    if (layer.from) dates.add(layer.from)
    if (layer.until) dates.add(layer.until)
  }
  for (const date of etfDates(instrument)) dates.add(date)
  const listed = instrument.listedOn
  if (listed) {
    dates.add(listed)
    const days = rulesOn(instrument, listed)?.noLimitListingDays ?? 0
    // 窗口是上市日起数满 days 个交易日（含上市日）；第 days + 1 个交易日起恢复涨跌幅。
    let date = listed
    let count = isTradingDay(date, first.calendar) ? 1 : 0
    while (days > 0 && count <= days) {
      date = nextDay(date)
      if (isTradingDay(date, first.calendar)) count += 1
    }
    if (days > 0) dates.add(date)
  }
  const sorted = [...dates].sort()
  const before = new Date(Date.parse(`${sorted[0]}T00:00:00Z`) - DAY).toISOString().slice(0, 10)
  const spans: { from: string | null; percent: number | null }[] = [
    { from: null, percent: rulesOn(instrument, before)?.priceLimitPercent ?? null },
  ]
  for (const date of sorted) {
    const percent = rulesOn(instrument, date)?.priceLimitPercent ?? null
    if (percent !== spans[spans.length - 1].percent) spans.push({ from: date, percent })
  }
  return spans
}

const decimals = (step: number) => {
  const text = String(step)
  const dot = text.indexOf('.')
  return dot < 0 ? 0 : text.length - dot - 1
}

/** 价格精度要读的品种字段（图表的 PriceGrid 只带这些也能算）。 */
export type PricedInstrument = Pick<Instrument, 'venue' | 'precision' | 'tickSize'> &
  Partial<Pick<Instrument, 'board' | 'flags' | 'kind' | 'rules' | 'listedOn' | 'symbol'>>

/** 这一刻的最小变动价位：规则表（类别层，基金 0.001 元）与数据源的品种覆盖盖过目录里的；交易所没有规则的用目录的。 */
export const tickSizeOf = (instrument: PricedInstrument, at: number = Date.now()): number =>
  rulesFor(instrument, at)?.tickSize ?? instrument.tickSize

/**
 * 价格显示几位小数，全应用只从这里取：有交易规则的场所（A 股）按规则里的最小变动价位推（ETF 0.001 → 3 位、股票 0.01 → 2 位），
 * 数据源目录写的 precision 不算数（自定义源、通达信目录给 ETF 写 2 位也照 3 位显示）；没有规则的场所（加密等）用目录的 precision：
 * 那边精度与最小价位本来就不一一对应（币安有的合约精度 2、最小价位 0.1）。新出口忘了接，src/panels/price-precision.test.ts 会红。
 */
export function pricePrecision(instrument: PricedInstrument, at: number = Date.now()): number {
  const rules = rulesFor(instrument, at)
  return rules?.tickSize ? decimals(rules.tickSize) : instrument.precision
}

/**
 * 涨跌停价（深交所《交易规则（2026年修订）》3.3.14、3.3.19）：前收盘价 ×（1 ± 涨跌幅），四舍五入到最小变动价位；
 * 算出来离前收盘价不足一个价位时按一个价位。整数价位上算，避免浮点在 .5 处取错。没有涨跌幅时是 null。
 * 前收盘价由数据源给：除权除息日是除权（息）参考价、新股首日是发行价，不能从 K 线推（深 5.2.3）。
 */
export function limitPrices(
  rules: Pick<TradingRules, 'priceLimitPercent'>,
  prevClose: number,
  tickSize: number,
): { up: number; down: number } | null {
  const percent = rules.priceLimitPercent
  if (percent === null || !(prevClose > 0) || !(tickSize > 0)) return null
  const ticks = Math.round(prevClose / tickSize)
  // 涨跌幅可以有一位小数（可转债首日 57.3%），放大十倍做整数。
  const scaled = Math.round(percent * 10)
  const up = Math.max(ticks + 1, Math.floor((ticks * (1000 + scaled) + 500) / 1000))
  const down = Math.max(0, Math.min(ticks - 1, Math.floor((ticks * (1000 - scaled) + 500) / 1000)))
  const places = decimals(tickSize)
  return { up: Number((up * tickSize).toFixed(places)), down: Number((down * tickSize).toFixed(places)) }
}

/** 这一刻品种在哪个阶段；交易所没有规则时是 null（不猜）。 */
export function sessionOf(instrument: Instrument, time: number): SessionSpan | null {
  const rules = rulesFor(instrument, time)
  if (!rules) return null
  const { date, clock } = localClock(time, rules.timeZone)
  const closed: SessionSpan = { phase: 'closed', from: '00:00', to: '24:00', cancellable: false }
  if (!isTradingDay(date, rules.calendar)) return closed
  return rules.sessions.find((span) => clock >= span.from && clock < span.to) ?? { ...closed, from: clock, to: clock }
}

/** 这一天算哪个交易日：开市的日子是它自己，休市日（周末、节假日）算下一个交易日（休市时下的单要到那天才进场）。 */
export function tradingDayOn(date: string, calendar?: string): string {
  let at = Date.parse(`${date}T00:00:00Z`)
  while (!isTradingDay(new Date(at).toISOString().slice(0, 10), calendar)) at += DAY
  return new Date(at).toISOString().slice(0, 10)
}

/**
 * 算可卖数量要的交收口径（台账包 sellableOfTrades 的 SettlementBasis）：这个品种 T+0 还是 T+1（规则表，T+0 的基金由品种覆盖，不硬编码）、
 * 当前交易日、一笔成交属于哪个交易日（交易所当地日期按交易日历换算）。周五买入，周一是下一个交易日，可卖；节假日同理。
 * 算法本身（批次、FIFO、挂单占用）在台账包，下单校验与仓位表共用；这里只给口径。交易所没有规则时是 null，调用方当「可卖等于持仓」。
 */
export function settlementBasis(
  instrument: Instrument,
  time: number,
): { settlement: 'T+0' | 'T+1'; today: string; tradeDateOf: (time: number) => string } | null {
  const rules = rulesFor(instrument, time)
  if (!rules) return null
  const tradeDateOf = (at: number) => tradingDayOn(localClock(at, rules.timeZone).date, rules.calendar)
  return { settlement: rules.settlement, today: tradeDateOf(time), tradeDateOf }
}

/** 往后找下一次集合竞价最多看几天：最长的休市（春节）连周末不超过 10 个自然日，取 30 天的余量。 */
const AUCTION_LOOKAHEAD_DAYS = 30

/** 交易所当地某天某个钟点的 UTC 毫秒（时区偏移从那一刻反推，跟 sim/ashare.ts 的 barSpans 同一种写法）。 */
function localMoment(date: string, clock: string, timeZone: string): number {
  const guess = Date.parse(`${date}T${clock}:00Z`)
  const local = localClock(guess, timeZone)
  return guess - (Date.parse(`${local.date}T${local.clock}:00Z`) - guess)
}

/**
 * 下一次集合竞价（#3044，模拟盘的次日开盘单、今日收盘单）：after 这一刻之后（不含）的第一个开盘或收盘。
 * 开盘取连续竞价开始那一刻（沪深 9:30：9:25 撮合出的开盘价在 9:30 前不变，模拟行情 9:30 才出第一根）；
 * 收盘取收盘集合竞价结束那一刻（沪深 15:00）。时段与休市日由规则表给（rules-cn.ts），不写死钟点。交易所没有规则（加密）是 null。
 * from 是这一次集合竞价开始的时刻（开盘 9:15、收盘 14:57）。
 */
export function nextAuction(
  instrument: PricedInstrument,
  kind: 'open' | 'close',
  after: number,
): { day: string; at: number; from: number } | null {
  const rules = rulesFor(instrument, after)
  if (!rules) return null
  const span =
    kind === 'open'
      ? rules.sessions.find((item) => item.phase === 'continuous')
      : [...rules.sessions].reverse().find((item) => item.phase === 'close_auction')
  if (!span) return null
  const clock = kind === 'open' ? span.from : span.to
  // 这一次集合竞价从什么时候开始（开盘集合竞价 9:15、收盘集合竞价 14:57）：场所要在这之后看到过行情，才认越过 at 的那一笔是它的价
  const auction = rules.sessions.find((item) => item.phase === (kind === 'open' ? 'open_auction' : 'close_auction'))
  const start = Date.parse(`${localClock(after, rules.timeZone).date}T00:00:00Z`)
  for (let index = 0; index <= AUCTION_LOOKAHEAD_DAYS; index += 1) {
    const day = new Date(start + index * DAY).toISOString().slice(0, 10)
    if (!isTradingDay(day, rules.calendar)) continue
    const at = localMoment(day, clock, rules.timeZone)
    if (at > after) return { day, at, from: auction ? localMoment(day, auction.from, rules.timeZone) : at }
  }
  return null
}

/**
 * 徽标：label 是上标小字，name 是全称（简体中文，界面按 id 翻译），limitPercent 是板块的涨跌幅（百分数，取自规则表；风险警示的幅度
 * 随日期变，不在这里给）。
 */
export type Badge = { id: Board | InstrumentFlag; label: Message; name: Message; limitPercent?: number }

/** 板块自己的涨跌幅：取该板块的分层（北交所取交易所默认值），不含 ST 等叠加的层。 */
function boardLimitPercent(board: Board): number | undefined {
  if (board === 'bse') return BSE_RULES.priceLimitPercent ?? undefined
  const layer = RULE_LAYERS.find(
    (item) =>
      item.when.boards?.includes(board) &&
      !item.when.flags &&
      !item.when.kinds &&
      item.rules.priceLimitPercent !== undefined,
  )
  return layer?.rules.priceLimitPercent ?? undefined
}

const BOARD_BADGES: Partial<Record<Board, { label: Message; name: Message }>> = {
  chinext: {
    label: /*i18n*/ { id: 'market.badge.chinext.label', message: '创' },
    name: /*i18n*/ { id: 'market.badge.chinext.name', message: '创业板' },
  },
  star: {
    label: /*i18n*/ { id: 'market.badge.star.label', message: '科' },
    name: /*i18n*/ { id: 'market.badge.star.name', message: '科创板' },
  },
  bse: {
    label: /*i18n*/ { id: 'market.badge.bse.label', message: '北' },
    name: /*i18n*/ { id: 'market.badge.bse.name', message: '北交所' },
  },
}
const FLAG_BADGES: Record<InstrumentFlag, Badge> = {
  st: {
    id: 'st',
    label: /*i18n*/ { id: 'market.badge.st.label', message: 'ST' },
    name: /*i18n*/ { id: 'market.badge.st.name', message: '风险警示' },
  },
  delist_risk: {
    id: 'delist_risk',
    label: /*i18n*/ { id: 'market.badge.delist_risk.label', message: '*ST' },
    name: /*i18n*/ { id: 'market.badge.delist_risk.name', message: '退市风险警示' },
  },
}

/** 品种名后面的板块与风险徽标（照 TradingView 品种名后的上标小字，#305）；主板不标。 */
export function badgesOf(instrument: Pick<Instrument, 'board' | 'flags'>): Badge[] {
  const board = instrument.board
  const boardBadge = board && BOARD_BADGES[board]
  return [
    ...(board && boardBadge ? [{ id: board, ...boardBadge, limitPercent: boardLimitPercent(board) }] : []),
    ...(instrument.flags ?? []).map((flag) => FLAG_BADGES[flag]),
  ]
}

/**
 * 按代码段认板块：沪主板 600/601/603/605、科创板 688/689（二手来源，沪市官方代码区间表待核对）；
 * 深主板 000001–004999（深证上〔2021〕339号）、创业板 300000–309799（《证券代码区间表（2023年8月修订）》）；北交所 920 段（2025-10-09 起全部切换）。
 * 认不出（基金、债券、指数等）是 null。
 */
export function boardOf(venue: string, symbol: string): Board | null {
  if (!/^\d{6}$/.test(symbol)) return null
  const code = Number(symbol)
  if (venue === 'XSHG') {
    if (/^(600|601|603|605)/.test(symbol)) return 'main'
    if (/^(688|689)/.test(symbol)) return 'star'
  }
  if (venue === 'XSHE') {
    if (code >= 1 && code <= 4999) return 'main'
    if (code >= 300000 && code <= 309799) return 'chinext'
  }
  if (venue === 'BJSE' && symbol.startsWith('920')) return 'bse'
  return null
}

/** 按简称前缀认风险警示：*ST 是退市风险警示，ST 是其他风险警示（前缀规则出自上市规则，条号待核对）。 */
export function flagsOf(name: string): InstrumentFlag[] {
  const text = name.trim().toUpperCase()
  if (text.startsWith('*ST')) return ['delist_risk']
  if (text.startsWith('ST')) return ['st']
  return []
}
