// SPDX-License-Identifier: AGPL-3.0-only
import { CLOSE_CUTOFF } from './data-health'
import { isTradingDay, localClock } from './rules'

// A 股数据体检的覆盖与停更（#2859，TSP X15）：单标的停更、单标的滞后（本机 vs 来源）、财务缺期、增强表（每日存档）的覆盖与停更。
// 纯函数，不碰仓库、来源与时钟（「今天」「现在」都由调用方给），方便以后整块搬去 Rust。口径写在 #2859 的评论里（2026-12-15）。
// 有 TSP 对应实现的，照 tick-stock-panel（MIT，提交 636be1b，2026-12-23 读源码；初读 4f4cc5d，2026-12-15）的
// backend/app/custom/assistant/tools.py 重写，没有搬代码（行号是 636be1b 的）：
// - _biz_days_behind（tools.py:1017）→ tradingDaysBehind：数最新日之后、到参照日（含）为止的交易日；
// - _coverage_section（tools.py:1037）→ coverageOf：最早、最晚、有几天；
// - _symbol_coverage（tools.py:1043）的 daily_missing = latest < global_daily_latest（tools.py:1060）→ 单标的停更，N = 1 个交易日；
// - _check_data_coverage（tools.py:1081）的「指标（enriched）停在 X，落后日线 Y」→ 增强表落后参照日。
// 4f4cc5d → 636be1b 这几个函数的判定没变（只有 _symbol_coverage 读失败时的提示改了字），金样例用 636be1b 重跑，逐条相同。
// 同期 TSP 新加了财务读端的公告选版（backend/app/services/financial_versions.py 的 select_reports：同一期留全部公告版本，
// 按截至日取已公告的最新一版，标 restated）；这跟下面「按公告日、同一期取首次公告」一致，没有要改的口径。
// 金样例 data-coverage.golden.json 是用 TSP 的这些函数跑出来的（packages/market/scripts/data_coverage_golden.py），data-coverage.test.ts 逐条对；
// TSP 按周一到周五近似交易日，测试对它时把日历换成周一到周五，我们自己用 A 股休市日历（rules-cn.ts）。
// TSP 没有的（单标的滞后、财务缺期、存档覆盖、不算停更的几种）按 #2859 评论写定的口径，手算的样例在 data-coverage.cases.json。

/** 这一天开不开市。默认是 A 股三所（沪、深、北）的休市日历。 */
export type DayTest = (date: string) => boolean
export const cnTradingDay: DayTest = (date) => isTradingDay(date, 'cn')

/**
 * 单标的停更的门槛：落后全市场最新交易日几个交易日算停更。
 * N = 1：TSP _symbol_coverage（tools.py:1060，636be1b）用 latest < global_daily_latest，差一个交易日就报。
 */
export const STALE_TRADING_DAYS = 1

const DAY_MS = 86_400_000
const TIME_ZONE = 'Asia/Shanghai'
const isDate = (value: string) => {
  const at = Date.parse(`${value}T00:00:00Z`)
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === value
}
const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)

/**
 * latest 落后 reference 几个交易日：latest 之后、到 reference（含）为止有几个交易日。latest 晚于 reference、没有或写坏是 0。
 * 只看前 10 位（带时刻的字符串也认），同 TSP _biz_days_behind。
 */
export function tradingDaysBehind(latest: string | null, reference: string, tradingDay: DayTest = cnTradingDay) {
  if (latest === null) return 0
  const from = latest.slice(0, 10)
  if (!isDate(from)) return 0
  let count = 0
  for (let day = addDays(from, 1); day <= reference; day = addDays(day, 1)) if (tradingDay(day)) count++
  return count
}

/** 一组日子的覆盖：最早、最晚、有几天（去重）。没有是 null。同 TSP _coverage_section。 */
export function coverageOf(dates: readonly string[]): { from: string; to: string; days: number } | null {
  if (dates.length === 0) return null
  const sorted = [...new Set(dates)].sort()
  return { from: sorted[0], to: sorted[sorted.length - 1], days: sorted.length }
}

/**
 * 最近一个已定的交易日：今天是交易日、且北京时间到了 cutoff（'HH:MM'）就是今天，否则往前找上一个交易日。
 * 日 K 的定版线是 15:30（CLOSE_CUTOFF，TSP data_integrity.py 用、636be1b 定义在 tivelo_data/legacy/daily_validation.py）；每日存档是 15:05（service 的 archive.ts settledAt）。
 * TSP 拿「今天」当参照，盘中会把今天还没收盘算成落后一天；这里不会。
 */
export function lastSettledDay(now: number, cutoff: string = CLOSE_CUTOFF, tradingDay: DayTest = cnTradingDay): string {
  const local = localClock(now, TIME_ZONE)
  let day = local.date
  if (tradingDay(day) && local.clock >= cutoff) return day
  do day = addDays(day, -1)
  while (!tradingDay(day))
  return day
}

// ---------------------------------------------------------------------------- 单标的停更

/**
 * 退市整理期：简称开头是「退市」或结尾是「退」。
 * 开头「退市」：《上海证券交易所股票上市规则（2026 年 4 月修订）》9.6.1「进入退市整理期交易，并在股票简称前冠以“退市”标识」
 * （sse.com.cn 附件原文，2026-12-23 读）。结尾「退」是更早几版规则的写法（如「XX退」），留着认旧简称；出处待核对。
 * 深市、北交所的对应条款没读到原文，待核对。
 * 只看简称，不看风险警示（*ST 还在正常交易，停更照样算）。
 */
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 交易所给简称加的标识，是数据不是界面文案（同 rules.ts flagsOf 认 ST）
const DELISTING = { suffix: '退', prefix: '退市' }
export const isDelistingName = (name: string | null | undefined) =>
  !!name && (name.trim().endsWith(DELISTING.suffix) || name.trim().startsWith(DELISTING.prefix))

/** 一只品种的日 K 概况（调用方从仓库与来源读出来）。 */
export type StaleInput = {
  instrument: string
  /** 仓库里最后一根日 K 那天（交易所当地日）。 */
  latest: string
  /** 最后一根是停牌行（零价或零量平价，data-health.ts 的 haltShape）。 */
  lastHalted: boolean
  /** 简称（品种目录查得到才有）。 */
  name?: string | null
  /** 来源最新的一天（只在单标的查过来源时给）；null 是来源这一段回了空。 */
  sourceLatest?: string | null
}

/**
 * stale：停更，算问题；delisting：退市整理期；halted：停牌中（最后一根是停牌行）；source-same：来源也停在这一天（多半停牌或退市）。
 * 后三种不算缺口，单列。
 */
export type StaleState = 'stale' | 'delisting' | 'halted' | 'source-same'

export type StaleRow = { instrument: string; latest: string; behind: number; state: StaleState }

export type StaleScan = {
  /** 全市场最新：所有序列最后一根里最晚的一天（TSP global_daily_latest）。 */
  marketLatest: string | null
  /** 落后全市场 ≥ STALE_TRADING_DAYS 的，按落后多到少、品种排。 */
  rows: StaleRow[]
}

export function scanStale(series: readonly StaleInput[], tradingDay: DayTest = cnTradingDay): StaleScan {
  const marketLatest = series.reduce<string | null>(
    (best, s) => (best === null || s.latest > best ? s.latest : best),
    null,
  )
  if (marketLatest === null) return { marketLatest, rows: [] }
  const rows: StaleRow[] = []
  for (const s of series) {
    const behind = tradingDaysBehind(s.latest, marketLatest, tradingDay)
    if (behind < STALE_TRADING_DAYS) continue
    const state: StaleState = isDelistingName(s.name)
      ? 'delisting'
      : s.lastHalted
        ? 'halted'
        : s.sourceLatest !== undefined && (s.sourceLatest === null || s.sourceLatest <= s.latest)
          ? 'source-same'
          : 'stale'
    rows.push({ instrument: s.instrument, latest: s.latest, behind, state })
  }
  rows.sort((a, b) => b.behind - a.behind || a.instrument.localeCompare(b.instrument))
  return { marketLatest, rows }
}

// ---------------------------------------------------------------------------- 单标的滞后（本机 vs 来源）

export type SourceLag = {
  /** 来源最新（已定版的日子里最晚的一天）；来源这一段回了空或只有没定版的是 null（界面写「来源没有」，不当 0）。 */
  sourceLatest: string | null
  /** 本机落后来源几个交易日；来源不比本机新是 0。 */
  behind: number
}

/**
 * 本机最后一根 local 与来源给回的日子比：只认已定版的日子（不晚于 settled，lastSettledDay 算的），今天还在走的那根不算来源最新。
 */
export function sourceLag(
  local: string,
  sourceDates: readonly string[],
  settled: string,
  tradingDay: DayTest = cnTradingDay,
): SourceLag {
  const settledDates = sourceDates.filter((date) => date <= settled)
  const sourceLatest = coverageOf(settledDates)?.to ?? null
  return {
    sourceLatest,
    behind: sourceLatest !== null && sourceLatest > local ? tradingDaysBehind(local, sourceLatest, tradingDay) : 0,
  }
}

// ---------------------------------------------------------------------------- 财务缺期

/** 报告类型：一季报、半年报、三季报、年报。 */
export type ReportKind = 'q1' | 'h1' | 'q3' | 'annual'

/**
 * 报告期末与法定截止日（公告不晚于这一天）：一季报 4/30、半年报 8/31、三季报 10/31、年报次年 4/30。出处（2026-12-23 核对原文）：
 * - 年报、中报：《证券法》（2019 修订）第七十九条「在每一会计年度结束之日起四个月内，报送并公告年度报告」、上半年结束之日起两个月内报中期报告；
 *   《上市公司信息披露管理办法》（2021，证监会令第 182 号）第十三条同样是年报四个月、中报两个月。
 * - 季报：《信息披露管理办法》2021 版已不含季报（第十二条定期报告只有年报、中报），季报的期限在交易所上市规则里：
 *   《上海证券交易所股票上市规则（2026 年 4 月修订）》5.2.2「应当在每个会计年度前3个月、前9个月结束后1个月内披露季度报告」。
 *   深交所、北交所的对应条款没读到原文，按同样的期限算，待核对。
 */
export const REPORT_PERIODS: readonly { kind: ReportKind; end: string; due: (year: number) => string }[] = [
  { kind: 'q1', end: '03-31', due: (year) => `${year}-04-30` },
  { kind: 'h1', end: '06-30', due: (year) => `${year}-08-31` },
  { kind: 'q3', end: '09-30', due: (year) => `${year}-10-31` },
  { kind: 'annual', end: '12-31', due: (year) => `${year + 1}-04-30` },
]

/** 一份报告的一版：periodEnd 报告期末、announceDate 这一版公告的日子（北京时间 'YYYY-MM-DD'，不知道是 null）。 */
export type FinancialRowInput = { periodEnd: string; announceDate: string | null }

/**
 * present：有；late：有，但首次公告晚于截止日（逾期披露，不算缺）；missing：截止日已过、来源没有这一期（缺）；
 * not-due：还没到截止日（不算缺）；pre-listing：上市前的报告期（在招股书里，不算缺）。
 */
export type FinancialPeriodState = 'present' | 'late' | 'missing' | 'not-due' | 'pre-listing'

export type FinancialPeriod = {
  periodEnd: string
  kind: ReportKind
  due: string
  /** 首次公告日（几版里最早的）；没有这一期或不知道是 null。 */
  announceDate: string | null
  state: FinancialPeriodState
}

export type FinancialScan = {
  /** 从哪一期查起：listing 是上市后第一期；source 是来源最早的一期（上市日不知道，更早的该不该有不知道）。 */
  start: { periodEnd: string; from: 'listing' | 'source' } | null
  /** 查过的各期，从新到旧。 */
  periods: FinancialPeriod[]
  /** 来源最新的报告期（TSP latest_period）。 */
  latestPeriod: string | null
  counts: Record<FinancialPeriodState, number>
}

const periodOf = (periodEnd: string) => {
  const year = Number(periodEnd.slice(0, 4))
  const spec = REPORT_PERIODS.find((p) => p.end === periodEnd.slice(5))
  return spec ? { kind: spec.kind, due: spec.due(year) } : null
}

/** 报告期末不早于 from 的第一期。 */
function firstPeriodOnOrAfter(from: string): string {
  const year = Number(from.slice(0, 4))
  for (const y of [year, year + 1]) for (const p of REPORT_PERIODS) if (`${y}-${p.end}` >= from) return `${y}-${p.end}`
  return `${year + 1}-12-31`
}

function nextPeriod(periodEnd: string): string {
  return firstPeriodOnOrAfter(addDays(periodEnd, 1))
}

/**
 * cn.financials 按报告期查漏期，口径按公告日（#2859 评论第 6 条）：截止日已过（今天晚于截止日）、报告期末不早于上市日、
 * 来源里没有这一期公告日不晚于今天的版本，才算缺。上市前、没到截止日的单列；逾期披露单列。
 * 来源一行都没有（不是股票、来源没有这只票）由调用方先判，不进这里。
 */
export function scanFinancials(
  rows: readonly FinancialRowInput[],
  options: { today: string; listedOn?: string | null; delistedOn?: string | null },
): FinancialScan {
  const { today } = options
  const listedOn = options.listedOn ?? null
  // 同一期几版取最早的公告日（首次公告）；公告日晚于今天的版本还没公开，不算有
  const announced = new Map<string, string | null>()
  for (const row of rows) {
    if (!periodOf(row.periodEnd)) continue
    if (row.announceDate !== null && row.announceDate > today) continue
    const prev = announced.get(row.periodEnd)
    const date = row.announceDate
    if (prev === undefined || (date !== null && (prev === null || date < prev))) announced.set(row.periodEnd, date)
  }
  const known = [...announced.keys()].sort()
  const counts: Record<FinancialPeriodState, number> = {
    present: 0,
    late: 0,
    missing: 0,
    'not-due': 0,
    'pre-listing': 0,
  }
  const periods: FinancialPeriod[] = []
  const push = (periodEnd: string, state: FinancialPeriodState) => {
    const spec = periodOf(periodEnd)!
    periods.push({ periodEnd, kind: spec.kind, due: spec.due, announceDate: announced.get(periodEnd) ?? null, state })
    counts[state]++
  }
  // 上市前的报告期：来源里有的才列（不去编上市前该有几期）
  if (listedOn !== null) for (const periodEnd of known) if (periodEnd < listedOn) push(periodEnd, 'pre-listing')
  const startEnd = listedOn !== null ? firstPeriodOnOrAfter(listedOn) : (known[0] ?? null)
  const start =
    startEnd === null ? null : ({ periodEnd: startEnd, from: listedOn !== null ? 'listing' : 'source' } as const)
  if (startEnd !== null)
    for (let periodEnd = startEnd; periodEnd <= today; periodEnd = nextPeriod(periodEnd)) {
      if (options.delistedOn && periodEnd > options.delistedOn) break
      const due = periodOf(periodEnd)!.due
      const has = announced.has(periodEnd)
      const date = announced.get(periodEnd) ?? null
      push(periodEnd, has ? (date !== null && date > due ? 'late' : 'present') : today > due ? 'missing' : 'not-due')
    }
  periods.sort((a, b) => b.periodEnd.localeCompare(a.periodEnd))
  return { start, periods, latestPeriod: known[known.length - 1] ?? null, counts }
}

// ---------------------------------------------------------------------------- 增强表（每日存档）

export type ArchiveDay = {
  date: string
  /** 还在上游保留期里（服务开着会自己补）；false 是上游已不留，补不回来。 */
  recoverable: boolean
}

export type ArchiveCoverage = {
  coverage: { from: string; to: string; days: number } | null
  /** 最晚一天落后参照日几个交易日。 */
  behind: number
  /** 落后 ≥ STALE_TRADING_DAYS。 */
  stale: boolean
  /** 最早到最晚存的那天之间缺的交易日（升序）；最晚以后的算停更（behind），不在这里。 */
  missing: ArchiveDay[]
}

/**
 * 一个按交易日存档的数据集的覆盖：days 是存了的日子，reference 是最近一个已定的交易日（存档 15:05 定），
 * keepFrom 是上游还留着的最早一天（daily.ts 的 KEEP_DAYS 个自然日）。
 */
export function archiveCoverage(
  days: readonly string[],
  options: { reference: string; keepFrom: string; tradingDay?: DayTest },
): ArchiveCoverage {
  const tradingDay = options.tradingDay ?? cnTradingDay
  const coverage = coverageOf(days)
  if (coverage === null) return { coverage, behind: 0, stale: false, missing: [] }
  const have = new Set(days)
  const missing: ArchiveDay[] = []
  // 缺的只数覆盖里面的洞（最早到最晚之间）；最晚一天以后的由 behind（停更）说，不重复算
  for (let day = coverage.from; day <= coverage.to; day = addDays(day, 1))
    if (tradingDay(day) && !have.has(day)) missing.push({ date: day, recoverable: day >= options.keepFrom })
  const behind = tradingDaysBehind(coverage.to, options.reference, tradingDay)
  return { coverage, behind, stale: behind >= STALE_TRADING_DAYS, missing }
}
