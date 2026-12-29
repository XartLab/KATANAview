// SPDX-License-Identifier: AGPL-3.0-only
import type {
  CalendarItem,
  LadderItem,
  LadderLevel,
  LadderStatus,
  RatingGroup,
  RegimeColor,
  RegimeSegment,
  RegimeState,
} from '@katana-ui/react/quant'
import type { AttributionItem, TimelineEvent, EventKind } from '@katana-ui/react/blocks'
import { formatValue, plainText } from './format'
import type { TableRow } from './table-rows'
import type { RatingItem, RuleKind } from './technical-rating'

// 新增件（Ladder、Timeline、Attribution、Calendar、Rating，#2192）的取数：表格的行 → KatanaUI 件要的形状。
// 全是纯函数：字段名由定义给，值不在或不是数的一律跳过那一项（不补 0、不画假数据，决策记录 0005）。

const finite = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined
const text = (value: unknown): string | undefined => {
  const out = plainText(value)
  return out === '' ? undefined : out
}

export const LADDER_STATUSES = ['sealed', 'broken', 'down', 'none'] as const

export type LadderFields = {
  boardField: string
  codeField: string
  nameField: string
  changeField: string
  statusField: string
  statusMap?: Readonly<Record<string, string>>
  firstSealField?: string
  sealAmountField?: string
  opensField?: string
  industryField?: string
  promotedField?: string
  candidatesField?: string
}

const isStatus = (value: string): value is LadderStatus => (LADDER_STATUSES as readonly string[]).includes(value)

/** 按连板数分层；changeField 是小数（0.1 是 +10%），件要的是百分数，这里乘 100。 */
export function ladderLevels(rows: readonly TableRow[], f: LadderFields): LadderLevel[] {
  const levels = new Map<number, { items: LadderItem[]; promoted?: [number, number] }>()
  for (const row of rows) {
    const board = finite(row[f.boardField])
    const code = text(row[f.codeField])
    const change = finite(row[f.changeField])
    if (board === undefined || code === undefined || change === undefined) continue
    const raw = plainText(row[f.statusField])
    const mapped = f.statusMap?.[raw] ?? raw
    const level = levels.get(board) ?? { items: [] }
    level.items.push({
      code,
      name: text(row[f.nameField]) ?? code,
      change: change * 100,
      status: isStatus(mapped) ? mapped : 'none',
      firstSeal: f.firstSealField ? text(row[f.firstSealField]) : undefined,
      sealAmount: f.sealAmountField ? finite(row[f.sealAmountField]) : undefined,
      opens: f.opensField ? finite(row[f.opensField]) : undefined,
      industry: f.industryField ? text(row[f.industryField]) : undefined,
    })
    const done = f.promotedField ? finite(row[f.promotedField]) : undefined
    const total = f.candidatesField ? finite(row[f.candidatesField]) : undefined
    if (done !== undefined && total !== undefined) level.promoted ??= [done, total]
    levels.set(board, level)
  }
  return [...levels.entries()].map(([board, level]) => ({ board, ...level }))
}

export const TIMELINE_KINDS = ['anomaly', 'notice', 'fill', 'alert', 'run'] as const
const isKind = (value: string): value is EventKind => (TIMELINE_KINDS as readonly string[]).includes(value)

export type TimelineFields = {
  timeField: string
  labelField: string
  kindField?: string
  kindMap?: Readonly<Record<string, string>>
  symbolField?: string
  keyField?: string
}

export function timelineEvents(rows: readonly TableRow[], f: TimelineFields): TimelineEvent[] {
  return rows.flatMap((row, index): TimelineEvent[] => {
    const at = finite(row[f.timeField])
    const label = text(row[f.labelField])
    if (at === undefined || label === undefined) return []
    const raw = f.kindField ? plainText(row[f.kindField]) : ''
    const kind = f.kindMap?.[raw] ?? raw
    return [
      {
        id: (f.keyField ? text(row[f.keyField]) : undefined) ?? `${at}:${index}`,
        at,
        kind: isKind(kind) ? kind : 'anomaly',
        label,
        symbol: f.symbolField ? text(row[f.symbolField]) : undefined,
      },
    ]
  })
}

export type AttributionFields = { labelField: string; valueField: string; keyField?: string; feeField?: string }

export function attributionItems(rows: readonly TableRow[], f: AttributionFields): AttributionItem[] {
  return rows.flatMap((row, index): AttributionItem[] => {
    const value = finite(row[f.valueField])
    const label = text(row[f.labelField])
    if (value === undefined || label === undefined) return []
    return [
      {
        key: (f.keyField ? text(row[f.keyField]) : undefined) ?? `${label}:${index}`,
        label,
        value,
        kind: f.feeField && row[f.feeField] === true ? 'fee' : 'item',
      },
    ]
  })
}

export type CalendarFields = {
  timeField: string
  nameField: string
  regionField: string
  regionNameField?: string
  importanceField?: string
  actualField?: string
  forecastField?: string
  previousField?: string
}

/** 日历只收经济事件（件里另三类：财报、分红、新股，等有数据集再接）。数值照 formatValue 的口径写成文字，没有的是 undefined（件里写「—」）。 */
export function calendarEvents(
  rows: readonly TableRow[],
  f: CalendarFields,
): Extract<CalendarItem, { importance: 1 | 2 | 3 }>[] {
  return rows.flatMap((row, index) => {
    const at = finite(row[f.timeField])
    const name = text(row[f.nameField])
    const region = text(row[f.regionField])
    if (at === undefined || name === undefined || region === undefined) return []
    const level = f.importanceField ? finite(row[f.importanceField]) : undefined
    const shown = (field?: string) => {
      if (!field || row[field] === undefined || row[field] === null) return undefined
      const value = row[field]
      return typeof value === 'number' ? formatValue(value, 'number').text : text(value)
    }
    return [
      {
        id: `${at}:${index}`,
        at,
        region,
        regionName: (f.regionNameField ? text(row[f.regionNameField]) : undefined) ?? region,
        name,
        importance: (level === 3 ? 3 : level === 2 ? 2 : 1) as 1 | 2 | 3,
        actual: shown(f.actualField),
        forecast: shown(f.forecastField),
        previous: shown(f.previousField),
      },
    ]
  })
}

export type RatingGroupFields = {
  label: string
  valueField: string
  sellField: string
  neutralField: string
  buyField: string
}

/** 评级盘：取第一行，每组一个分数（−1 到 +1）和卖出、中性、买入的个数；缺任何一个数的组不画。 */
export function ratingGroups(row: TableRow | undefined, groups: readonly RatingGroupFields[]): RatingGroup[] {
  if (!row) return []
  return groups.flatMap((group, index): RatingGroup[] => {
    const value = finite(row[group.valueField])
    const sell = finite(row[group.sellField])
    const neutral = finite(row[group.neutralField])
    const buy = finite(row[group.buyField])
    if (value === undefined || sell === undefined || neutral === undefined || buy === undefined) return []
    return [{ key: String(index), label: group.label, value, counts: { sell, neutral, buy } }]
  })
}

const RATING_GROUPS = new Set(['ma', 'osc'])
const RULE_KINDS: ReadonlySet<string> = new Set<RuleKind>([
  'ma',
  'ichimoku',
  'rsi',
  'stoch',
  'cci',
  'adx',
  'ao',
  'momentum',
  'macd',
  'stochRsi',
  'williamsR',
  'bbp',
  'uo',
])
const nullable = (value: unknown): number | null | undefined => (value === null ? null : finite(value))

/**
 * 评级的每项明细（#2665）：第一行里 itemsField 那一列，平台函数 technicalRating 给的 items。
 * 形状对不上的项跳过；判定只认 −1、0、1 与 null（数据不够）。
 */
export function ratingItems(row: TableRow | undefined, itemsField: string | undefined): RatingItem[] {
  const list = row && itemsField ? row[itemsField] : undefined
  if (!Array.isArray(list)) return []
  return list.flatMap((entry: unknown): RatingItem[] => {
    if (typeof entry !== 'object' || entry === null) return []
    const one = entry as Record<string, unknown>
    const verdict = one.verdict === null ? null : finite(one.verdict)
    const value = nullable(one.value)
    const contribution = nullable(one.contribution)
    const need = finite(one.need)
    if (
      typeof one.key !== 'string' ||
      typeof one.name !== 'string' ||
      typeof one.group !== 'string' ||
      !RATING_GROUPS.has(one.group) ||
      typeof one.rule !== 'string' ||
      !RULE_KINDS.has(one.rule) ||
      (verdict !== null && verdict !== -1 && verdict !== 0 && verdict !== 1) ||
      value === undefined ||
      contribution === undefined ||
      need === undefined
    )
      return []
    return [
      {
        key: one.key,
        name: one.name,
        group: one.group as RatingItem['group'],
        rule: one.rule as RuleKind,
        value,
        verdict: verdict as RatingItem['verdict'],
        contribution,
        need,
      },
    ]
  })
}

export type RegimeFields = {
  field: string
  states: readonly { value: string; label: string; color?: number }[]
}

/**
 * 没写颜色的状态按次序取的系列色：RegimeStrip 说 6 态以内挑色距大的几个（如 1、2、4、7），再多的接着用剩下的。
 * 颜色是类别不是好坏，状态靠图例里的名字认。
 */
const REGIME_COLORS: readonly RegimeColor[] = [1, 2, 4, 7, 3, 5, 6]

const isRegimeColor = (value: number | undefined): value is RegimeColor =>
  value !== undefined && Number.isInteger(value) && value >= 1 && value <= 7

/**
 * 每个状态的颜色：写了的照写的；没写的按 REGIME_COLORS 的次序挑，跳过别的状态已经写明的色，免得两态同色。
 * states 最多 7 个、系列色正好 7 个，只有写的人自己写重了才会不够，那时再从头轮。
 */
function regimeColors(given: readonly (number | undefined)[]): RegimeColor[] {
  const taken = new Set(given.filter(isRegimeColor))
  const free = REGIME_COLORS.filter((color) => !taken.has(color))
  let next = 0
  return given.map((value) => {
    if (isRegimeColor(value)) return value
    const i = next++
    return free[i] ?? REGIME_COLORS[i % REGIME_COLORS.length]!
  })
}

/**
 * Series 的状态带（#2192，KatanaUI #109 第 7 项的 RegimeStrip）：每一行的 field 是当时所处的状态，连着相同的几行并成一段。
 * 段用行号作单位，左右各让半格（行 i 占 [i − 0.5, i + 0.5)），跟序列图上第 i 个点对齐；值不在 states 里的行断开、不画。
 */
export function seriesRegimes(
  rows: readonly TableRow[],
  f: RegimeFields,
): { segments: RegimeSegment[]; states: RegimeState[] } {
  const colors = regimeColors(f.states.map((state) => state.color))
  const states = f.states.map((state, i) => ({ id: state.value, name: state.label, color: colors[i]! }))
  const known = new Set(states.map((state) => state.id))
  const segments: RegimeSegment[] = []
  rows.forEach((row, i) => {
    const value = text(row[f.field])
    if (value === undefined || !known.has(value)) return
    const last = segments.at(-1)
    if (last && last.state === value && last.to === i - 0.5) last.to = i + 0.5
    else segments.push({ from: i - 0.5, to: i + 0.5, state: value })
  })
  return { segments, states }
}

export type SeriesEventFields = {
  /** 事件的时间字段，跟序列的横轴字段同一种单位（毫秒时间戳，或同样写法的日子文字）。 */
  xField: string
  labelField: string
  detailField?: string
  /** 取值 up、down、mixed（别的值不上色）。 */
  toneField?: string
}

export type SeriesEventPlace = {
  index: number
  label: string
  detail?: string
  tone?: 'up' | 'down' | 'mixed'
  /** 这条事件的原行：点了联动时用。 */
  row: TableRow
}

/**
 * Series 的事件旗（#2423）：把事件行落到序列的行上。时间是毫秒时：落在不晚于它的最后一行；早于第一行、或晚过最后一行一格以上的不在这段时间里，
 * 数进 outside，不画也不丢。时间是文字（日子）时按相等找行。缺标签或时间的事件跳过，也算进 outside（图上没有它）。
 */
export function seriesEventPlaces(
  rows: readonly TableRow[],
  xField: string,
  events: readonly TableRow[],
  f: SeriesEventFields,
): { places: SeriesEventPlace[]; outside: number } {
  const xs = rows.map((row) => row[xField])
  const times = xs.map(finite)
  const known = times.filter((x): x is number => x !== undefined)
  const first = known[0]
  const last = known.at(-1)
  const step = known.length > 1 ? (last! - first!) / (known.length - 1) : 0
  const places: SeriesEventPlace[] = []
  let outside = 0
  for (const row of events) {
    const label = text(row[f.labelField])
    const at = row[f.xField]
    let index = -1
    if (label !== undefined && typeof at === 'number' && first !== undefined && last !== undefined) {
      if (at >= first && at <= last + step) index = times.findLastIndex((x) => x !== undefined && x <= at)
    } else if (label !== undefined && typeof at === 'string') index = xs.indexOf(at)
    if (index < 0 || label === undefined) {
      outside += 1
      continue
    }
    const tone = f.toneField ? row[f.toneField] : undefined
    places.push({
      index,
      label,
      detail: f.detailField ? text(row[f.detailField]) : undefined,
      tone: tone === 'up' || tone === 'down' || tone === 'mixed' ? tone : undefined,
      row,
    })
  }
  return { places, outside }
}
