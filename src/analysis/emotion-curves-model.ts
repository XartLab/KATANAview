// SPDX-License-Identifier: AGPL-3.0-only
import type { TableRow } from './table-rows'

// 「情绪走势」件（EmotionCurves，#2703，复盘吧 Z49 / Z99「情绪数据」）的界面模型：选哪几条曲线、按单位分成几栏、
// 指数日 K 对到哪一天、点开某天的大面 / 大肉 / 压力高度是哪几只票。纯函数，件只管画。
// PIT 的第二道（第一道在服务端）：联动的交易日之后的行、指数 K 线一律丢掉——服务或数据源没照 date / end 截时，界面也不画「将来」。

export type CurveUnit = 'tier' | 'count' | 'ratio'
export type CurveKey =
  | 'maxStreak'
  | 'pressureHeight'
  | 'bigLoss'
  | 'bigGain'
  | 'limitUp'
  | 'limitDown'
  | 'broken'
  | 'tier2Plus'
  | 'newHigh100'
  | 'sealRate'
  | 'promote1to2'
  | 'prevLimitUpRedRate'
  | 'risingShare'

/** 曲线：列名与单位（tier 是板数、count 是家数、ratio 是小数比例）。次序就是下拉与图例的次序。 */
export const CURVES: readonly { key: CurveKey; unit: CurveUnit }[] = [
  { key: 'maxStreak', unit: 'tier' },
  { key: 'pressureHeight', unit: 'tier' },
  { key: 'bigLoss', unit: 'count' },
  { key: 'bigGain', unit: 'count' },
  { key: 'limitUp', unit: 'count' },
  { key: 'limitDown', unit: 'count' },
  { key: 'broken', unit: 'count' },
  { key: 'tier2Plus', unit: 'count' },
  { key: 'newHigh100', unit: 'count' },
  { key: 'sealRate', unit: 'ratio' },
  { key: 'promote1to2', unit: 'ratio' },
  { key: 'prevLimitUpRedRate', unit: 'ratio' },
  { key: 'risingShare', unit: 'ratio' },
]
const UNIT_ORDER: readonly CurveUnit[] = ['tier', 'count', 'ratio']
const KEYS = new Set<string>(CURVES.map((curve) => curve.key))

/** 默认画的四条：最新高度对压力高度、大面对大肉（#2703 的四项，复盘吧「情绪数据」页把它们两两放在一起看）。 */
export const DEFAULT_CURVES: readonly CurveKey[] = ['maxStreak', 'pressureHeight', 'bigLoss', 'bigGain']
/** 最多叠几个指数。依据: #2703 实现决定（「最多 3 个指数」，照复盘吧 Z99）。 */
export const MAX_INDEXES = 3
/** 区间（交易日数）：30 / 90 / 180 与「全部」。全部取服务允许的最多 400 天（wire/cn/history.ts 的 days 上限），日线存档实际只有 260 天。 */
export const WINDOWS = ['30', '90', '180', '400'] as const

const list = (text: unknown): string[] =>
  typeof text === 'string'
    ? text
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
    : []

/** 参数里的曲线（逗号隔开）；一条都认不出时回默认的四条。 */
export function parseCurves(text: unknown): CurveKey[] {
  const picked = [...new Set(list(text).filter((key) => KEYS.has(key)))] as CurveKey[]
  return picked.length > 0 ? picked : [...DEFAULT_CURVES]
}

/** 参数里的指数（逗号隔开），去重，最多 MAX_INDEXES 个。 */
export const parseIndexes = (text: unknown): string[] => [...new Set(list(text))].slice(0, MAX_INDEXES)

export const parseWindow = (text: unknown): (typeof WINDOWS)[number] => WINDOWS.find((value) => value === text) ?? '30'

/** 选中的曲线按单位分栏：板数、家数、比例各一栏，空的不出。 */
export function panesOf(curves: readonly CurveKey[]): { unit: CurveUnit; keys: CurveKey[] }[] {
  return UNIT_ORDER.flatMap((unit) => {
    const keys = CURVES.filter((curve) => curve.unit === unit && curves.includes(curve.key)).map((curve) => curve.key)
    return keys.length > 0 ? [{ unit, keys }] : []
  })
}

export type Day = {
  date: string
  values: Record<CurveKey, number | null>
  missing: string | null
}

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const DATE = /^\d{4}-\d{2}-\d{2}$/

/** 表 → 一天一项，从早到晚；upTo（联动的交易日）之后的行丢掉（PIT），upTo 为 null 是不限。 */
export function daysOf(rows: readonly TableRow[], upTo: string | null): Day[] {
  return rows
    .flatMap((row): Day[] => {
      const date = typeof row.date === 'string' && DATE.test(row.date) ? row.date : null
      if (date === null || (upTo !== null && date > upTo)) return []
      const values = Object.fromEntries(CURVES.map((curve) => [curve.key, num(row[curve.key])])) as Day['values']
      return [{ date, values, missing: typeof row.missing === 'string' && row.missing ? row.missing : null }]
    })
    .sort((a, b) => a.date.localeCompare(b.date))
}

export type Candle = { open: number; high: number; low: number; close: number }

const BEIJING_MS = 8 * 3_600_000
const beijingDate = (time: number) => new Date(time + BEIJING_MS).toISOString().slice(0, 10)

/**
 * 指数日 K 对到横轴的每一天（北京日期）；那天没有 K 线是 null（不连、不补）。只认横轴上的日子，所以横轴（已按联动交易日截过）之后的 K 线
 * 画不上去（PIT）。同一天有两根（数据源按别的时区切日）取后一根。
 */
export function candlesOn(
  bars: readonly { time: number; open: number; high: number; low: number; close: number }[],
  dates: readonly string[],
): (Candle | null)[] {
  const byDate = new Map<string, Candle>()
  for (const bar of bars) {
    const date = beijingDate(bar.time)
    if (![bar.open, bar.high, bar.low, bar.close].every((value) => Number.isFinite(value) && value > 0)) continue
    byDate.set(date, { open: bar.open, high: bar.high, low: bar.low, close: bar.close })
  }
  return dates.map((date) => byDate.get(date) ?? null)
}

/** 纵轴范围：画出来的值（含 0 与否由 zero 定），上下各留 6%；全是同一个数时撑开一点。没有数是 null。 */
export function rangeOf(values: readonly (number | null)[], zero: boolean): [number, number] | null {
  const known = values.filter((value): value is number => value !== null)
  if (known.length === 0) return null
  let low = Math.min(...known, ...(zero ? [0] : []))
  let high = Math.max(...known, ...(zero ? [0] : []))
  if (high - low < 1e-12) {
    high += Math.max(1, Math.abs(high) * 0.01)
    if (!zero) low -= Math.max(1, Math.abs(low) * 0.01)
  }
  const pad = (high - low) * 0.06
  return [zero && low >= 0 ? low : low - pad, high + pad]
}

/** 连续有数的一段一条线；缺数的日子断开（不连过去、不当 0）。返回每段的 [下标, 值]。 */
export function runsOf(values: readonly (number | null)[]): [number, number][][] {
  const runs: [number, number][][] = []
  let run: [number, number][] = []
  values.forEach((value, at) => {
    if (value === null) {
      if (run.length > 0) runs.push(run)
      run = []
    } else run.push([at, value])
  })
  if (run.length > 0) runs.push(run)
  return runs
}

export type MemberKind = 'bigLoss' | 'bigGain' | 'pressure'
export const MEMBER_KINDS: readonly MemberKind[] = ['bigLoss', 'bigGain', 'pressure']
/** 点开的格子对应哪一列：压力高度那一格点开看的是「大面或收跌停」的票。 */
export const KIND_COLUMN: Record<MemberKind, CurveKey> = {
  bigLoss: 'bigLoss',
  bigGain: 'bigGain',
  pressure: 'pressureHeight',
}

/**
 * 那天这一格能不能点开：看清单是不是空的，不看格子里的数（#2708 Codex P2）。大面、大肉的清单只数就是那一格；
 * 压力高度的清单是「大面或收跌停」的票，压力高度为 0 时它可能不空（昨日 0 板的票跌停），所以按大面家数与跌停家数判。
 * 跌停家数近 30 天读涨停四池、更早由日线推算，跟明细的口径可能差几只；判成能点而点开是空的，件里写「这一天没有这类票」。
 */
export function canExpand(day: Day, kind: MemberKind): boolean {
  const { bigLoss, bigGain, limitDown, pressureHeight } = day.values
  if (kind === 'bigLoss') return (bigLoss ?? 0) > 0
  if (kind === 'bigGain') return (bigGain ?? 0) > 0
  return pressureHeight !== null && ((pressureHeight ?? 0) > 0 || (bigLoss ?? 0) > 0 || (limitDown ?? 0) > 0)
}

/**
 * 明细里某一类的票：大面按高点回撤、大肉按低点反弹从大到小；压力高度是大面或收在跌停价的，按昨日连板从高到低（最高那只就是压力高度）。
 * 并列的按代码。明细表的日期不是要看的那天（还在取、或取回来的是别的日子）是空。
 */
export function membersOf(rows: readonly TableRow[], kind: MemberKind, date: string): TableRow[] {
  const picked = rows.filter((row) => {
    if (row.date !== date) return false
    if (kind === 'pressure') return row.bigLoss === true || row.limitDownClose === true
    return row[kind] === true
  })
  const column = kind === 'bigLoss' ? 'drawdownPercent' : kind === 'bigGain' ? 'reboundPercent' : 'prevStreak'
  return [...picked].sort(
    (a, b) => (num(b[column]) ?? -1) - (num(a[column]) ?? -1) || String(a.symbol).localeCompare(String(b.symbol)),
  )
}
