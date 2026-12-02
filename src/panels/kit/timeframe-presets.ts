// SPDX-License-Identifier: AGPL-3.0-only
import { frameLabel } from '@katanaview/market/frames'
import { translateText } from '../../i18n/translate-message'

/**
 * 周期面板里时间柱的预设（周期 id 的文法见 @katanaview/market 的 frames.ts，任意合法的「单位 + 数字」都是周期，不限于这些）。
 * 出处：TradingView 周期下拉的默认列表（2026-10-15 读自 br.tradingview.com/support/solutions/43000747934，#225 方案）——
 * 秒 1 / 5 / 10 / 15 / 30 / 45，分钟 1 / 2 / 3 / 5 / 10 / 15 / 30 / 45，小时 1 / 2 / 3 / 4，日 1 日、1 周、1 / 3 / 6 / 12 月；
 * 都直接列在面板里，不另藏一个「更多」。另外保留我们原有的 6 / 8 / 12 小时与 3 日（ATAS 与币安常用，不删）。
 */
export const TIMEFRAME_IDS: readonly string[] = [
  'S1',
  'S5',
  'S10',
  'S15',
  'S30',
  'S45',
  'M1',
  'M2',
  'M3',
  'M5',
  'M10',
  'M15',
  'M30',
  'M45',
  'H1',
  'H2',
  'H3',
  'H4',
  'H6',
  'H8',
  'H12',
  'D',
  'D3',
  'W',
  'MN',
  'MN3',
  'MN6',
  'Y',
]

/** 预设连同当下语言的名字；每次用的时候现算（不在模块顶层翻译，换语言才跟得上）。 */
export const timeframes = (): (readonly [string, string])[] =>
  TIMEFRAME_IDS.map((id) => [id, translateText(frameLabel(id))] as const)
