import { compareFrames, frameLabel, parseFrame } from '@katanaview/market'
import type { Layer, PanelContext, Settings } from '../kit/types'
import {
  BAR_SIZES,
  BAR_TYPES,
  REVERSAL_VALUE,
  TIMEFRAME_GROUPS,
  TIMEFRAMES,
  chartRule,
  labelOf,
  orderFlowWindow,
  set,
} from './shared'

// 周期面板的模型：一个周期是一根时间柱（M5）、或一种非时间柱加大小（Range 100、Reversal 7/4）。
// 面板分节、每节的预设、收藏、自定义、哪一行是当前，都是这里的纯函数；界面（TimeframePanel）和数字键、工具条共用。
//
// 行为出处（只参考行为，不抄代码）：
// - TradingView 的周期下拉（2026-10-10 在 tradingview.com 读 DOM 与截图，记在 #221 的补记评论里）：一列分节面板，节头可折叠，
//   每行一颗星，收藏的按周期从小到大排在工具条上，「Add custom interval…」弹小对话框，加进来的周期出现在对应的节里；
//   节与预设：TICKS 1 / 10 / 100 / 1000、RANGES 1 / 10 / 100 / 1000。
// - ATAS X 的周期网格（2026-10-10 在 ATAS X 里逐项记下，#221 正文）：Volume 100 / 300 / 500 / 1000、Delta 500 / 1000 / 1500、
//   Renko 2 / 4 / 6、ReversalX 7/4 / 10/5；底下的 Set dates › Days count 就是「加载天数」。

export type PlainKind = 'tick' | 'volume' | 'delta' | 'range' | 'renko'
export type BarKind = PlainKind | 'reversal'
export type Interval =
  | { kind: 'time'; id: string }
  | { kind: PlainKind; size: number }
  /** Reversal 的大小是 Probe（走出多少个最小价位），value 是回撤多少个最小价位收柱。 */
  | { kind: 'reversal'; size: number; value: number }

/** 面板里非时间柱的先后（节的顺序、收藏的顺序都按它）。 */
export const BAR_KINDS: readonly BarKind[] = ['tick', 'volume', 'delta', 'range', 'renko', 'reversal']

/** 设置里「非时间柱大小」的范围（spec.tsx 的 barSize 字段）；自定义的大小也在这个范围里，不然设置会把它夹回去。 */
export const MIN_SIZE = 1
export const MAX_SIZE = 1_000_000

/** 周期的存法：时间柱写周期 id（任意合法的「单位 + 数字」，文法见 @katanaview/market 的 frames.ts），非时间柱写 `种类:大小`，Reversal 写 `reversal:Probe/Value`。favoriteTimeframes 和自定义列表都存它。 */
export const intervalKey = (interval: Interval): string =>
  interval.kind === 'time'
    ? interval.id
    : interval.kind === 'reversal'
      ? `reversal:${interval.size}/${interval.value}`
      : `${interval.kind}:${interval.size}`

/** 周期的存法的形状（favoriteTimeframes 字段据此在写入时挡掉不合法的）；时间柱的 id 是否合法由 validIntervalKey 判，非时间柱的大小是否在范围里由 parseInterval 再判。 */
export const INTERVAL_KEY_PATTERN = `^(?:(?:S|M|H|D|W|MN)\\d*|Y|(?:tick|volume|delta|range|renko):\\d+(?:\\.\\d+)?|reversal:\\d+/\\d+)$`

/** 周期的存法里的时间柱 id 必须是合法的周期 id（M0、M60 这类挡掉）；非时间柱的存法由 INTERVAL_KEY_PATTERN 管。 */
export const validIntervalKey = (key: string): boolean => !/^[A-Z]/.test(key) || parseFrame(key) !== null

/** Volume、Delta 的大小是成交量，可以有小数；别的是笔数或最小价位数，只能是整数。 */
const wholeOnly = (kind: BarKind) => kind !== 'volume' && kind !== 'delta'
const sizeOk = (kind: BarKind, size: number) =>
  Number.isFinite(size) && size >= MIN_SIZE && size <= MAX_SIZE && (!wholeOnly(kind) || Number.isInteger(size))

/** 造一个非时间柱周期；大小不在范围里、Reversal 没给回撤时是 null。 */
export function barInterval(kind: BarKind, size: number, value?: number): Interval | null {
  if (!sizeOk(kind, size)) return null
  if (kind !== 'reversal') return { kind, size }
  return value !== undefined && sizeOk('reversal', value) ? { kind, size, value } : null
}

export function parseInterval(key: string): Interval | null {
  if (parseFrame(key)) return { kind: 'time', id: key }
  const plain = /^(tick|volume|delta|range|renko):(\d+(?:\.\d+)?)$/.exec(key)
  if (plain) return barInterval(plain[1] as PlainKind, Number(plain[2]))
  const reversal = /^reversal:(\d+)\/(\d+)$/.exec(key)
  return reversal ? barInterval('reversal', Number(reversal[1]), Number(reversal[2])) : null
}

/** 行上写全称（「5 分钟」「Range 100」），工具条和周期按钮上写简称（时间柱 `M5`，非时间柱跟全称一样）。 */
export const intervalLabel = (interval: Interval): string =>
  interval.kind === 'time'
    ? frameLabel(interval.id)
    : `${labelOf(BAR_TYPES, interval.kind)} ${interval.size}${interval.kind === 'reversal' ? `/${interval.value}` : ''}`
export const shortLabel = (interval: Interval): string =>
  interval.kind === 'time' ? interval.id : intervalLabel(interval)

/** 设置里现在的周期。 */
export function currentInterval(settings: Settings): Interval {
  const kind = BAR_KINDS.find((item) => item === settings.barType)
  if (!kind) return { kind: 'time', id: String(settings.timeframe) }
  const size = Number(settings.barSize)
  return kind === 'reversal' ? { kind, size, value: Number(settings.reversalValue) } : { kind, size }
}

/** 先时间柱（从短到长），再各种非时间柱（BAR_KINDS 的先后），同一种按大小从小到大。 */
export function compareIntervals(a: Interval, b: Interval): number {
  if (a.kind === 'time' || b.kind === 'time') {
    if (a.kind !== b.kind) return a.kind === 'time' ? -1 : 1
    const [first, second] = [parseFrame((a as { id: string }).id), parseFrame((b as { id: string }).id)]
    return first && second ? compareFrames(first, second) : first ? -1 : second ? 1 : 0
  }
  if (a.kind !== b.kind) return BAR_KINDS.indexOf(a.kind) - BAR_KINDS.indexOf(b.kind)
  const value = (interval: Interval) => (interval.kind === 'reversal' ? interval.value : 0)
  return a.size - b.size || value(a) - value(b)
}

// ── 节与预设 ────────────────────────────────────────────────

/**
 * 每种非时间柱的预设。规则：TradingView 有这种柱的用它的预设（Tick、Range），没有的用 ATAS 的（Volume、Delta、Renko、Reversal）；
 * 我们的默认大小（BAR_SIZES，决策记录里定的）不在其中就补上（见 presetsOf）。
 */
const PLAIN_PRESETS: Record<PlainKind, readonly number[]> = {
  tick: [1, 10, 100, 500, 1000],
  volume: [100, 300, 500, 1000],
  delta: [100, 500, 1000, 1500],
  range: [1, 10, 100, 1000],
  renko: [2, 4, 6, 1000],
}
const REVERSAL_PRESETS: readonly (readonly [number, number])[] = [
  [7, 4],
  [10, 5],
  [1000, 500],
]

/** 一种非时间柱的预设，从小到大；默认大小一定在里面。 */
export function presetsOf(kind: BarKind): Interval[] {
  const defaults =
    kind === 'reversal' ? [barInterval(kind, BAR_SIZES[kind], REVERSAL_VALUE)] : [barInterval(kind, BAR_SIZES[kind])]
  const listed =
    kind === 'reversal'
      ? REVERSAL_PRESETS.map(([size, value]) => barInterval(kind, size, value))
      : PLAIN_PRESETS[kind].map((size) => barInterval(kind, size))
  return uniqueSorted([...listed, ...defaults].filter((item): item is Interval => item !== null))
}

export type Section =
  | { id: string; name: string; kind: 'time'; has: (timeId: string) => boolean }
  | { id: string; name: string; kind: BarKind }
export const SECTIONS: readonly Section[] = [
  ...TIMEFRAME_GROUPS.map(([id, name, has]): Section => ({ id, name, kind: 'time', has })),
  ...BAR_KINDS.map((kind): Section => ({ id: kind, name: labelOf(BAR_TYPES, kind), kind })),
]

export type TimeframeRow = {
  key: string
  interval: Interval
  label: string
  /** 用户自定义加的（行上有删除图标）；预设和「设置里手改的当前大小」不是。 */
  custom: boolean
  current: boolean
  favorite: boolean
}

function uniqueSorted(list: readonly Interval[]): Interval[] {
  const byKey = new Map(list.map((item) => [intervalKey(item), item]))
  return [...byKey.values()].sort(compareIntervals)
}

/**
 * 一节里的行：预设、这一种里自定义的、以及当前的周期（当前大小不在列表里时，例如设置里手改的，也列在它那一节里）。
 * customs 是个人偏好里存的自定义周期（周期的存法）；不合法的丢掉。
 */
export function sectionRows(
  section: Section,
  state: { settings: Settings; customs: readonly string[] },
): TimeframeRow[] {
  const current = currentInterval(state.settings)
  const currentKey = intervalKey(current)
  const favorites = new Set(favoriteKeys(state.settings.favoriteTimeframes))
  const preset: Interval[] =
    section.kind === 'time'
      ? TIMEFRAMES.filter(([id]) => section.has(id)).map(([id]): Interval => ({ kind: 'time', id }))
      : presetsOf(section.kind)
  const presetKeys = new Set(preset.map(intervalKey))
  const customs = state.customs
    .map(parseInterval)
    .filter(
      (interval): interval is Interval =>
        interval !== null &&
        interval.kind === section.kind &&
        (section.kind !== 'time' || section.has((interval as { id: string }).id)),
    )
  // 当前的周期、收藏里的周期不在预设与自定义里时（设置里手改的大小、删掉了自定义的收藏）也列在这一节里，才看得见、点得掉星。
  const extra = [current, ...favoriteIntervals(state.settings.favoriteTimeframes)].filter(
    (interval) => interval.kind !== 'time' && interval.kind === section.kind,
  )
  const customKeys = new Set(customs.map(intervalKey))
  return uniqueSorted([...preset, ...customs, ...extra]).map((interval) => {
    const key = intervalKey(interval)
    return {
      key,
      interval,
      label: intervalLabel(interval),
      custom: customKeys.has(key) && !presetKeys.has(key),
      current: key === currentKey,
      favorite: favorites.has(key),
    }
  })
}

// ── 收藏 ────────────────────────────────────────────────────

/** favoriteTimeframes 里合法的周期，去重、按先后排好（工具条上的先后、数字键的第几个都按它）。 */
export function favoriteIntervals(value: unknown): Interval[] {
  const keys = Array.isArray(value) ? value : []
  return uniqueSorted(
    keys.flatMap((key): Interval[] => {
      const interval = typeof key === 'string' ? parseInterval(key) : null
      return interval ? [interval] : []
    }),
  )
}
export const favoriteKeys = (value: unknown): string[] => favoriteIntervals(value).map(intervalKey)

/** 数字键 1–9、0 切到第 1–10 个收藏（工具条上从左到右的先后）；没有那个收藏时是 undefined。 */
export const favoriteForDigit = (value: unknown, digit: string): Interval | undefined =>
  /^[0-9]$/.test(digit) ? favoriteIntervals(value)[digit === '0' ? 9 : Number(digit) - 1] : undefined

/** 点星：收藏的取消、没收藏的加上；结果是排好的 favoriteTimeframes。 */
export function toggleFavorite(value: unknown, key: string): string[] {
  const keys = favoriteKeys(value)
  return favoriteKeys(keys.includes(key) ? keys.filter((item) => item !== key) : [...keys, key])
}

// ── 选中 ────────────────────────────────────────────────────

/** 切到一个周期（点一行、点工具条上的收藏、数字键都走这里）。类型最后改，免得先换了种类还带着上一种的大小。 */
export function chooseInterval(ctx: PanelContext, interval: Interval) {
  for (const [key, value] of intervalSettings(interval)) set(ctx, key, value)
}

/** 切到一个周期要改的几项设置（按这个先后改；别的面板用 panelAction 改时也是这几项）。 */
export function intervalSettings(interval: Interval): [string, string | number][] {
  if (interval.kind === 'time')
    return [
      ['barType', 'time'],
      ['timeframe', interval.id],
    ]
  const out: [string, string | number][] = [['barSize', interval.size]]
  if (interval.kind === 'reversal') out.push(['reversalValue', interval.value])
  out.push(['barType', interval.kind])
  return out
}

/**
 * 周期面板底下的「加载天数」要不要出：只在图从逐笔建柱、又按天数加载时（chartRule 不是 null，且不是 Order Flow——它只加载最近几分钟）。
 * 核实过（ChartBody 的 useChartConnect）：非时间柱，以及足迹、集群统计让时间柱也从逐笔建时，加载天数都生效。
 */
export const showsLoadDays = (settings: Settings, layers: readonly Layer[]): boolean =>
  chartRule(settings, layers) !== null && orderFlowWindow(settings) === null
