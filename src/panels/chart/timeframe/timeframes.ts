// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { textOf } from '../../../i18n/text'
import { translateText } from '../../../i18n/translate-message'
import {
  FRAME_LIMITS,
  FRAME_UNITS,
  FRAME_UNIT_NAMES,
  canonicalFrame,
  compareFrames,
  frameId,
  frameLabel,
  parseFrame,
  type FrameUnit,
} from '@katanaview/market/frames'
import type { Layer, PanelContext, Settings } from '../../kit/types'
import { frameTag } from '../frame-tag'
import {
  BAR_SIZES,
  BAR_TYPES,
  LINE_BREAK_MINUTES,
  MAX_LINE_BREAK_MINUTES,
  PNF_REVERSAL,
  REVERSAL_VALUE,
  TIMEFRAME_GROUPS,
  chartRule,
  labelOf,
  orderFlowWindow,
  set,
  valueText,
} from '../shared'
import { TIMEFRAME_IDS } from '../../kit/timeframe-presets'

// 周期面板的模型：一个周期是一根时间柱（M5）、或一种非时间柱加大小（Range 100、Reversal 7/4、P&F 1000/3）。
// 面板分节、每节的预设、收藏、自定义、哪一行是当前，都是这里的纯函数；界面（TimeframePanel）和数字键、工具条共用。
//
// 行为出处（只参考行为，不抄代码）：
// - TradingView 的周期下拉（2026-10-10 在 tradingview.com 读 DOM 与截图，记在 #221 的补记评论里）：一列分节面板，节头可折叠，
//   每行一颗星，收藏的按周期从小到大排在工具条上，「Add custom interval…」弹小对话框，加进来的周期出现在对应的节里；
//   节与预设：TICKS 1 / 10 / 100 / 1000、RANGES 1 / 10 / 100 / 1000。
// - TradingView 的 Add custom interval（2026-10-10 在 tradingview.com 读 DOM 与截图，#221 补记；2026-10-15 读帮助页 br.tradingview.com/support/solutions/43000747934，
//   官方例子 205 分钟、82 天、37 周）：单位加数字，加进对应的节。单位的数值上限、等价写法是用户 2026-10-15 在 #225 里定的（见 frames.ts），TradingView 的实际上限待核对。
// - ATAS X 的周期网格（2026-10-10 在 ATAS X 里逐项记下，#221 正文）：Volume 100 / 300 / 500 / 1000、Delta 500 / 1000 / 1500、
//   Renko 2 / 4 / 6、ReversalX 7/4 / 10/5；底下的 Set dates › Days count 就是「加载天数」。
// - Line break、Kagi、P&F（#212）：TradingView 里是图表类型、跟着图上的时间周期走，这里按用户 2026-10-15 的决定放进非时间柱，
//   跟 Renko 一样在周期面板里选；大小的含义见 BAR_SIZES，P&F 像 Reversal 一样带第二个数（反转格数）。

export type PlainKind = 'tick' | 'volume' | 'delta' | 'range' | 'renko' | 'kagi'
/** 带第二个数的三种：Reversal 的回撤、P&F 的反转格数、Line break 的时间柱分钟数。 */
export type PairKind = 'reversal' | 'pnf' | 'linebreak'
export type BarKind = PlainKind | PairKind
export type Interval =
  | { kind: 'time'; id: string }
  | { kind: PlainKind; size: number }
  /** Reversal 的大小是 Probe（走出多少个最小价位），value 是回撤多少个最小价位收柱；P&F 的大小是格子（最小价位数），value 是反转格数；Line break 的大小是线数，value 是每根时间柱几分钟。 */
  | { kind: PairKind; size: number; value: number }

/** 面板里非时间柱的先后（节的顺序、收藏的顺序都按它）。 */
export const BAR_KINDS: readonly BarKind[] = [
  'tick',
  'volume',
  'delta',
  'range',
  'renko',
  'reversal',
  'linebreak',
  'kagi',
  'pnf',
]

export const isPair = (kind: BarKind): kind is PairKind => kind === 'reversal' || kind === 'pnf' || kind === 'linebreak'
/** 第二个数存在设置的哪个字段里。 */
export const VALUE_KEY: Record<PairKind, string> = {
  reversal: 'reversalValue',
  pnf: 'pnfReversal',
  linebreak: 'lineBreakMinutes',
}
/** 第二个数的默认值。 */
export const defaultValue = (kind: PairKind) =>
  kind === 'pnf' ? PNF_REVERSAL : kind === 'linebreak' ? LINE_BREAK_MINUTES : REVERSAL_VALUE
/** 第二个数的范围上限（Line break 的分钟数不超过一天）。 */
export const maxValue = (kind: PairKind) => (kind === 'linebreak' ? MAX_LINE_BREAK_MINUTES : MAX_SIZE)

/** 设置里「非时间柱大小」的范围（spec.tsx 的 barSize 字段）；自定义的大小也在这个范围里，不然设置会把它夹回去。 */
export const MIN_SIZE = 1
export const MAX_SIZE = 1_000_000

/** 周期的存法：时间柱写周期 id（任意合法的「单位 + 数字」，文法见 @katanaview/market 的 frames.ts），非时间柱写 `种类:大小`，Reversal 写 `reversal:Probe/Value`、P&F 写 `pnf:格子/反转格数`、Line break 写 `linebreak:线数/分钟`。favoriteTimeframes 和自定义列表都存它。 */
export const intervalKey = (interval: Interval): string =>
  interval.kind === 'time'
    ? interval.id
    : isPair(interval.kind)
      ? `${interval.kind}:${interval.size}/${(interval as { value: number }).value}`
      : `${interval.kind}:${(interval as { size: number }).size}`

/** 周期的存法的形状（favoriteTimeframes 字段据此在写入时挡掉不合法的）；时间柱的 id 是否合法由 validIntervalKey 判，非时间柱的大小是否在范围里由 parseInterval 再判。 */
export const INTERVAL_KEY_PATTERN = `^(?:(?:S|M|H|D|W|MN)\\d*|Y|(?:tick|volume|delta|range|renko|kagi):\\d+(?:\\.\\d+)?|(?:reversal|pnf|linebreak):\\d+/\\d+)$`

/** 周期的存法里的时间柱 id 必须是合法的周期 id（M0、M60 这类挡掉）；非时间柱的存法由 INTERVAL_KEY_PATTERN 管。 */
export const validIntervalKey = (key: string): boolean => !/^[A-Z]/.test(key) || parseFrame(key) !== null

/** Volume、Delta 的大小是成交量，可以有小数；别的是笔数或最小价位数，只能是整数。 */
const wholeOnly = (kind: BarKind) => kind !== 'volume' && kind !== 'delta'
const sizeOk = (kind: BarKind, size: number) =>
  Number.isFinite(size) && size >= MIN_SIZE && size <= MAX_SIZE && (!wholeOnly(kind) || Number.isInteger(size))

/** 造一个非时间柱周期；大小不在范围里、Reversal / P&F 没给第二个数时是 null。 */
export function barInterval(kind: BarKind, size: number, value?: number): Interval | null {
  if (!sizeOk(kind, size)) return null
  if (!isPair(kind)) return { kind, size }
  return value !== undefined && sizeOk(kind, value) && value <= maxValue(kind) ? { kind, size, value } : null
}

export function parseInterval(key: string): Interval | null {
  if (parseFrame(key)) return { kind: 'time', id: key }
  const plain = /^(tick|volume|delta|range|renko|kagi):(\d+(?:\.\d+)?)$/.exec(key)
  if (plain) return barInterval(plain[1] as PlainKind, Number(plain[2]))
  const pair = /^(reversal|pnf|linebreak):(\d+)\/(\d+)$/.exec(key)
  return pair ? barInterval(pair[1] as PairKind, Number(pair[2]), Number(pair[3])) : null
}

/** 行上写全称（「5 分钟」「Range 100」），工具条和周期按钮上写简称（时间柱 `M5`，非时间柱跟全称一样）。 */
export const intervalLabel = (interval: Interval): string =>
  interval.kind === 'time'
    ? translateText(frameLabel(interval.id))
    : `${labelOf(BAR_TYPES, interval.kind)} ${interval.size}${isPair(interval.kind) ? valueText(interval.kind, (interval as { value: number }).value) : ''}`
export const shortLabel = (interval: Interval): string =>
  interval.kind === 'time' ? frameTag(interval.id) : intervalLabel(interval)

/** 设置里现在的周期。 */
export function currentInterval(settings: Settings): Interval {
  const kind = BAR_KINDS.find((item) => item === settings.barType)
  if (!kind) return { kind: 'time', id: String(settings.timeframe) }
  const size = Number(settings.barSize)
  return isPair(kind) ? { kind, size, value: Number(settings[VALUE_KEY[kind]]) } : { kind, size }
}

/** 先时间柱（从短到长），再各种非时间柱（BAR_KINDS 的先后），同一种按大小从小到大。 */
export function compareIntervals(a: Interval, b: Interval): number {
  if (a.kind === 'time' || b.kind === 'time') {
    if (a.kind !== b.kind) return a.kind === 'time' ? -1 : 1
    const [first, second] = [parseFrame((a as { id: string }).id), parseFrame((b as { id: string }).id)]
    return first && second ? compareFrames(first, second) : first ? -1 : second ? 1 : 0
  }
  if (a.kind !== b.kind) return BAR_KINDS.indexOf(a.kind) - BAR_KINDS.indexOf(b.kind)
  const value = (interval: Interval) => ('value' in interval ? interval.value : 0)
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
  // 价格型柱的预设 TradingView 的页面没列，Claude 定：Kagi 的反转量跟 Renko 的砖高同一量级。
  kagi: [100, 500, 1000, 5000],
}
const PAIR_PRESETS: Record<PairKind, readonly (readonly [number, number])[]> = {
  reversal: [
    [7, 4],
    [10, 5],
    [1000, 500],
  ],
  // Line break：常用的 3 线，配 1 / 5 / 15 / 60 分钟的收盘价（第二个数是分钟）。
  linebreak: [
    [3, 1],
    [3, 5],
    [3, 15],
    [3, 60],
  ],
  // P&F：格子加反转格数，经典的 3 格反转为主，再给一个 1 格反转。
  pnf: [
    [100, 3],
    [500, 3],
    [1000, 1],
    [1000, 3],
  ],
}

/** 一种非时间柱的预设，从小到大；默认大小一定在里面。 */
export function presetsOf(kind: BarKind): Interval[] {
  const defaults = isPair(kind)
    ? [barInterval(kind, BAR_SIZES[kind], defaultValue(kind))]
    : [barInterval(kind, BAR_SIZES[kind])]
  const listed = isPair(kind)
    ? PAIR_PRESETS[kind].map(([size, value]) => barInterval(kind, size, value))
    : PLAIN_PRESETS[kind].map((size) => barInterval(kind, size))
  return uniqueSorted([...listed, ...defaults].filter((item): item is Interval => item !== null))
}

export type Section =
  | { id: string; name: string; kind: 'time'; has: (timeId: string) => boolean }
  | { id: string; name: string; kind: BarKind }
export const SECTIONS: readonly Section[] = [
  // 名字现读（切语言跟着变），不要展开复制这些对象。
  ...TIMEFRAME_GROUPS.map(([id, name, has]): Section => ({
    id,
    get name() {
      return textOf(name)
    },
    kind: 'time',
    has,
  })),
  ...BAR_KINDS.map((kind): Section => ({
    id: kind,
    get name() {
      return labelOf(BAR_TYPES, kind)
    },
    kind,
  })),
]

// ── 自定义的时间柱 ──────────────────────────────────────────

/** 「添加自定义…」里时间柱的单位，从小到大。日、周、月都进「日以上」一节（TradingView 的 DAYS 一节）。 */
export const customUnits = (): readonly (readonly [FrameUnit, string])[] =>
  FRAME_UNITS.map((unit) => [unit, translateText(FRAME_UNIT_NAMES[unit])] as const)

/** 这个周期 id 归面板里的哪一节（时间柱）。 */
export const timeSectionOf = (id: string): Section | undefined =>
  SECTIONS.find((section): section is Extract<Section, { kind: 'time' }> => section.kind === 'time' && section.has(id))

export type FrameDraft =
  | { ok: true; id: string; label: string; section: string; folded: boolean }
  | { ok: false; problem: string }

/**
 * 单位加数字能不能加成一个自定义周期：先规范化（60 分钟 → 1 小时、24 小时 → 1 日、7 日 → 1 周、12 月 → 1 年，
 * 整倍数也并上去），再查上限（秒 1–299、分 1–1439、时 1–23、日 1–365、周 1–52、月 1–120，用户 2026-10-15 在 #225 里定的，秒 2026-11-25 在 #2307 从 59 放到 299）。
 * 已经在预设或自定义里的 not ok，写明「已经有」，不重复加。folded 是规范化之后换了单位（「60 分钟」加的是「1 小时」）。
 */
export function draftFrame(unit: FrameUnit, n: number, customs: readonly string[]): FrameDraft {
  const name = translateText(FRAME_UNIT_NAMES[unit])
  if (!Number.isSafeInteger(n) || n < 1) return { ok: false, problem: t`${name}要填正整数` }
  const frame = canonicalFrame(unit, n)
  if (!frame) return { ok: false, problem: t`${name}最多 ${FRAME_LIMITS[unit]}，更长的换大一点的单位` }
  const id = frameId(frame)
  const label = translateText(frameLabel(id))
  if (TIMEFRAME_IDS.includes(id) || customs.includes(id)) return { ok: false, problem: t`列表里已经有 ${label}` }
  return { ok: true, id, label, section: timeSectionOf(id)?.name ?? '', folded: frame.unit !== unit }
}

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
      ? TIMEFRAME_IDS.filter((id) => section.has(id)).map((id): Interval => ({ kind: 'time', id }))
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
  // 当前的周期、收藏里的周期不在预设与自定义里时（设置里手改的大小或 M7、删掉了自定义的当前周期）也列在这一节里，才看得见、点得掉星。
  const extra = [current, ...favoriteIntervals(state.settings.favoriteTimeframes)].filter(
    (interval) =>
      interval.kind === section.kind && (section.kind !== 'time' || section.has((interval as { id: string }).id)),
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
  if (isPair(interval.kind)) out.push([VALUE_KEY[interval.kind], (interval as { value: number }).value])
  out.push(['barType', interval.kind])
  return out
}

/**
 * 周期面板底下的「加载天数」要不要出：只在图从逐笔建柱、又按天数加载时（chartRule 不是 null，且不是 Order Flow——它只加载最近几分钟）。
 * 核实过（ChartBody 的 useChartConnect）：非时间柱，以及足迹、集群统计让时间柱也从逐笔建时，加载天数都生效。
 */
export const showsLoadDays = (settings: Settings, layers: readonly Layer[]): boolean =>
  chartRule(settings, layers) !== null && orderFlowWindow(settings) === null
