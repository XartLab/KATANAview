// SPDX-License-Identifier: AGPL-3.0-only
import type { Settings } from './types'

// 图表现在是什么周期。图表自己和别的面板都从这里读：存着的设置里省掉了跟默认一样的项（config.ts 的 compactSettings），
// 直接读 settings.timeframe 会读到 undefined。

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
/** 图表设置里管周期的几项的默认值（chart/spec.tsx 的字段也用它）。 */
export const INTERVAL_DEFAULTS = {
  barType: 'time',
  timeframe: 'M5',
  barSize: 500,
  reversalValue: 500,
  lineBreakMinutes: 5,
  pnfReversal: 3,
} as const

/** 周期的存法：时间柱写周期 id（任意合法的「单位 + 数字」，文法见 @katanaview/market 的 frames.ts），非时间柱写 `种类:大小`，Reversal 写 `reversal:Probe/Value`、P&F 写 `pnf:格子/反转格数`、Line break 写 `linebreak:线数/分钟`。favoriteTimeframes 和自定义列表都存它。 */
export const intervalKey = (interval: Interval): string =>
  interval.kind === 'time'
    ? interval.id
    : isPair(interval.kind)
      ? `${interval.kind}:${interval.size}/${(interval as { value: number }).value}`
      : `${interval.kind}:${(interval as { size: number }).size}`

/** 设置里现在的周期；省掉的项按默认值。 */
export function currentInterval(saved: Settings): Interval {
  const settings: Settings = { ...INTERVAL_DEFAULTS, ...saved }
  const kind = BAR_KINDS.find((item) => item === settings.barType)
  if (!kind) return { kind: 'time', id: String(settings.timeframe) }
  const size = Number(settings.barSize)
  return isPair(kind) ? { kind, size, value: Number(settings[VALUE_KEY[kind]]) } : { kind, size }
}

/** 时间柱的周期 id；非时间柱是 null。 */
export function chartFrame(settings: Settings): string | null {
  const interval = currentInterval(settings)
  return interval.kind === 'time' ? interval.id : null
}
