// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { Bar, ChartApi } from '@katanaview/chart'
import type { Instrument } from '@katanaview/market/instruments'
import { rulesFor } from '@katanaview/market/rules'
import {
  auctionSpans,
  breakIndices,
  dayKey,
  dayMinutes,
  daySummaries,
  loadStart,
  missingDayReason,
  pickDays,
  shortDay,
  stepDate,
  tradingDays,
  windowRange,
  type DaySummary,
  type IntradayDays,
  type TradingDay,
} from './intraday-days'
import type { IntradayDaysState } from './intraday-days-layer'
import { emptyIntradayView, type IntradayView } from './intraday-view'

// 分时的多日拼接与「看哪一天」（K16，#2671）在一张图上怎么跑：挑出要看的那几天、往前补历史、摆可见范围、交可画层与图头的读数。
// 从 React 钩子里拿出来（use-intraday-window.ts 只管挂上、换参数、收掉），好在单测里用假图把生命周期走一遍：
// - 每次要补历史算一代（epoch）；退出分时、换参数、拆掉时 stop / configure 让还在补的那一代作废，回来以后不碰图；
// - 可见范围与日读数分开：数据更新（现价那一分钟在变）只重算日读数（refresh），不动可见范围；来了新柱且没被用户拖过才重摆。

/** 一张图上要用到的引擎能力（单测里给假的）。 */
export type RunnerChart = Pick<
  ChartApi,
  'mainSeries' | 'options' | 'applyOptions' | 'setVisibleLogicalRange' | 'visibleLogicalRange' | 'panes'
> & { element: { clientWidth: number } }

/** 补历史的结果（go-to.ts 的 loadChartHistory）。 */
export type HistoryResult = {
  reach: string | null
  error: string | null
  gone: boolean
  history: boolean
}

export type RunnerEnv = {
  /** 这只股票那天有没有成交（按日线）；查不到是 null。 */
  traded(date: string, timeZone: string): Promise<boolean | null>
  /** 补到最早一根不晚于 time。 */
  load(time: number): Promise<HistoryResult>
  /** 写读数（null 收起）；current 读回现在的。 */
  publish(view: IntradayView | null): void
  current(): IntradayView | null
  /** 图例不悬停时读哪一根（null 最新一根）。 */
  legendRest(index: number | null): void
  /** 可画层（日分隔、日标签）；没挂上时是 null。 */
  layer(): { set(state: IntradayDaysState | null): void } | null
  /** 下一帧（requestAnimationFrame）。 */
  frame(callback: () => void): void
  weekdays(): readonly string[]
}

export type RunnerConfig = {
  instrument: Instrument | null
  wanted: IntradayDays
  target: string | null
  /** 要的就是 target 那一天（多股对比成员），没有分钟线就写原因，不退到最近一天。 */
  exact?: boolean
}

/** 引擎默认的柱距下限，单日或退出分时时换回去（同 @katanaview/chart 的 DEFAULT_OPTIONS.timeScale.minBarSpacing）。 */
export const DEFAULT_MIN_SPACING = 0.5
/** 补历史时连接被换掉后自己重挑的次数上限：连接一般只换一次（品种目录到了），3 次留余量，防止一直换时无休止地重挑（依据：推导）。 */
const MAX_RETRIES = 3
const GONE = 'gone'

const percent = (value: number) => `${value > 0 ? '+' : ''}${(value * 100).toFixed(2)}%`

/** 最小价位的小数位（0.01 → 2）。 */
const decimalsOf = (tick: number) => {
  const text = String(tick)
  return text.includes('e-') ? Number(text.split('e-')[1]) : (text.split('.')[1]?.length ?? 0)
}

function viewKey(chart: RunnerChart): string {
  const range = chart.visibleLogicalRange()
  return range ? `${range.from.toFixed(3)}:${range.to.toFixed(3)}` : ''
}

/**
 * 多日时柱距的下限（CSS 像素）：要看的根数（天数 × 每天根数）正好放进绘图区，再留 5% 的余量（依据：推导，绘图区宽 ÷ 根数）。
 * 引擎默认的下限 0.5 要 600 像素才放得下 5 日（1200 根），窄格（820×640 视口里两格并排，绘图区约 300 像素，2026-12-05 在本机 Chromium 里量）放不下，
 * 会只显示最近的一段。线类图的点挤在一个像素里照样画得出走势（TSP、富途的五日分时也是这样画的）。
 */
function fitSpacing(chart: RunnerChart, bars: number): number {
  const main = chart.panes()[0]
  const width = chart.element.clientWidth - (main ? main.left + main.right : 0)
  if (!(width > 0) || bars <= 0) return DEFAULT_MIN_SPACING
  return Math.min(DEFAULT_MIN_SPACING, (width / bars) * 0.95)
}

/** 那天没有分钟线时限制态写什么：停牌写「停牌」（多股对比里一眼看出哪只停了，#3005），休市写休市，说不清的照原来写。 */
function missingLimit(day: string, reason: ReturnType<typeof missingDayReason>): { title: string; detail: string } {
  if (reason === 'suspended')
    return { title: t`${day} 停牌`, detail: t`交易所这天开市，这只的日线和分钟线都没有这一天` }
  if (reason === 'gap') return { title: t`${day} 缺分钟线`, detail: t`日线上这天有成交，数据源的分钟线缺这一天` }
  if (reason === 'closed') return { title: t`${day} 休市`, detail: t`交易所这天不开市` }
  return { title: t`${day} 没有分钟线`, detail: t`停牌，或数据源缺这一天` }
}

export class IntradayRunner {
  private config: RunnerConfig = { instrument: null, wanted: 1, target: null }
  /** 每次要补历史的挑日子算一代：补历史回来时已经不是最新的一代（换了参数、退出了分时）就不动图。 */
  private epoch = 0
  private stopped = false
  /** 这一次挑日子做完了没有（没做完时来了柱就再挑，带补历史）。 */
  private settled = false
  /** 可见范围是不是还摆在挑好的那几天上（用户拖过、缩放过就不是了，来新柱时不再拨回去）。 */
  private pinned = false
  private applied = ''
  /** 挑好的那几天（日读数随数据更新重算用）。 */
  private picked: TradingDay[] | null = null
  /** 上一次补历史没补够的原因（按要看的那一段记），来新柱重摆时照用。 */
  private reason: { key: string; reason: string | null } = { key: '', reason: null }
  private count: number
  /** 交易日按哪个时区切（挑日子时按品种的交易所规则定）。 */
  private zone: string | null = null
  private firstTime: number | null
  private quote?: { time: number; price: number }

  setQuote(time?: number, price?: number) {
    const before = this.quote
    this.quote = time !== undefined && price !== undefined && price > 0 ? { time, price } : undefined
    if (
      before &&
      this.quote &&
      before.price === price &&
      dayKey(before.time, this.zone) === dayKey(this.quote.time, this.zone)
    )
      return
    this.refresh()
  }

  private summaries(bars: readonly Bar[], days: TradingDay[]) {
    const quote = this.quote
    return daySummaries(bars, days, quote && { date: dayKey(quote.time, this.zone), price: quote.price })
  }

  private readonly chart: RunnerChart
  private readonly env: RunnerEnv
  constructor(chart: RunnerChart, env: RunnerEnv) {
    this.chart = chart
    this.env = env
    const bars = chart.mainSeries().bars()
    this.count = bars.length
    this.firstTime = bars[0]?.time ?? null
  }

  /** 进分时、换天数、换交易日、换品种：重新挑日子（要的话往前补历史）。还在补的上一代作废。 */
  configure(config: RunnerConfig) {
    this.config = config
    this.stopped = false
    this.settled = false
    this.epoch += 1
    void this.retrying()
  }

  /** 退出分时、拆掉：还在补的那一代作废，之后的范围、数据事件都不理。 */
  stop() {
    this.stopped = true
    this.epoch += 1
    this.picked = null
  }

  /** 引擎的可见范围事件（柱数变了、范围变了）。 */
  rangeChanged(count: number) {
    if (this.stopped) return
    const first = this.chart.mainSeries().bars()[0]?.time ?? null
    // 最早一根往后挪了：数据整个换过（重连、品种目录到了以后换连接），视图也被引擎复位了，补过的历史没了：从头挑，不管柱数变没变。
    const reset = first !== null && this.firstTime !== null && first > this.firstTime
    this.firstTime = first
    if (reset) {
      this.count = count
      this.settled = false
      void this.retrying()
      return
    }
    if (count !== this.count) {
      this.count = count
      // 还没挑好（第一批柱到了、换了连接）：挑日子，要的话补历史。来了新柱（盘中每分钟一根）：还摆在挑好的那几天上就重摆一次，
      // 横轴不跟着新柱往左滑；被拖过就只重算日读数。
      if (!this.settled) void this.retrying()
      else if (this.pinned) void this.apply(false)
      else this.refresh()
      return
    }
    // 柱数没变、范围变了：是用户拖动或缩放，之后来新柱不再拨回去。
    if (viewKey(this.chart) !== this.applied) this.pinned = false
  }

  /**
   * 数据更新了（现价那一分钟的收盘在变、柱数与可见范围都没变，引擎不发范围事件）：只重算挑好的那几天的日读数
   * （日标签的涨跌幅、图头），不动可见范围。
   */
  refresh() {
    if (this.stopped || !this.picked) return
    const bars = this.chart.mainSeries().bars()
    // 按日期重新切：来了新柱时最后一天的柱多了一根，序号要跟着变。
    const dates = new Set(this.picked.map((day) => day.date))
    this.picked = tradingDays(bars, this.zone).filter((day) => dates.has(day.date))
    if (this.picked.length === 0) return
    const summaries = this.summaries(bars, this.picked)
    const before = this.env.current()?.days
    const same =
      before?.length === summaries.length &&
      summaries.every(
        (day, index) =>
          day.official === before[index].official &&
          day.close === before[index].close &&
          day.prevClose === before[index].prevClose,
      )
    if (same) return
    this.env.layer()?.set(this.layerState(bars, summaries))
    const view = this.env.current()
    if (view) this.env.publish({ ...view, days: summaries, barsBase: summaries[0]?.prevClose ?? null })
  }

  private layerState(bars: readonly Bar[], days: DaySummary[]): IntradayDaysState {
    return {
      days,
      breaks: breakIndices(bars, days),
      auctions: auctionSpans(bars, days, this.config.instrument),
      weekdays: this.env.weekdays(),
      percent,
    }
  }

  /** 挑一次日子；补历史时连接被换掉（GONE）就再挑，最多 MAX_RETRIES 次。 */
  private async retrying() {
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) if ((await this.apply(true)) !== GONE) return
  }

  private async apply(load: boolean): Promise<typeof GONE | undefined> {
    if (this.stopped) return
    const { chart, env } = this
    const { instrument, wanted, target } = this.config
    const run = load ? ++this.epoch : this.epoch
    const bars = chart.mainSeries().bars()
    if (bars.length === 0) return
    const rules = instrument ? rulesFor(instrument, bars[bars.length - 1].time) : null
    const zone = rules?.timeZone ?? null
    this.zone = zone
    let days = tradingDays(bars, zone)
    const goal = target === null || target > days[days.length - 1].date ? days[days.length - 1].date : target
    const extra = loadStart(goal, wanted, rules?.calendar, rules !== null)
    const key = `${goal}:${wanted}`
    let reason = this.reason.key === key ? this.reason.reason : null
    if (days[0].date > extra && load) {
      env.publish({ ...(env.current() ?? emptyIntradayView(wanted, target)), target, loading: true, limit: null })
      const loaded = await env.load(Date.parse(`${extra}T00:00:00Z`))
      if (run !== this.epoch || this.stopped) return
      // 补的时候数据连接换掉了（品种目录到了、重连）：新连接的柱可能已经到了、不会再来「柱数变了」，交给 retrying 重挑。
      if (loaded.gone) return GONE
      days = tradingDays(chart.mainSeries().bars(), zone)
      if (loaded.error !== null) reason = t`补历史没成（${loaded.error}）`
      else if (loaded.reach === 'capped') reason = t`补到十万根的上限就停了`
      else if (!loaded.history) reason = t`这张图的柱是逐笔建的，补不了更早的`
      else reason = null
      this.reason = { key, reason }
    }
    const all = chart.mainSeries().bars()
    const weekdays = env.weekdays()
    const year = days[days.length - 1].date.slice(0, 4)
    const why = reason ?? t`数据源最早只到 ${shortDay(days[0].date, weekdays, year)}`
    const pick = pickDays(days, wanted, target, this.config.exact)
    const dates = days.map((day) => day.date)
    const newest = dates[dates.length - 1]
    const steps = (date: string) => ({
      prev: stepDate(date, -1, newest, rules?.calendar, rules !== null) ?? undefined,
      next: date >= newest ? undefined : stepDate(date, 1, newest, rules?.calendar, rules !== null),
    })
    // 要的那天比最后一根分钟线还晚：可能只是还没到，来新柱时再挑。
    this.settled = !(pick.kind === 'missing' && pick.target > newest)
    if (pick.kind !== 'ok') {
      let missing: ReturnType<typeof missingLimit> | null = null
      if (pick.kind === 'missing') {
        // 查原因要等日线：先把旧的那天撤下来盖住，不让它冒充要看的这天。
        this.picked = null
        env.layer()?.set(null)
        env.legendRest(null)
        const day = shortDay(pick.target, weekdays, year)
        env.publish({
          ...emptyIntradayView(wanted, target),
          loading: true,
          limit: { title: t`${day} 没有分钟线`, detail: t`正在查是停牌还是缺数` },
        })
        const traded = rules?.timeZone ? await env.traded(pick.target, rules.timeZone) : null
        if (run !== this.epoch || this.stopped) return
        missing = missingLimit(
          shortDay(pick.target, weekdays, year),
          missingDayReason(pick.target, rules?.calendar, rules !== null, traded),
        )
      }
      this.picked = null
      env.layer()?.set(null)
      env.legendRest(null)
      const goalText = pick.kind === 'empty' ? '' : shortDay(pick.target, weekdays, year)
      env.publish({
        ...emptyIntradayView(wanted, target),
        ...(pick.kind === 'empty' ? {} : steps(pick.target)),
        dates,
        earliest: days[0].date,
        limit: pick.kind === 'before' ? { title: t`${goalText} 的分钟线取不到`, detail: why } : missing,
      })
      return
    }
    this.picked = pick.days
    const summaries = this.summaries(all, pick.days)
    const last = pick.days[pick.days.length - 1]
    const perDay = Math.max(1, Math.round(dayMinutes(rules) / ((chart.options().intervalMs ?? 60_000) / 60_000)))
    chart.applyOptions({ timeScale: { minBarSpacing: fitSpacing(chart, wanted * perDay) } })
    const range = windowRange(pick.days, all.length, perDay)
    chart.setVisibleLogicalRange(range)
    this.pinned = true
    this.applied = viewKey(chart)
    // 第一批柱一到就摆时图可能还没量好宽度，引擎随后按默认柱距把范围改掉（1 日、不用补历史时稳定复现）：
    // 两帧之后不是摆的样子就再摆一次（一帧之内用户来不及拖）；这期间作废了（退出分时、换了参数）不摆。
    const epoch = this.epoch
    env.frame(() =>
      env.frame(() => {
        if (this.stopped || epoch !== this.epoch) return
        const now = chart.visibleLogicalRange()
        if (!now || (Math.abs(now.from - range.from) < 0.5 && Math.abs(now.to - range.to) < 0.5)) return
        chart.setVisibleLogicalRange(range)
        this.pinned = true
        this.applied = viewKey(chart)
      }),
    )
    // 看的不是最新的一天：图例不悬停时读这几天的最后一根。
    env.legendRest(last.date === newest ? null : last.last)
    env.layer()?.set(this.layerState(all, summaries))
    const shown = pick.days.length
    env.publish({
      wanted,
      target,
      days: summaries,
      dates,
      latest: last.date === newest,
      barsBase: summaries[0].prevClose,
      precision: instrument ? decimalsOf(instrument.tickSize) : null,
      base: null,
      short: shown < wanted ? t`只取到 ${shown} 日：${why}` : null,
      limit: null,
      loading: false,
      earliest: days[0].date,
      ...steps(last.date),
    })
  }
}
