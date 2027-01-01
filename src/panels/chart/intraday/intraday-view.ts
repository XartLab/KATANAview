// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { useSyncExternalStore } from 'react'
import type { Settings } from '../../kit/types'
import type { DaySummary, IntradayDays } from './intraday-days'

// 分时（K16，#2671）每张图的读数：看了哪几天、基准、看不全或取不到的原因。挑日子的一方（intraday-runner.ts）写，
// 底栏、图头、限制态、昨收基准读（useIntradayView）。不进存档，是视图状态。

/** 分时模式：基线图勾了「昨收为基准」（分时预设设的就是这两项）。 */
export const isIntradayMode = (settings: Settings): boolean =>
  settings.chartType === 'baseline' && settings.baselineAtPrevClose === true

/** 图头与底栏要读的：看了哪几天、基准、看不全或取不到的原因。 */
export type IntradayView = {
  wanted: IntradayDays
  /** 设置里的交易日；null 是最近一个交易日。 */
  target: string | null
  /** 图上实际画的那几天（从早到晚）。 */
  days: readonly DaySummary[]
  /** 图上已有的全部交易日（往前一天 / 往后一天在这里面挪）。 */
  dates: readonly string[]
  /** 画的那几天里最后一天是不是图上最新的一天（今天或最近一个交易日）。 */
  latest: boolean
  /** 首日优先取对应交易日的官方昨收。 */
  barsBase: number | null
  /** 价格的小数位（品种的最小价位），图头写基准用。 */
  precision: number | null
  /** 实际用的基准（use-prev-close-base.ts 填）：price 与它是哪来的；没有基准是 null。 */
  base: { price: number; official: boolean } | null
  /** 只取到几日时的说明。 */
  short: string | null
  /** 要看的那天取不到（比数据源最早的还早、那天没有柱）：中性的限制态。 */
  limit: { title: string; detail: string | null } | null
  /** 图上最早能取到的那天（限制态给「看最早的那天」用）。 */
  earliest: string | null
  /** 往前一个交易日、往后一个交易日（null 是回到最近一个交易日，undefined 是挪不动）。 */
  prev: string | undefined
  next: string | null | undefined
  loading: boolean
}

const views = new Map<string, IntradayView>()
const listeners = new Set<() => void>()
const emit = () => {
  for (const listener of listeners) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 写一张图的分时读数（null 收起）。基准保留 use-prev-close-base.ts 写回来的那份。 */
export function publishIntradayView(id: string, view: IntradayView | null) {
  if (view === null) views.delete(id)
  else views.set(id, { ...view, base: views.get(id)?.base ?? view.base })
  emit()
}

/** 基准由 use-prev-close-base.ts 定（单日看今天时用行情里交易所给的昨收），定了写回来给图头读。 */
export function publishIntradayBase(id: string, base: IntradayView['base']) {
  const view = views.get(id)
  if (!view || (view.base?.price === base?.price && view.base?.official === base?.official)) return
  views.set(id, { ...view, base })
  emit()
}

export const intradayViewOf = (id: string): IntradayView | null => views.get(id) ?? null

export const useIntradayView = (id: string): IntradayView | null =>
  useSyncExternalStore(subscribe, () => views.get(id) ?? null)

export const emptyIntradayView = (wanted: IntradayDays, target: string | null): IntradayView => ({
  wanted,
  target,
  days: [],
  dates: [],
  latest: true,
  barsBase: null,
  precision: null,
  base: null,
  short: null,
  limit: null,
  loading: false,
  earliest: null,
  prev: undefined,
  next: undefined,
})

/**
 * 图头的读数：纵轴基准的口径，只取到几日的说明。单日看今天写「昨收 10.23」（行情里交易所给的）；
 * 多日写「首日昨收」并注明是哪天的收盘（K 线推的：前一交易日最后一根），一眼看得出颜色在跟谁比。
 */
export function intradayCaption(view: IntradayView): string[] {
  const out: string[] = []
  // 带着限制提示的加载是在查停牌还是缺数（取日线），不说成在补分钟线。
  if (view.loading && !view.limit)
    out.push(view.target ? t`正在补 ${view.target} 前后的分钟线…` : t`正在补前几日的分钟线…`)
  const first = view.days[0]
  if (first && view.base) {
    const price = view.precision === null ? String(view.base.price) : view.base.price.toFixed(view.precision)
    const before = view.dates[view.dates.indexOf(first.date) - 1]
    const from = before ? before.slice(5) : null
    if (view.days.length > 1)
      out.push(from && !view.base.official ? t`基准：首日昨收 ${price}（${from} 收盘）` : t`基准：首日昨收 ${price}`)
    else if (view.base.official) out.push(t`基准：昨收 ${price}`)
    else out.push(from ? t`基准：昨收 ${price}（${from} 收盘）` : t`基准：昨收 ${price}`)
  } else if (first) out.push(t`首日之前没有柱，没有昨收：纵轴按可见范围`)
  if (view.short) out.push(view.short)
  return out
}
