// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { ChartApi } from '@katanaview/chart'
import { rulesFor } from '@katanaview/market/rules'
import { useEffect, useEffectEvent, useRef, useSyncExternalStore } from 'react'
import { intlLocale } from '../../i18n/intl-locale'
import type { Settings } from '../kit/types'
import { useResolvedSymbol } from '../kit/resolve-symbol'
import type { ChartFeatureEnv } from './feature-env'
import { loadChartHistory } from './go-to'
import { setLegendRest } from './legend-rest'
import {
  auctionSpans,
  breakIndices,
  dayMinutes,
  daySummaries,
  intradayDaysOf,
  loadStart,
  pickDays,
  shortDay,
  stepDate,
  weekdayNames,
  tradeDateOf,
  tradingDays,
  windowRange,
  type DaySummary,
  type IntradayDays,
} from './intraday-days'
import { intradayDaysLayer } from './intraday-days-layer'

// 分时的多日拼接与「看哪一天」（K16，#2671）用到图上：分时模式下（基线图 + 昨收为基准，intraday-preset.ts），
// 按设置里的天数（intradayDays）与交易日（tradeDate，联动组里日线图点一根 K 线写它）挑出要看的那几天，往前补历史、
// 把可见范围摆成那几天（当天没走完时横轴照整天留空）、在图上画日分隔与日标签；看不全、取不到时把原因交给底栏与图头（useIntradayView）。
// 纯逻辑在 intraday-days.ts。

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
  /** 首日昨收按 K 线推的值（首日前一个交易日最后一根的收盘）；图上没有更早的柱是 null。 */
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

function publish(id: string, view: IntradayView | null) {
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

export const useIntradayView = (id: string): IntradayView | null =>
  useSyncExternalStore(subscribe, () => views.get(id) ?? null)

/**
 * 多日时柱距的下限（CSS 像素）：要看的根数（天数 × 每天根数）正好放进绘图区，再留 5% 的余量（依据：推导，绘图区宽 ÷ 根数）。
 * 引擎默认的下限 0.5 要 600 像素才放得下 5 日（1200 根），窄格（820×640 视口里两格并排，绘图区约 300 像素，2026-12-05 在本机 Chromium 里量）放不下，
 * 会只显示最近的一段。线类图的点挤在一个像素里照样画得出走势（TSP、富途的五日分时也是这样画的）。
 */
function fitSpacing(chart: ChartApi, bars: number): number {
  const main = chart.panes()[0]
  const width = chart.element.clientWidth - (main ? main.left + main.right : 0)
  if (!(width > 0) || bars <= 0) return DEFAULT_MIN_SPACING
  return Math.min(DEFAULT_MIN_SPACING, (width / bars) * 0.95)
}
/** 引擎默认的柱距下限，单日或退出分时时换回去（同 @katanaview/chart 的 DEFAULT_OPTIONS.timeScale.minBarSpacing）。 */
const DEFAULT_MIN_SPACING = 0.5
const GONE = 'gone'

/** 挑一次日子；补历史时连接被换掉（GONE）就再挑，最多 MAX_RETRIES 次。 */
async function retrying(step: () => Promise<unknown>) {
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) if ((await step()) !== GONE) return
}
/** 补历史时连接被换掉后自己重挑的次数上限：连接一般只换一次（品种目录到了），3 次留余量，防止一直换时无休止地重挑（依据：推导）。 */
const MAX_RETRIES = 3

/** 最小价位的小数位（0.01 → 2）。 */
const decimalsOf = (tick: number) => {
  const text = String(tick)
  return text.includes('e-') ? Number(text.split('e-')[1]) : (text.split('.')[1]?.length ?? 0)
}
const percent = (value: number) => `${value > 0 ? '+' : ''}${(value * 100).toFixed(2)}%`

function viewKey(chart: ChartApi): string {
  const range = chart.visibleLogicalRange()
  return range ? `${range.from.toFixed(3)}:${range.to.toFixed(3)}` : ''
}

export function useIntradayWindow({ api, ctx, symbol, replay }: ChartFeatureEnv) {
  const id = ctx.instance.id
  const on = isIntradayMode(ctx.settings) && !replay
  const wanted = intradayDaysOf(ctx.settings.intradayDays)
  const target = tradeDateOf(ctx.settings.tradeDate)
  const resolved = useResolvedSymbol(symbol, id)
  const instrument = resolved.state === 'ready' ? resolved.instrument : null
  const layer = useRef<ReturnType<typeof intradayDaysLayer> | null>(null)
  /** 每次要补历史的挑日子算一代：补历史回来时已经不是最新的一次就不动图。 */
  const epoch = useRef(0)
  /** 上一次补历史没补够的原因（按要看的那一段记），来新柱重摆时照用。 */
  const reasonFor = useRef<{ key: string; reason: string | null }>({ key: '', reason: null })
  /** 可见范围是不是还摆在挑好的那几天上（用户拖过、缩放过就不是了，来新柱时不再拨回去）。 */
  const pinned = useRef(false)
  const applied = useRef('')
  /** 这一次挑日子做完了没有（没做完时来了柱就再挑，带补历史）。 */
  const settled = useRef(false)

  const apply = useEffectEvent(async (chart: ChartApi, load: boolean) => {
    const run = load ? ++epoch.current : epoch.current
    const bars = chart.mainSeries().bars()
    if (bars.length === 0) return
    const rules = instrument ? rulesFor(instrument, bars[bars.length - 1].time) : null
    const zone = rules?.timeZone ?? null
    let days = tradingDays(bars, zone)
    const goal = target === null || target > days[days.length - 1].date ? days[days.length - 1].date : target
    const extra = loadStart(goal, wanted, rules?.calendar, rules !== null)
    const key = `${goal}:${wanted}`
    let reason = reasonFor.current.key === key ? reasonFor.current.reason : null
    if (days[0].date > extra && load) {
      publish(id, { ...(views.get(id) ?? emptyView(wanted, target)), target, loading: true, limit: null })
      const loaded = await loadChartHistory(id, Date.parse(`${extra}T00:00:00Z`))
      if (run !== epoch.current) return
      // 补的时候数据连接换掉了（品种目录到了、重连）：新连接的柱可能已经到了、不会再来「柱数变了」，交给调用方重挑（retrying）。
      if (loaded.gone) return GONE
      days = tradingDays(chart.mainSeries().bars(), zone)
      if (loaded.error !== null) reason = t`补历史没成（${loaded.error}）`
      else if (loaded.reach === 'capped') reason = t`补到十万根的上限就停了`
      else if (!loaded.history) reason = t`这张图的柱是逐笔建的，补不了更早的`
      else reason = null
      reasonFor.current = { key, reason }
    }
    const all = chart.mainSeries().bars()
    const weekdays = weekdayNames(intlLocale())
    const year = days[days.length - 1].date.slice(0, 4)
    const earliest = shortDay(days[0].date, weekdays, year)
    const why = reason ?? t`数据源最早只到 ${earliest}`
    const pick = pickDays(days, wanted, target)
    const dates = days.map((day) => day.date)
    const newest = dates[dates.length - 1]
    const steps = (date: string) => ({
      prev: stepDate(date, -1, newest, rules?.calendar, rules !== null) ?? undefined,
      next: date >= newest ? undefined : stepDate(date, 1, newest, rules?.calendar, rules !== null),
    })
    settled.current = true
    if (pick.kind !== 'ok') {
      layer.current?.set(null)
      setLegendRest(chart, null)
      const goalText = pick.kind === 'empty' ? '' : shortDay(pick.target, weekdays, year)
      publish(id, {
        ...emptyView(wanted, target),
        ...(pick.kind === 'empty' ? {} : steps(pick.target)),
        dates,
        earliest: days[0].date,
        limit:
          pick.kind === 'before'
            ? { title: t`${goalText} 的分钟线取不到`, detail: why }
            : pick.kind === 'missing'
              ? { title: t`${goalText} 没有分钟线`, detail: t`停牌，或数据源缺这一天` }
              : null,
      })
      return
    }
    const summaries = daySummaries(all, pick.days)
    const last = pick.days[pick.days.length - 1]
    const perDay = Math.max(1, Math.round(dayMinutes(rules) / ((chart.options().intervalMs ?? 60_000) / 60_000)))
    chart.applyOptions({ timeScale: { minBarSpacing: fitSpacing(chart, wanted * perDay) } })
    const range = windowRange(pick.days, all.length, perDay)
    chart.setVisibleLogicalRange(range)
    pinned.current = true
    applied.current = viewKey(chart)
    // 第一批柱一到就摆时图可能还没量好宽度，引擎随后按默认柱距把范围改掉（1 日、不用补历史时稳定复现）：
    // 两帧之后不是摆的样子就再摆一次（一帧之内用户来不及拖）。
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const now = chart.visibleLogicalRange()
        if (!now || (Math.abs(now.from - range.from) < 0.5 && Math.abs(now.to - range.to) < 0.5)) return
        chart.setVisibleLogicalRange(range)
        pinned.current = true
        applied.current = viewKey(chart)
      }),
    )
    // 看的不是最新的一天：图例不悬停时读这几天的最后一根。
    const newestDay = days[days.length - 1]
    setLegendRest(chart, last.date === newestDay.date ? null : last.last)
    layer.current?.set({
      days: summaries,
      breaks: breakIndices(all, pick.days),
      auctions: auctionSpans(all, pick.days, instrument),
      weekdays,
      percent,
    })
    const shown = pick.days.length
    publish(id, {
      wanted,
      target,
      days: summaries,
      dates,
      latest: last.date === days[days.length - 1].date,
      barsBase: summaries[0].prevClose,
      precision: instrument ? decimalsOf(instrument.tickSize) : null,
      base: null,
      short: shown < wanted ? t`只取到 ${shown} 日：${why}` : null,
      limit: null,
      loading: false,
      earliest: days[0].date,
      ...steps(last.date),
    })
  })

  // 可画层跟着图走：换了图（引擎重建）重新挂。
  useEffect(() => {
    if (!api || !on) return
    const created = intradayDaysLayer()
    layer.current = created
    const detachGrid = api.attachPrimitive(created.grid)
    const detachLabels = api.attachPrimitive(created.labels)
    return () => {
      detachGrid()
      detachLabels()
      layer.current = null
    }
  }, [api, on])

  // 进分时、换天数、换交易日、换品种：重新挑日子（要的话往前补历史）。数据还没到时等第一批柱（下面那个 effect）。
  useEffect(() => {
    if (!api || !on) return
    settled.current = false
    void retrying(() => apply(api, true))
  }, [api, on, wanted, target, symbol, instrument])

  useEffect(() => {
    if (!api || !on) return
    let count = api.mainSeries().bars().length
    let firstTime = api.mainSeries().bars()[0]?.time ?? null
    return api.subscribeVisibleRange((event) => {
      const first = api.mainSeries().bars()[0]?.time ?? null
      // 最早一根往后挪了：数据整个换过（重连、品种目录到了以后换连接），视图也被引擎复位了，补过的历史没了：从头挑，不管柱数变没变。
      const reset = first !== null && firstTime !== null && first > firstTime
      firstTime = first
      if (reset) {
        count = event.count
        settled.current = false
        void retrying(() => apply(api, true))
        return
      }
      if (event.count !== count) {
        count = event.count
        // 还没挑好（第一批柱到了、换了连接）：挑日子，要的话补历史。来了新柱（盘中每分钟一根）：还摆在挑好的那几天上就重摆一次，
        // 横轴不跟着新柱往左滑。
        if (!settled.current) void retrying(() => apply(api, true))
        else if (pinned.current) void apply(api, false)
        return
      }
      // 柱数没变、范围变了：是用户拖动或缩放，之后来新柱不再拨回去。
      if (viewKey(api) !== applied.current) pinned.current = false
    })
  }, [api, on])

  // 退出分时：收起图头的读数、柱距下限换回默认。
  useEffect(() => {
    if (on) return
    publish(id, null)
    if (!api) return
    api.applyOptions({ timeScale: { minBarSpacing: DEFAULT_MIN_SPACING } })
    setLegendRest(api, null)
  }, [api, id, on])
  useEffect(() => () => publish(id, null), [id])
}

const emptyView = (wanted: IntradayDays, target: string | null): IntradayView => ({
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
  if (view.loading && view.target) out.push(t`正在补 ${view.target} 前后的分钟线…`)
  else if (view.loading) out.push(t`正在补前几日的分钟线…`)
  const first = view.days[0]
  if (first && view.base) {
    const price = view.precision === null ? String(view.base.price) : view.base.price.toFixed(view.precision)
    const before = view.dates[view.dates.indexOf(first.date) - 1]
    const from = before ? before.slice(5) : null
    if (view.days.length > 1) out.push(from ? t`基准：首日昨收 ${price}（${from} 收盘）` : t`基准：首日昨收 ${price}`)
    else if (view.base.official) out.push(t`基准：昨收 ${price}`)
    else out.push(from ? t`基准：昨收 ${price}（${from} 收盘）` : t`基准：昨收 ${price}`)
  } else if (first) out.push(t`首日之前没有柱，没有昨收：纵轴按可见范围`)
  if (view.short) out.push(view.short)
  return out
}
