// SPDX-License-Identifier: AGPL-3.0-only
import { FEATURE_UNIT, type MinuteFeature } from '@katanaview/market/cn-minute-features'
import { MINUTE_OPS, REPLAY_LIMITS, type MinuteOp } from '@katanaview/market/cn-minute-replay'
import { isTradingDay } from '@katanaview/market/rules'
import { CN_MINUTE_REPLAY, MINUTE_FEATURE_IDS } from '@katanaview/market/wire/cn/minute-signals'
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import type { Problem } from '../i18n/problem'
import type { Stale } from './format'
import { tableData, type TableRow } from './table-rows'

// 「分钟信号」件（MinuteSignals，#3043，TSP G03 / G04）的纯计算：cn.minuteFeatures 与 cn.minuteReplay 的行 → 件要画的样子；
// 手填代码的解析、回放区间的默认值、依据一句话的各段、导出 CSV。读数与触发的算法在市场包（cn-minute-features.ts、cn-minute-replay.ts），这里不重算。

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const str = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)
const oneOf = <T extends string>(list: readonly T[], value: unknown): T | null =>
  typeof value === 'string' && (list as readonly string[]).includes(value) ? (value as T) : null

/** 「今天」一分钟一行（比例是小数：query 已把表里的「%」换成小数）。 */
export type MinuteRowView = { time: number; clock: string; date: string } & Record<MinuteFeature, number | null>

export type MinuteDayView = {
  symbol: string
  name: string | null
  date: string
  prevClose: number | null
  limitUp: number | null
  limitDown: number | null
  issues: string[]
  /** 一分钟 K、日 K 没取到的原话。 */
  barsError: string | null
  limitError: string | null
  rows: MinuteRowView[]
}

/** cn.minuteFeatures 的表 → 一天的样子（行按时间从早到晚）。没有行是 null。 */
export function minuteDayOf(rows: readonly TableRow[]): MinuteDayView | null {
  const parsed: MinuteRowView[] = []
  for (const row of rows) {
    const time = num(row.time)
    const clock = str(row.clock)
    const date = str(row.date)
    if (time === null || clock === null || date === null) continue
    const view = { time, clock, date } as MinuteRowView
    for (const feature of MINUTE_FEATURE_IDS) view[feature] = num(row[feature])
    parsed.push(view)
  }
  if (parsed.length === 0) return null
  parsed.sort((a, b) => a.time - b.time)
  const first = rows[0]
  return {
    symbol: str(first.symbol) ?? '',
    name: str(first.name),
    date: parsed[0].date,
    prevClose: num(first.prevClose),
    limitUp: num(first.limitUp),
    limitDown: num(first.limitDown),
    issues: (str(first.issues) ?? '').split(',').filter(Boolean),
    barsError: str(first.barsError),
    limitError: str(first.limitError),
    rows: parsed,
  }
}

/**
 * 今天页的状态：query 的结果 → 还没到（loading）、取不到（error 带原因）、取到了（ready）。
 * 定时重取失败时 query 留着上一次的表、另带 stale（停在哪一刻、为什么，决策记录 0037）：照常画上一次的读数，但要标停更（#3046 评审）。
 */
export function todayOf(value: unknown): {
  status: 'loading' | 'ready' | 'error'
  reason: string | Problem | null
  day: MinuteDayView | null
  stale: Stale | null
} {
  const table = tableData(value)
  if (table.reason !== null) return { status: 'error', reason: table.reason, day: null, stale: null }
  if (value === undefined || value === null) return { status: 'loading', reason: null, day: null, stale: null }
  return { status: 'ready', reason: null, day: minuteDayOf(table.rows), stale: table.stale }
}

// ── 回放 ──────────────────────────────────────────────

export type ReplayTriggerView = {
  key: string
  symbol: string
  name: string | null
  date: string
  clock: string
  time: number
  /** 跟阈值同一个写法（比例是百分数）。 */
  value: number | null
  prev: number | null
  /** 这一天只有每分钟收盘价。 */
  closeOnly: boolean
}

export const DAY_STATUSES = ['ok', 'outOfRange', 'suspended', 'unusable', 'undecidable', 'error'] as const
export type DayStatus = (typeof DAY_STATUSES)[number]
export const NO_TRIGGER_REASONS = ['noData', 'notMet', 'unusable', 'undecidable', 'error'] as const
export type NoTriggerReason = (typeof NO_TRIGGER_REASONS)[number]

export type ReplayDayView = {
  symbol: string
  date: string
  status: DayStatus
  issues: string[]
  expected: number | null
  present: number | null
  missing: number | null
  firstMissing: string | null
  upTo: string | null
  hits: number
}

export type ReplaySymbolView = {
  symbol: string
  name: string | null
  hits: number
  closeOnlyHits: number
  reason: NoTriggerReason | null
  earliest: string | null
  error: string | null
}

export type ReplayView = {
  feature: MinuteFeature
  op: MinuteOp
  threshold: number
  triggers: ReplayTriggerView[]
  days: ReplayDayView[]
  symbols: ReplaySymbolView[]
  /** 区间里的交易日（覆盖矩阵的列，按日子排）。 */
  dates: string[]
}

/** cn.minuteReplay 的原表（三种行）→ 件的样子。条件读第一行的（每行都带）。 */
export function replayOf(rows: readonly DatasetRow[], fallback: ReplayParams): ReplayView {
  const triggers: ReplayTriggerView[] = []
  const days: ReplayDayView[] = []
  const symbols: ReplaySymbolView[] = []
  for (const row of rows) {
    const symbol = str(row.symbol)
    if (!symbol) continue
    if (row.kind === 'trigger') {
      const date = str(row.date)
      const clock = str(row.clock)
      const time = num(row.time)
      if (!date || !clock || time === null) continue
      triggers.push({
        key: `${symbol}@${time}`,
        symbol,
        name: str(row.name),
        date,
        clock,
        time,
        value: num(row.value),
        prev: num(row.prev),
        closeOnly: (str(row.issues) ?? '').includes('closeOnly'),
      })
    } else if (row.kind === 'day') {
      const date = str(row.date)
      const status = oneOf(DAY_STATUSES, row.status)
      if (!date || !status) continue
      days.push({
        symbol,
        date,
        status,
        issues: (str(row.issues) ?? '').split(',').filter(Boolean),
        expected: num(row.expected),
        present: num(row.present),
        missing: num(row.missing),
        firstMissing: str(row.firstMissing),
        upTo: str(row.upTo),
        hits: num(row.hits) ?? 0,
      })
    } else if (row.kind === 'symbol') {
      symbols.push({
        symbol,
        name: str(row.name),
        hits: num(row.hits) ?? 0,
        closeOnlyHits: num(row.closeOnlyHits) ?? 0,
        reason: oneOf(NO_TRIGGER_REASONS, row.reason),
        earliest: str(row.earliest),
        error: str(row.error),
      })
    }
  }
  const first = rows[0]
  return {
    feature: oneOf(MINUTE_FEATURE_IDS, first?.feature) ?? fallback.feature,
    op: oneOf(MINUTE_OPS, first?.op) ?? fallback.op,
    threshold: num(first?.threshold) ?? fallback.threshold,
    triggers: triggers.sort((a, b) => a.time - b.time || a.symbol.localeCompare(b.symbol)),
    days,
    symbols,
    dates: [...new Set(days.map((day) => day.date))].sort(),
  }
}

/** 拿到了柱的只 × 日（算了的与判断不了的）。 */
const judged = (day: ReplayDayView) => day.status === 'ok' || day.status === 'undecidable'

/** 回放的覆盖小结：算了几只 × 几天、其中有问题的几天、够不到的几天。 */
export function coverageTally(view: Pick<ReplayView, 'days'>): {
  total: number
  ok: number
  flagged: number
  outOfRange: number
  missingDays: number
  full: number
  closeOnly: number
  undecidable: number
} {
  const ok = view.days.filter((day) => day.status === 'ok')
  return {
    total: view.days.length,
    ok: ok.length,
    flagged: ok.filter((day) => day.issues.length > 0).length,
    full: view.days.filter((day) => judged(day) && !day.issues.includes('closeOnly')).length,
    closeOnly: view.days.filter((day) => judged(day) && day.issues.includes('closeOnly')).length,
    undecidable: view.days.filter((day) => day.status === 'undecidable').length,
    outOfRange: view.days.filter((day) => day.status === 'outOfRange').length,
    missingDays: view.days.filter((day) => day.status !== 'ok' && day.status !== 'outOfRange').length,
  }
}

/** 所有标的里分钟数据最早到哪天（回看到哪天）；都没有是 null。 */
export const earliestOf = (symbols: readonly ReplaySymbolView[]): string | null =>
  symbols
    .map((one) => one.earliest)
    .filter((date): date is string => date !== null)
    .sort()[0] ?? null

// ── 参数 ──────────────────────────────────────────────

export type ReplayParams = {
  feature: MinuteFeature
  op: MinuteOp
  /** 界面上的写法：比例是百分数（2 是 2%）。 */
  threshold: number
  /** watchlist：用面板跟的自选列表；manual：用手填的代码。 */
  universe: 'watchlist' | 'manual'
  codes: string
  start: string
  end: string
}

/** 每个特征一开始给的比较方式与阈值（界面写法）：放量比 3 倍、涨跌幅上穿 2%、距高低 0（创新高 / 新低）、距涨停 −1%。 */
export const DEFAULT_CONDITIONS: Readonly<Record<MinuteFeature, { op: MinuteOp; threshold: number }>> = {
  price: { op: 'crossUp', threshold: 10 },
  vwap: { op: 'crossUp', threshold: 10 },
  pctVsPrevClose: { op: 'crossUp', threshold: 2 },
  pctFromOpen: { op: 'crossUp', threshold: 2 },
  volRatio1: { op: 'gte', threshold: 3 },
  volRatio3: { op: 'gte', threshold: 2 },
  volRatio5: { op: 'gte', threshold: 2 },
  dayHighDist: { op: 'gte', threshold: 0 },
  dayLowDist: { op: 'lte', threshold: 0 },
  open30HighDist: { op: 'crossUp', threshold: 0 },
  open30LowDist: { op: 'crossDown', threshold: 0 },
  limitUpDist: { op: 'crossUp', threshold: -1 },
  limitDownDist: { op: 'crossDown', threshold: 1 },
}

const DAY = 86_400_000
const isoDate = (time: number) => new Date(time).toISOString().slice(0, 10)
const shift = (date: string, days: number) => isoDate(Date.parse(`${date}T00:00:00Z`) + days * DAY)

/** today 往前数 count 个 A 股交易日（含 today 若它是交易日），返回最早那天。 */
export function tradingDaysBack(today: string, count: number): string {
  let date = today
  let seen = 0
  for (let guard = 0; guard < 400; guard++) {
    if (isTradingDay(date, 'cn')) {
      seen++
      if (seen >= count) return date
    }
    date = shift(date, -1)
  }
  return date
}

/** 回放一开始的参数：放量比 ≥ 3 倍、自选列表、最近 5 个交易日（数据源能回看的天数，见服务端 minute-signals.ts）。 */
export function defaultReplayParams(today: string): ReplayParams {
  return {
    feature: 'volRatio1',
    ...DEFAULT_CONDITIONS.volRatio1,
    universe: 'watchlist',
    codes: '',
    start: tradingDaysBack(today, 5),
    end: today,
  }
}

/** 存在数据模型里的参数（坏的、缺的用默认）。 */
export function replayParamsOf(value: unknown, today: string): ReplayParams {
  const base = defaultReplayParams(today)
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return base
  const raw = value as Record<string, unknown>
  const date = (input: unknown) => (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input) ? input : null)
  return {
    feature: oneOf(MINUTE_FEATURE_IDS, raw.feature) ?? base.feature,
    op: oneOf(MINUTE_OPS, raw.op) ?? base.op,
    threshold: num(raw.threshold) ?? base.threshold,
    universe: raw.universe === 'manual' ? 'manual' : 'watchlist',
    codes: typeof raw.codes === 'string' ? raw.codes.slice(0, 4000) : '',
    start: date(raw.start) ?? base.start,
    end: date(raw.end) ?? base.end,
  }
}

/** 区间对不对：起不晚于止、不超过 60 天（REPLAY_LIMITS，TSP 的上限）。对是 null。 */
export function rangeProblem(start: string, end: string): 'order' | 'tooLong' | null {
  if (start > end) return 'order'
  if ((Date.parse(end) - Date.parse(start)) / DAY > REPLAY_LIMITS.days) return 'tooLong'
  return null
}

/**
 * 手填的代码 → 品种：认 600519、600519.XSHG、sh600519、SZ000001、bj920999；六位数按首位分场所（6 沪，0 / 3 深，4 / 8 / 92 北）。
 * 认不出的单列出来（界面写「这几个认不出」），去重，最多 200 只（REPLAY_LIMITS），多的写在 dropped。
 */
export function parseCodes(text: string): { symbols: string[]; bad: string[]; dropped: number } {
  const symbols: string[] = []
  const bad: string[] = []
  for (const token of text.split(/[\s,，、;；]+/).filter(Boolean)) {
    const symbol = symbolOf(token)
    if (!symbol) bad.push(token)
    else if (!symbols.includes(symbol)) symbols.push(symbol)
  }
  return {
    symbols: symbols.slice(0, REPLAY_LIMITS.symbols),
    bad,
    dropped: Math.max(0, symbols.length - REPLAY_LIMITS.symbols),
  }
}

function symbolOf(token: string): string | null {
  const full = /^(\d{6})\.(XSHG|XSHE|BJSE)$/i.exec(token)
  if (full) return `${full[1]}.${full[2].toUpperCase()}`
  const prefixed = /^(sh|sz|bj)(\d{6})$/i.exec(token)
  if (prefixed) return `${prefixed[2]}.${{ sh: 'XSHG', sz: 'XSHE', bj: 'BJSE' }[prefixed[1].toLowerCase()]}`
  if (!/^\d{6}$/.test(token)) return null
  if (token.startsWith('92') || token.startsWith('4') || token.startsWith('8')) return `${token}.BJSE`
  if (token.startsWith('6')) return `${token}.XSHG`
  if (token.startsWith('0') || token.startsWith('3')) return `${token}.XSHE`
  return null
}

/** 自选列表里的 A 股（别的市场的品种不进回放）。 */
export const ashareOnly = (symbols: readonly string[]): string[] =>
  symbols.filter((symbol) => /^\d{6}\.(XSHG|XSHE|BJSE)$/.test(symbol))

/** 依据的各段：比较的两边与读数（界面按语言拼成一句）。cross 是上穿下穿：写前一根、阈值、这一根三段。 */
export function basisParts(
  op: MinuteOp,
  threshold: number,
  value: number | null,
  prev: number | null,
):
  | { kind: 'cross'; prev: number | null; threshold: number; value: number | null; sign: ['≤' | '≥', '<' | '>'] }
  | {
      kind: 'compare'
      value: number | null
      threshold: number
      sign: '>' | '≥' | '<' | '≤'
      prev: number | null
    } {
  if (op === 'crossUp') return { kind: 'cross', prev, threshold, value, sign: ['≤', '<'] }
  if (op === 'crossDown') return { kind: 'cross', prev, threshold, value, sign: ['≥', '>'] }
  const sign = ({ gt: '>', gte: '≥', lt: '<', lte: '≤' } as const)[op]
  return { kind: 'compare', value, threshold, sign, prev }
}

/** 读数在界面上怎么写：比例（表里是百分数）带 %，放量比带 ×，价两位小数。 */
export function readingText(feature: MinuteFeature, value: number | null): string {
  if (value === null) return '—'
  const unit = FEATURE_UNIT[feature]
  if (unit === 'ratio') return `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(2)}%`
  if (unit === 'multiple') return `${value.toFixed(2)}×`
  return value.toFixed(2)
}

/** CSV 的一格：有逗号、引号、换行的加引号，引号写两遍。 */
const cell = (value: unknown): string => {
  if (value === null || value === undefined) return ''
  const text =
    typeof value === 'string'
      ? value
      : typeof value === 'number' || typeof value === 'boolean'
        ? String(value)
        : JSON.stringify(value)
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

/**
 * 导出 CSV：回放的整张原表（三种行都在，列就是数据集的列，见 wire/cn/minute-signals.ts），不按界面上的筛选与收列截（「显示方式只管怎么画」）。
 */
export function replayCsv(rows: readonly DatasetRow[]): string {
  const columns = CN_MINUTE_REPLAY.fields.map((field) => field.name)
  const lines = [columns.map(cell).join(',')]
  for (const row of rows) lines.push(columns.map((column) => cell(row[column])).join(','))
  return `${lines.join('\r\n')}\r\n`
}
