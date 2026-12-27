// SPDX-License-Identifier: AGPL-3.0-only
import { plural, t } from '@lingui/core/macro'
import type { DatafeedHandle, HistoryReach } from '@katanaview/chart'
import { useSyncExternalStore } from 'react'
import type { DisplayZone as Zone } from '../../../time/zone'
import type { PanelContext } from '../../kit/types'
import { chartZoneOf } from '../../kit/drawing/chart-zone'
import {
  barEnds,
  centeredOn,
  firstFrom,
  fitFocus,
  focusWindow,
  landingNote,
  lastUpTo,
  locate,
  pinnedLeft,
  rangeStart,
  showTime,
  type RangePreset,
} from './go-to-date'
import { liveCharts } from '../live-charts'
import { dropLook, peekLook, setLookFlusher } from './look-request'
import { chooseTimeframe } from '../shared'
import type { ChartStatus } from '../trade/trade-feed'

// 「转到日期」「自定义区间」「区间快捷键」（#194）怎么用到图上：往前补历史、定可见范围、把十字线放到那一根、说明落点。
// 纯逻辑（区间 → 周期、日期解读、落到哪根柱）在 go-to-date.ts；这里碰图表实例（liveCharts）和数据源把手。
// 三个入口各管自己的一件事：goToTime 转到某一刻、showCustomRange 看一段、showPreset 区间快捷键（同时改周期）。

/** 这张图现在怎么看：周期（非时间柱没有）与时区（这张图实际用的那个，见 chart-zone.ts）。 */
export type View = { frame: string | null; zone: Zone }
export const viewOf = (settings: PanelContext['settings'], symbol: string | null): View => ({
  frame: settings.barType === 'time' ? String(settings.timeframe) : null,
  zone: chartZoneOf(settings, symbol),
})

/** 做成了（ok），或没做成以及为什么（message，对话框里写在输入框下面）。落点的说明走 setViewNote，不算失败。 */
export type GoResult = { ok: true } | { ok: false; message: string }
const fail = (message: string): GoResult => ({ ok: false, message })
const noData = () => t`图上还没有数据`
/** 被后来的操作取代了：这类失败不写进视图提示，调用方拿它跟 message 比，所以每次现取同一句。 */
const superseded = () => t`被后来的操作取代了`

// ── 说明牌：图右上角的一行字，几秒后自己收；下一次操作开始时先收掉上一条 ──

const NOTE_MS = 8000
const notes = new Map<string, string>()
const noteTimers = new Map<string, ReturnType<typeof setTimeout>>()
const noteListeners = new Set<() => void>()

/** 图右上角写一条说明（落点不正好、数据不够、补历史出错）；null 收掉。 */
export function setViewNote(id: string, note: string | null) {
  clearTimeout(noteTimers.get(id))
  noteTimers.delete(id)
  if (note === null) notes.delete(id)
  else {
    notes.set(id, note)
    noteTimers.set(
      id,
      setTimeout(() => setViewNote(id, null), NOTE_MS),
    )
  }
  for (const listener of noteListeners) listener()
}

const subscribeNotes = (listener: () => void) => {
  noteListeners.add(listener)
  return () => {
    noteListeners.delete(listener)
  }
}
export const useViewNote = (id: string): string | null =>
  useSyncExternalStore(subscribeNotes, () => notes.get(id) ?? null)

// ── 同一张图上同时只认最新的一次操作：前面的在等补历史时被新的顶替，回来就不动图了 ──

const epochs = new Map<string, number>()
const begin = (id: string) => {
  const next = (epochs.get(id) ?? 0) + 1
  epochs.set(id, next)
  return next
}
const stale = (id: string, epoch: number) => epochs.get(id) !== epoch

// ── 能补历史的连接，和等换了周期再用的区间 ──

/** 接数据源的图把手：往前补历史（loadUntil）。从逐笔建柱的图没有，只能在已建好的柱里转。 */
const histories = new Map<string, Pick<DatafeedHandle, 'loadUntil'>>()

type Request = { preset: RangePreset; zone: Zone; epoch: number }
/** 区间快捷键要换周期：区间先存着，等换了周期的新连接第一次 ready 再用（按图和周期认）。换周期没有真发生时几秒后作废。 */
const waiting = new Map<string, { frame: string; request: Request; timer: ReturnType<typeof setTimeout> }>()
const WAIT_MS = 5000

function wait(id: string, frame: string, request: Request) {
  clearTimeout(waiting.get(id)?.timer)
  waiting.set(id, { frame, request, timer: setTimeout(() => waiting.delete(id), WAIT_MS) })
}

function take(id: string, frame: string): Request | null {
  const entry = waiting.get(id)
  if (!entry || entry.frame !== frame) return null
  clearTimeout(entry.timer)
  waiting.delete(id)
  return entry.request
}

export type Attached = { detach(): void; loadUntil?: DatafeedHandle['loadUntil'] }

/**
 * 把数据接到图上（attach 照 ChartBody 原来的写法接），并登记这张图能不能补历史；返回断开函数。
 * frame 是这条连接的周期：区间快捷键换周期后，新连接第一次 ready 时把等着的区间用上。
 */
export function connectChart(
  id: string,
  frame: string,
  symbol: string,
  onStatus: (status: ChartStatus) => void,
  attach: (onStatus: (status: ChartStatus) => void) => Attached,
): () => void {
  const request = take(id, frame)
  let attached: Attached | null = null
  let ready = false
  let done = false
  const run = () => {
    if (!request || !attached || !ready || done) return
    done = true
    void rangePreset(id, request).then((result) => {
      if (!result.ok && result.message !== superseded()) setViewNote(id, result.message)
    })
  }
  attached = attach((status) => {
    onStatus(status)
    if (status.state !== 'ready') return
    ready = true
    readySymbols.set(id, symbol)
    // 等着的看图是别的品种的：这张图已经换了品种，旧待办作废
    if (peekLook(id) && peekLook(id)?.symbol !== symbol) dropLook(id)
    run()
    flushFocus(id)
    flushLook(id)
  })
  const connected: Attached = attached
  const history = connected.loadUntil ? { loadUntil: connected.loadUntil } : null
  if (history) histories.set(id, history)
  run()
  return () => {
    done = true
    if (readySymbols.get(id) === symbol) readySymbols.delete(id)
    if (history && histories.get(id) === history) histories.delete(id)
    connected.detach()
  }
}

// ── 摆到某品种的某一段（面板动作 showRange，日志点一笔「在图上看」） ──

/** 这张图现在连着、数据已到的品种（断开或还没到是没有）。 */
const readySymbols = new Map<string, string>()
type Focus = { symbol: string; from: number; to: number; view: () => View; timer: ReturnType<typeof setTimeout> }
const focusing = new Map<string, Focus>()
/** 品种没换成（数据源没连、没这个品种）时，等了这么久就作废，免得很久以后换到这个品种时突然被拨走。 */
const FOCUS_WAIT_MS = 15_000

/**
 * 要这张图摆到 symbol 的 [from, to]（前后留 focusWindow 那么多）：图已经是这个品种、数据到了就摆；
 * 否则存着，等换了品种的新连接第一次 ready（connectChart）再摆。同一张图只认最新的一次。
 */
export function showSymbolRange(id: string, symbol: string, from: number, to: number, view: () => View) {
  clearTimeout(focusing.get(id)?.timer)
  const timer = setTimeout(() => focusing.delete(id), FOCUS_WAIT_MS)
  focusing.set(id, { symbol, from, to, view, timer })
  flushFocus(id)
}

/** 提醒的「看图」待办（look-request.ts）：图连着这个品种、数据到了就取走一次，停在触发的那一根（十字线落在上面）。 */
function flushLook(id: string) {
  const look = peekLook(id)
  if (!look || !liveCharts.get(id) || readySymbols.get(id) !== look.symbol) return
  dropLook(id)
  void goToTime(id, look.at, look.view()).then((result) => {
    if (!result.ok && result.message !== superseded()) setViewNote(id, result.message)
  })
}
setLookFlusher(flushLook)

function flushFocus(id: string) {
  const focus = focusing.get(id)
  const chart = liveCharts.get(id)
  if (!focus || !chart || readySymbols.get(id) !== focus.symbol) return
  clearTimeout(focus.timer)
  focusing.delete(id)
  const window = focusWindow(focus.from, focus.to, chart.options().intervalMs)
  void showCustomRange(id, window.from, window.to, focus.view(), focus).then((result) => {
    if (!result.ok && result.message !== superseded()) setViewNote(id, result.message)
  })
}

// ── 换周期时图表靠左 ──

/** 换周期的那一刻，图左边缘的时刻（按图和品种记；换品种的不算，是另一张图了）。新连接 ready 时取走。 */
const leftEdges = new Map<string, { symbol: string; time: number }>()

/** 旧连接断开时记下图左边缘（第一根看得见的柱的开盘时间）；图上没有数据时什么也不记。 */
export function rememberLeftEdge(id: string, symbol: string) {
  const time = liveCharts.get(id)?.visibleTimeRange()?.from
  if (time === undefined) leftEdges.delete(id)
  else leftEdges.set(id, { symbol, time })
}

/** 新连接起来时取走记下的左边缘（只取一次；不是同一个品种的丢掉）。 */
export function takeLeftEdge(id: string, symbol: string): number | null {
  const edge = leftEdges.get(id)
  leftEdges.delete(id)
  return edge?.symbol === symbol ? edge.time : null
}

/**
 * 换了周期、新数据到了：把图的左边缘放回 time（pinnedLeft），保持缩放；新周期最早的柱比 time 晚就先往前补历史。
 * 补的时候被别的操作顶替、连接换掉了就不动图。
 */
export async function pinLeftEdge(id: string, time: number): Promise<void> {
  const epoch = begin(id)
  const chart = liveCharts.get(id)
  if (!chart || chart.mainSeries().bars().length === 0) return
  if (time < chart.mainSeries().bars()[0].time) {
    const loaded = await loadBack(id, time)
    if (loaded.gone || stale(id, epoch) || liveCharts.get(id) !== chart) return
  }
  const visible = chart.visibleLogicalRange()
  if (!visible) return
  chart.setVisibleLogicalRange(
    pinnedLeft(
      chart
        .mainSeries()
        .bars()
        .map((bar) => bar.time),
      time,
      visible,
    ),
  )
}

// ── 往前补历史 ──

/** 补历史的结果：补到哪（reach）、出的错（error）；补的时候这张图的数据连接换掉了（换周期、换品种）是 gone。 */
type Loaded = { reach: HistoryReach | null; error: string | null; gone: boolean }
const NOTHING: Loaded = { reach: null, error: null, gone: false }

/** 补到最早一根不晚于 time；没有补历史的把手（逐笔建的柱）什么也不做；补失败了把原因带回来，已拉到的照样放进图里。 */
async function loadBack(id: string, time: number): Promise<Loaded> {
  const history = histories.get(id)
  if (!history) return NOTHING
  let loaded: Loaded = NOTHING
  try {
    loaded = { ...NOTHING, reach: await history.loadUntil(time) }
  } catch (error) {
    loaded = { ...NOTHING, error: error instanceof Error ? error.message : String(error) }
  }
  return { ...loaded, gone: histories.get(id) !== history }
}

/**
 * 给分时的多日拼接（use-intraday-window.ts）用：把这张图补到最早一根不晚于 time，带回补到哪、出的错、连接换没换；
 * 这张图的柱是逐笔建的（没有补历史的把手）时 history 为 false。
 */
export async function loadChartHistory(id: string, time: number): Promise<Loaded & { history: boolean }> {
  const history = histories.has(id)
  return { ...(await loadBack(id, time)), history }
}

/** 补到上限（十万根）为止的说明。 */
const capped = () => t`补到十万根的上限就停了，更早的没补`

/** 补不到想要的那么早、并且有特殊原因时说出来：补历史出错、补到上限、逐笔建的柱只有加载天数；数据源自己到头了不在这里（null）。 */
function limit(id: string, loaded: Loaded, first: number, view: View): string | null {
  if (loaded.error !== null) return t`补历史没成（${loaded.error}）`
  if (loaded.reach === 'capped') return capped()
  if (!histories.has(id))
    return t`这张图的柱是逐笔建的，只有 ${showTime(first, view.zone, view.frame)} 起的；调大「加载天数」能看更早的`
  return null
}

/** 想要的那一段比图上最早一根（first）还早时，为什么只到这里。 */
const shortfall = (id: string, loaded: Loaded, first: number, view: View) =>
  limit(id, loaded, first, view) ?? t`数据源最早只到 ${showTime(first, view.zone, view.frame)}`

const post = (id: string, notes: readonly (string | null)[]) => {
  const text = notes.filter((note) => note !== null).join(t`；`)
  setViewNote(id, text === '' ? null : text)
}

// ── 转到某一刻 ──

/**
 * 把图转到 target 那一刻：那一刻比图上最早一根还早就先往前补历史；落到那一根（落不到时取最近的，说明为什么），
 * 保持现在的缩放把它放在视野正中，十字线摆在它上面（图例读那一根）。
 */
export async function goToTime(id: string, target: number, view: View): Promise<GoResult> {
  const epoch = begin(id)
  setViewNote(id, null)
  const chart = liveCharts.get(id)
  if (!chart || chart.mainSeries().bars().length === 0) return fail(noData())
  let loaded = NOTHING
  if (target < chart.mainSeries().bars()[0].time) {
    loaded = await loadBack(id, target)
    if (loaded.gone || stale(id, epoch) || liveCharts.get(id) !== chart) return fail(superseded())
  }
  const bars = chart.mainSeries().bars()
  const times = bars.map((bar) => bar.time)
  const landing = locate(times, target, barEnds(times, view.frame))
  if (!landing) return fail(noData())
  const landed = times[landing.index]
  const visible = chart.visibleLogicalRange() ?? { from: landing.index - 20, to: landing.index + 20 }
  chart.setVisibleLogicalRange(centeredOn(landing.index, visible))
  // 十字线摆在落到的那根上，横线在它的收盘价：引擎按价格每帧算位置，价格轴怎么缓动都对得上；指针在图上一动就摘掉。
  chart.setCrosshair({ time: landed, price: bars[landing.index].close })
  post(id, [
    landingNote(landing, target, landed, view.zone, view.frame),
    landing.kind === 'before' ? limit(id, loaded, times[0], view) : null,
  ])
  return { ok: true }
}

// ── 自定义区间 ──

/** 把可见范围设成开盘时间在 [from, to] 里的那些柱；这一段里一根柱也没有时不动图，说明。 */
export async function showCustomRange(
  id: string,
  from: number,
  to: number,
  view: View,
  focus?: Pick<Focus, 'from' | 'to'>,
): Promise<GoResult> {
  const epoch = begin(id)
  setViewNote(id, null)
  const chart = liveCharts.get(id)
  if (!chart || chart.mainSeries().bars().length === 0) return fail(noData())
  let loaded = NOTHING
  if (from < chart.mainSeries().bars()[0].time) {
    loaded = await loadBack(id, from)
    if (loaded.gone || stale(id, epoch) || liveCharts.get(id) !== chart) return fail(superseded())
  }
  const times = chart
    .mainSeries()
    .bars()
    .map((bar) => bar.time)
  const first = firstFrom(times, from)
  const last = lastUpTo(times, to)
  if (first > last) {
    const span = t`${showTime(from, view.zone, view.frame)} 到 ${showTime(to, view.zone, view.frame)}`
    return fail(
      times[0] > to ? t`${span} 在图上最早一根之前：${shortfall(id, loaded, times[0], view)}` : t`${span} 之间没有柱`,
    )
  }
  chart.setVisibleTimeRange({ from, to })
  // 时间轴按右端截断。补完历史后用显示柱的实际坐标判断，避免按旧下标定位。
  const visible = chart.visibleLogicalRange()
  if (focus && visible) {
    const left = chart.timeToCoordinate(focus.from)
    const right = chart.timeToCoordinate(focus.to)
    if (left !== null && left < 0 && right !== null) {
      chart.setVisibleLogicalRange(fitFocus(chart.coordinateToLogical(left), chart.coordinateToLogical(right), visible))
    }
  }
  post(id, [
    times[0] > from ? shortfall(id, loaded, times[0], view) : null,
    clipped(chart.visibleLogicalRange(), focus ? firstFrom(times, focus.from) : first),
  ])
  return { ok: true }
}

/** 区间里的柱多得面板放不下（柱宽到了最窄）时，左边被截掉了：写出只看得到哪一根起。 */
function clipped(visible: { from: number; to: number } | null, first: number): string | null {
  if (!visible || visible.from <= first - 0.5 + 0.01) return null
  const count = Math.round(visible.to - visible.from)
  return t`${plural(count, { other: '这一段的柱多得面板放不下，只显示最近的约 # 根' })}`
}

// ── 区间快捷键 ──

/**
 * 区间快捷键：同时改周期和可见范围。周期要换的先换（走面板的 set），区间等新连接 ready 再用；周期没变的直接用。
 * 失败只写一条说明（按钮没有地方放错误）。
 */
export function showPreset(ctx: PanelContext, preset: RangePreset) {
  const id = ctx.instance.id
  const { zone } = viewOf(ctx.settings, ctx.instance.symbol)
  const request = { preset, zone, epoch: begin(id) }
  setViewNote(id, null)
  if (ctx.settings.barType === 'time' && ctx.settings.timeframe === preset.timeframe) {
    void rangePreset(id, request).then((result) => {
      if (!result.ok && result.message !== superseded()) setViewNote(id, result.message)
    })
    return
  }
  wait(id, preset.timeframe, request)
  chooseTimeframe(ctx, preset.timeframe)
}

/** 把可见范围设成 preset 要的这一段（最新一根往回数；右边留图表设置里的留白）；起点比图上最早一根早就先补历史。 */
async function rangePreset(id: string, request: Request): Promise<GoResult> {
  const { preset, zone, epoch } = request
  const chart = liveCharts.get(id)
  const before = chart?.mainSeries().bars()
  if (!chart || !before?.length) return fail(noData())
  const start = rangeStart(preset, before[before.length - 1].time, zone)
  const loaded = start === null || start < before[0].time ? await loadBack(id, start ?? -Infinity) : NOTHING
  if (loaded.gone || stale(id, epoch) || liveCharts.get(id) !== chart) return fail(superseded())
  const times = chart
    .mainSeries()
    .bars()
    .map((bar) => bar.time)
  const first = start === null ? 0 : Math.min(firstFrom(times, start), times.length - 1)
  const last = times.length - 1
  chart.setVisibleLogicalRange({ from: first - 0.5, to: last + 0.5 + chart.options().timeScale.rightOffset })
  const view = { frame: preset.timeframe, zone }
  post(id, [
    start !== null && times[0] > start ? shortfall(id, loaded, times[0], view) : null,
    start === null && loaded.error !== null ? t`补历史没成（${loaded.error}）` : null,
    start === null && loaded.reach === 'capped' ? capped() : null,
    clipped(chart.visibleLogicalRange(), first),
  ])
  return { ok: true }
}
