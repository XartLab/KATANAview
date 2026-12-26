// SPDX-License-Identifier: AGPL-3.0-only
import type { AlertLine, AlertSeries, AlertWatchDraft } from '@katanaview/alerts'

/** 建提醒窗里能选的一条线：last 是图上最新一根的值（没有是 null），填默认数、写「现在 63.2」用；mark 是只在有的那几根才出现的（策略信号、箭头），条件只有「出现」。 */
export type WatchLine = { series: AlertSeries; label: string; mark: boolean; last: number | null }

/**
 * 从图上右键指标、画线、策略信号打开建提醒窗时带的东西：能看的几条线、先选哪条、跟谁比。
 * lines 里「出现」类的（策略信号、指标标记）没有右边；right 是 lines 的下标，或 'value'（跟一个数比，先填 value）；line 是跟画线比。
 */
export type WatchOffer = Pick<AlertWatchDraft, 'interval' | 'adjust' | 'panel'> & {
  lines: WatchLine[]
  left: number
  right: number | 'value'
  value: number | null
  line?: { line: AlertLine; label: string }
}
