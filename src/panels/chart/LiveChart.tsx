// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import {
  attachDatafeed,
  createChart,
  barTimeParts,
  inferPrecision,
  previousDayClose,
  SERIES_TYPES,
  type Adjust,
  type Bar,
  type BarTimeParts,
  type ButtonsMode,
  type WheelMode,
  type ChartApi,
  type ChartMouseEvent,
  type ChartOptions,
  type ChartRegion,
  type Datafeed,
  type DeepPartial,
  type FeedStatus,
  type PaneInfo,
  type SeriesApi,
  type SeriesType,
  type StudyReadout,
  type StudySpec,
} from '@katanaview/chart'
import { frameMs, parseSymbolRef } from '@katanaview/market'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { useReplay } from '../../connections/data-sources'
import { currentReplay, replayFollows, replayTime } from '../../connections/replay'
import { useThemeRevision } from '../../styles/appearance'
import type { DisplayZone } from '../../time/zone'
import { downloadText } from '../kit/download'
import { usePanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { alertLineKey, alertOfLine, syncAlertLines, type AlertLine } from './alert-lines'
import { bidAskShown, highLowColor, highLowShown, studyLabelsShown } from './axis-values'
import { useBidAsk } from './bid-ask'
import { canvasOptions, colorOrNull, withOpacity } from './canvas-appearance'
import { token } from './css-token'
import { chartCsv } from './chart-data-csv'
import { useChartZone } from '../kit/chart-zone'
import type { CompareView } from './compare'
import { paneChangeActions, storedPaneLayout } from './pane-layout'
import { priceScaleOptions, syncAutoScale } from './price-scale'
import { replayLine, scissorsCursor, type ReplayLine } from './replay-line'
import { useReplayMode } from './replay-mode'
import { beginReplay } from './replay-session'
import {
  crosshairOptions,
  effectiveChartType,
  footprintOptions,
  orderFlowOptions,
  timeframeLabel,
  tpoOptions,
  type PriceGrid,
} from './shared'
import { subscribeScriptOutputs } from '../../analysis/script/study'
import { layerDef, studyLabel } from './studies'
import { lastPriceShown, prevCloseShown, styleOptions, symbolLabelParts } from './style-appearance'
import { timeFormatOptions } from './time-axis'
import type { ChartStatus } from './trade-feed'
import { TradeOverlay } from './TradeOverlay'
import { TradePlus } from './TradePlus'
import { isDaily } from './go-to-date'
import { pinLeftEdge, rememberLeftEdge, setViewNote, takeLeftEdge } from './go-to'
import { copyImage } from './copy-price'
import { useLegendBox } from './legend-box'
import { liveCharts } from './live-charts'
import { useShowRange } from './use-show-range'
import { HIT_PIXELS, hitsBar, hitsLastPriceLine } from './settings-hit'
import { DrawingImageDialog } from './DrawingImageDialog'
import { DrawingTableEdit } from './DrawingTableEdit'
import { DrawingTextEdit } from './DrawingTextEdit'
import { textHint } from './drawing-text'
import { useDrawings, type ArmedDrawing } from './use-drawings'
import { useGroupSync } from './use-group-sync'
import { volume24h, type Volume24h } from './volume-24h'
import { formatFileStamp } from '../../time/format'

// 图表面板的实图层：把 @katanaview/chart 挂进面板，设置项映射成引擎选项，数据按 connect 接上（时间柱接数据源，
// 非时间柱接订单流 Worker 建好的柱）。
// 工具条（截图、重置视图）、右键菜单（导出数据）与快捷键通过 liveCharts（live-charts.ts）拿到同一个引擎实例。

/**
 * 图上 (clientX, clientY) 那里主图的价（右键菜单「在这个价添加告警」用），按图的价格精度取整；不在主图上、不是正数时是 null。
 * 价格轴还没按第一批 K 线排好（visiblePriceRange() 是 null，排版在下一帧）时，coordinateToPrice 用的是初始的 0 到 1 的范围，
 * 算出来是 0.1 这种假价（#977），这时也是 null。
 */
export function chartPriceAt(id: string, clientY: number): number | null {
  const chart = liveCharts.get(id)
  if (!chart || chart.visiblePriceRange() === null) return null
  const main = chart.panes()[0]
  const y = clientY - chart.element.getBoundingClientRect().top
  if (!main || y < main.top || y > main.top + main.height) return null
  const price = chart.coordinateToPrice(y - main.top, main.id)
  if (price === null) return null
  const rounded = Number(price.toFixed(chart.options().precision ?? inferPrecision(chart.mainSeries().bars())))
  return rounded > 0 ? rounded : null
}

/** 图建出来了、价格轴还没排好（chartPriceAt 因此给 null）：等价格轴排好再取价就有了。 */
export const chartPricePending = (id: string): boolean => liveCharts.get(id)?.visiblePriceRange() === null

/** 图上 clientX 那里那根柱的开盘时间（右键菜单「存成回放模板」的起点）；不在柱上、还没有引擎时 null。 */
export function chartTimeAt(id: string, clientX: number): number | null {
  const chart = liveCharts.get(id)
  if (!chart) return null
  return chart.coordinateToTime(clientX - chart.element.getBoundingClientRect().left)
}

/** 图上价格的小数位（设置里的精度；没有就按已载入的柱推）。图还没建出来按 2 位。 */
export const chartPrecision = (id: string): number => {
  const chart = liveCharts.get(id)
  return chart ? (chart.options().precision ?? inferPrecision(chart.mainSeries().bars())) : 2
}

/** 图上已经载入的柱数（导出数据有没有东西可导）；图还没建出来是 0。 */
export const chartBarCount = (id: string): number => liveCharts.get(id)?.mainSeries().bars().length ?? 0

/** 图上 (clientX, clientY) 落在图的哪儿（价格轴、绘图区等；右键菜单按它选菜单）；还没有引擎时 null。 */
export function chartRegionAt(id: string, clientX: number, clientY: number): ChartRegion | null {
  const chart = liveCharts.get(id)
  if (!chart) return null
  const box = chart.element.getBoundingClientRect()
  return chart.regionAt(clientX - box.left, clientY - box.top)
}

/** 图上 (clientX, clientY) 命中的可画层的 id（右键菜单认点中的是哪条交易线）；没命中、还没有引擎时 null。 */
export function chartHitAt(id: string, clientX: number, clientY: number): string | null {
  const chart = liveCharts.get(id)
  if (!chart) return null
  const box = chart.element.getBoundingClientRect()
  return chart.hitAt(clientX - box.left, clientY - box.top)
}

/** 最新一根的收盘价（Alt+A 在现价建告警用，照 TradingView）。 */
export const chartLastPrice = (id: string): number | null =>
  liveCharts.get(id)?.mainSeries().bars().at(-1)?.close ?? null

export const isNativeSeries = (type: unknown): type is SeriesType => (SERIES_TYPES as readonly unknown[]).includes(type)

const buttonsMode = (value: unknown): ButtonsMode => (value === 'always' || value === 'hidden' ? value : 'hover')

const wheelMode = (value: unknown): WheelMode => (value === 'scroll' || value === 'zoomXY' ? value : 'zoom')

const pick = (value: unknown, fallback: string) => (typeof value === 'string' && value.trim() ? value : fallback)

/**
 * 面板设置 → 引擎选项。涨跌色留空时用主题色（加密货币：绿涨红跌）。title 是品种水印要写的字（品种与周期），
 * name 是价格轴上最新价那一行写的品种名（品种代码；设置 › 商品代码勾了「名称」才用；标签关着时图表包画一块只写名字的标签）。
 * zone 是时间轴与十字线用的时区（chartZoneOf 解析出来的）。
 */
export function chartOptions(
  settings: Record<string, unknown>,
  grid: PriceGrid | null,
  replay = false,
  title = '',
  name = '',
  zone: DisplayZone = 'local',
): DeepPartial<ChartOptions> {
  const up = token('--signal-green', '#5bd36b')
  const down = token('--signal-red', '#ff5a5a')
  const upBody = pick(settings.upBody, up)
  const downBody = pick(settings.downBody, down)
  const lastPrice = lastPriceShown(settings)
  const chartType = effectiveChartType(settings)
  const footprint = chartType === 'footprint'
  // 足迹、TPO 按价位一行一行地写，Order Flow 一笔一个圆：底下再叠成交量柱、极值标注会盖住它们（ATAS 的足迹图也不叠）。
  const rows = footprint || chartType === 'tpo' || chartType === 'orderFlow'
  // 设置 › 画布：十字线、分隔线、水印、坐标轴文字（canvas-appearance.ts）。
  const canvas = canvasOptions(
    settings,
    { ink: token('--ink-100', '#ede6d6'), fontFamily: token('--font-sans', 'system-ui, sans-serif') },
    title,
  )
  // 设置 › 样式、价格轴的线类图颜色与线宽、最新价颜色与线型（style-appearance.ts）。
  const style = styleOptions(settings)
  return {
    seriesType: isNativeSeries(chartType) ? chartType : 'candles',
    precision:
      settings.precision === 'auto' || settings.precision === undefined
        ? (grid?.precision ?? null)
        : Number(settings.precision),
    colors: {
      background: pick(settings.background, token('--bg-100', '#141311')),
      text: token('--ink-300', '#8f887a'),
      textMuted: token('--ink-300', '#8f887a'),
      crosshairLabel: token('--bg-400', '#26231e'),
      crosshairLabelText: token('--ink-100', '#ede6d6'),
      up: upBody,
      down: downBody,
      upBorder: pick(settings.upBorder, upBody),
      downBorder: pick(settings.downBorder, downBody),
      upWick: pick(settings.upWick, upBody),
      downWick: pick(settings.downWick, downBody),
      line: token('--signal-orange', '#ff6a1f'),
      // 成交量柱：主题的涨跌色压 28% 透明（Console 下就是 rgba(91,211,107,0.28)、rgba(255,90,90,0.28)，换主题跟着变）。
      volumeUp: colorOrNull(settings.volumeUpColor) ?? withOpacity(up, 28),
      volumeDown: colorOrNull(settings.volumeDownColor) ?? withOpacity(down, 28),
      // 买一卖一用订单流里的买方、卖方色，跟涨跌色脱钩；留空用主题色。
      bid: pick(settings.bidColor, token('--bid', '#3c86d8')),
      ask: pick(settings.askColor, token('--ask', '#e85a12')),
      // 成交箭头：买蓝、卖红（照 TradingView 的 Executions），跟涨跌色脱钩。
      fillBuy: token('--fill-buy', '#3c86d8'),
      fillSell: token('--fill-sell', '#ff5a5a'),
      ...canvas.colors,
      ...style.colors,
      // 背景渐变：从上端（「背景」）到下端；纯色时下端是 null。
      backgroundEnd:
        settings.backgroundMode === 'gradient' ? pick(settings.backgroundEnd, token('--bg-400', '#26231e')) : null,
      // 时段分隔线：主题的蓝色压 50% 透明；前一天收盘：留空用主题的次要文字色。
      sessionBreak: withOpacity(token('--signal-blue', '#4fa3ff'), 50),
      prevClose: colorOrNull(settings.prevCloseColor) ?? token('--ink-300', '#8f887a'),
      highLow: highLowColor(settings.highLowColor),
    },
    priceScale: priceScaleOptions(settings),
    // 足迹要宽柱才写得下字（照 ATAS 的格子宽），换成足迹时默认间距 80、最宽 400，右侧最多留 1 根（5 根 80px 的柱就占掉大半个图）；
    // 其余照 OpenMarket（8、最宽 60）。
    // Point & figure 一列一个字母、字母大小取格高与柱距里小的：柱距 8 时相邻的 X 和 O 挤在一起，默认放宽到 24（跟常见的格高差不多，
    // 字母接近正方形）。TradingView 的帮助页没写列距怎么定（待核对），这里只定初始值，用户照常缩放。
    timeScale: footprint
      ? { rightOffset: Math.min(1, Number(settings.rightMarginBars ?? 5)), barSpacing: 80, maxBarSpacing: 400 }
      : chartType === 'pointFigure'
        ? { rightOffset: Number(settings.rightMarginBars ?? 5), barSpacing: 24, maxBarSpacing: 120 }
        : { rightOffset: Number(settings.rightMarginBars ?? 5), barSpacing: 8, maxBarSpacing: 60 },
    crosshair: { ...crosshairOptions(settings), ...canvas.crosshair },
    buttons: { navigation: buttonsMode(settings.navButtons), pane: buttonsMode(settings.paneButtons) },
    wheelMode: wheelMode(settings.wheelMode),
    grid: (['both', 'horizontal', 'vertical', 'none'] as const).find((mode) => mode === settings.grid) ?? 'none',
    gridStyle: canvas.gridStyle,
    gridStep: canvas.gridStep,
    gridBars: canvas.gridBars,
    axisBorders: canvas.axisBorders,
    lineWidth: style.lineWidth,
    lineOpacity: style.lineOpacity,
    candleDirection: style.candleDirection,
    ohlcBars: style.ohlcBars,
    volume: { visible: settings.showVolume !== false && !rows, height: Number(settings.volumeHeight ?? 20) / 100 },
    lastPrice: {
      line: lastPrice.line,
      label: lastPrice.label,
      ...style.lastPrice,
      // 「现价线」关了就整行不画，名字也不画。
      name: settings.priceLine !== false && symbolLabelParts(settings).name && name ? name : null,
      // 时间柱写倒计时，非时间柱写还差多少收柱（#110，由 trade-feed 给第二行）。回放时时间柱不写倒计时：倒计时按墙上时间数，
      // 回放的 K 线不按墙上时间收（#132）；非时间柱的还差多少跟时钟无关，照写。
      countdown:
        !(replay && settings.barType === 'time') && settings.countdown !== false && settings.axisCountdown !== 'off',
    },
    maxima: rows
      ? 'off'
      : ((['off', 'basic', 'advanced'] as const).find((mode) => mode === settings.maxima) ?? 'basic'),
    highLow: highLowShown(settings),
    studyLabels: studyLabelsShown(settings),
    bidAsk: bidAskShown(settings),
    prevClose: prevCloseShown(settings),
    sessionBreaks: settings.sessionBreaks === true,
    // 非时间柱没有固定周期：不显示倒计时，十字线的时间带秒。
    intervalMs: settings.barType === 'time' ? frameMs(String(settings.timeframe)) : null,
    // 月线、年线没有定长（intervalMs 是 null）：另外说明是日线以上，不然会被当成非时间柱按显示时区写。
    dayBars: settings.barType === 'time' && isDaily(String(settings.timeframe)),
    // 这张图实际用的时区（chart-zone.ts）：跟随全局 / 交易所 / UTC / 本地解析出来的，由调用方给。
    timeZone: zone,
    timeFormat: timeFormatOptions(settings),
    font: canvas.font,
    watermark: canvas.watermark,
    footprint: footprintOptions(settings, grid),
    tpo: tpoOptions(settings),
    orderFlow: orderFlowOptions(settings),
  }
}

/**
 * 图例读数（数据窗口读同一份）：K 线（十字线所在那根，没有十字线时是最新一根）、各指标与比较的品种在同一根上的值。latest：跟着最新一根（数字变化时滚动）。
 * barTime：那根的时间拆成日期和时刻，写法跟十字线下面的时间标签一样（日线没有时刻）。compares：按比较图层的 id，那一根上对上的收盘价（没对上是 null）与品种自己的小数位。
 */
export type LegendValues = {
  bar: Bar
  barTime: BarTimeParts
  previousClose: number | null
  /** 昨天最后一根的收盘价（昨天按 UTC 0 点切；没有昨天是 null，见 previousDayClose）。 */
  dayClose: number | null
  precision: number
  studies: StudyReadout[]
  compares: Record<string, { close: number | null; precision: number }>
  latest: boolean
  /** 图上最近 24 小时的成交量（只在跟着最新一根时算；十字线停在历史上时是 null）。 */
  volume24h?: Volume24h | null
}

function readLegend(
  api: ChartApi,
  index: number | null,
  compares: ReadonlyMap<string, CompareEntry>,
): LegendValues | null {
  const bars = api.mainSeries().bars()
  const at = index ?? bars.length - 1
  const bar = bars[at]
  if (!bar) return null
  const values: LegendValues['compares'] = {}
  for (const [id, { series }] of compares)
    values[id] = { close: series.barAt(at)?.close ?? null, precision: inferPrecision(series.bars()) }
  return {
    bar,
    barTime: barTimeParts(bar.time, api.options()),
    previousClose: bars[at - 1]?.close ?? null,
    dayClose: previousDayClose(bars, at, api.options().intervalMs),
    precision: api.options().precision ?? inferPrecision(bars),
    studies: api.studyReadout(at),
    compares: values,
    latest: index === null,
    volume24h: index === null ? volume24h(bars, api.options().intervalMs) : null,
  }
}

/**
 * 一个比较的品种接到图上要的：图上怎么画（CompareView）、取哪个周期、数据源（没认出品种、没连上时 null，那时只占位不取数）。
 * source 是数据源的 id，跟周期、品种、样式一起决定要不要重接。
 */
export type CompareFeed = CompareView & {
  interval: string
  source: string | null
  feed: Datafeed | null
  /** 复权方式（跟主图一样，比较品种的数据源不支持时是 none）。 */
  adjust: Adjust
}

type CompareEntry = { key: string; series: SeriesApi; detach: (() => void) | null }

/** 把数据接到图上，返回断开函数；状态经 onStatus 报。 */
export type ChartConnect = (chart: ChartApi, onStatus: (status: ChartStatus) => void) => () => void

export function LiveChart({
  ctx,
  connect,
  symbol,
  grid,
  replay,
  studies,
  compares,
  legend,
  legendShift,
  onLegend,
  onStatus,
  onCompareStatus,
  onPanes,
  armed,
  onToolDone,
}: {
  ctx: PanelContext
  connect: ChartConnect
  symbol: string
  grid: PriceGrid
  /** 数据源是回放（不是实时行情）。 */
  replay: boolean
  studies: readonly StudySpec[]
  compares: readonly CompareFeed[]
  /** 主图例的根节点：量它占的矩形告诉引擎，图上的标注不压在它上面（见 legend-box.ts）。 */
  legend: HTMLElement | null
  /** 左价格轴的宽：它挪动图例的位置，变了重量。 */
  legendShift: number
  onLegend: (values: LegendValues | null) => void
  onStatus: (status: ChartStatus) => void
  /** 比较的品种各自的数据源状态（按比较图层的 id）。 */
  onCompareStatus: (id: string, status: FeedStatus) => void
  onPanes: (panes: readonly PaneInfo[]) => void
  /** 绘图栏拿着的工具（null 是没拿）。 */
  armed: ArmedDrawing | null
  /** 画完一个，工具自己放下了。 */
  onToolDone: () => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const hovered = useRef<number | null>(null)
  /** 图上的比较品种：按比较图层的 id。品种、样式、周期、数据源变了才重接，颜色、坐标轴、显示只改选项。 */
  const series = useRef(new Map<string, CompareEntry>())
  const [api, setApi] = useState<ChartApi | null>(null)
  const id = ctx.instance.id
  // 品种水印写品种与周期（图例里的那两个）；设置里打开了才用。
  const code = parseSymbolRef(symbol).code
  const title = `${code}, ${timeframeLabel(ctx)}`
  // 时间轴与十字线的时区：设置 › 时间轴 › 时区（默认跟随菜单 › 设置 › 时区）；全局的变了这里跟着变。
  const zone = useChartZone(ctx, symbol)

  useEffect(() => {
    const chart = createChart(host.current!, chartOptions(ctx.settings, grid, replay, title, code, zone))
    liveCharts.set(id, chart)
    setApi(chart)
    return () => {
      liveCharts.delete(id)
      chart.remove()
    }
    // 引擎只建一次；设置变化走下面的 applyOptions。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  useLegendBox(api, legend, legendShift)

  // 换主题（#370）：颜色是从 CSS 变量读出来交给引擎的，变量变了重读一遍、applyOptions；引擎与画布元素不重建。
  const themeRevision = useThemeRevision()
  useEffect(() => {
    if (!api) return
    api.applyOptions(chartOptions(ctx.settings, grid, replay, title, code, zone))
    // 价格精度、时区这些设置会改读数怎么写，光标不动也要重读一遍，图例和数据窗口才不留着旧的写法。
    onLegend(readLegend(api, hovered.current, series.current))
  }, [api, ctx.settings, grid, replay, title, code, zone, onLegend, themeRevision])

  // 换成足迹、Point & figure 或换回来：柱宽回到这种图型的默认（足迹 80、P&F 24、其余 8），不然窄柱下足迹全是蜡烛。挂上时不重置（数据来了自然是默认）；
  // 重置视图会把价格轴改回自动，按设置再放回去。
  const spacingKind = ((type) => (type === 'footprint' || type === 'pointFigure' ? type : 'time'))(
    effectiveChartType(ctx.settings),
  )
  const wasSpacingKind = useRef(spacingKind)
  useEffect(() => {
    if (!api || wasSpacingKind.current === spacingKind) return
    wasSpacingKind.current = spacingKind
    api.resetView()
    api.applyOptions({ priceScale: chartOptions(ctx.settings, grid, replay).priceScale })
    // 只在换图型时跑；设置的其余变化走上面的 applyOptions。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, spacingKind])

  // 换到一段回放（开始、重选起点）时先清掉图上的柱：新数据到之前图上还是上一份（实时的完整历史，或上一段回放走到的位置），
  // 里面有回放时刻之后的柱，回放里不许看到「未来」（#440）。用 layout effect 是为了不让那份旧数据画出哪怕一帧；
  // 同一段回放里换周期不清（旧周期的柱最晚也只到回放时刻）。
  const shownSession = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (!api) return
    const session = replay ? (currentReplay()?.session ?? null) : null
    if (session !== null && session !== shownSession.current) api.mainSeries().setData([])
    shownSession.current = session
  }, [api, connect, replay])

  // 设置「换周期时图表靠左」开着：连接换掉（换了周期）时记下图的左边缘，新连接的数据到了（第一次 ready）把左边缘放回去。
  // 区间快捷键、转到日期自己定可见范围，在它们之后用（见 go-to.ts 的 connectChart），所以它们优先。
  const latest = useRef(ctx)
  latest.current = ctx
  useEffect(() => {
    if (!api) return
    // 线类图最新一点的脉冲只在实时行情连着时出现，断线或历史数据时不跳。
    let pinTo = takeLeftEdge(id, symbol)
    const detach = connect(api, (status) => {
      api.applyOptions({ lastPrice: { pulse: status.state === 'ready' && status.live } })
      onStatus(status)
      if (pinTo !== null && status.state === 'ready') {
        void pinLeftEdge(id, pinTo)
        pinTo = null
      }
    })
    return () => {
      detach()
      // 图已经拆了（换品种、关面板）不记。
      if (latest.current.settings.pinLeftOnIntervalChange === true && liveCharts.get(id) === api)
        rememberLeftEdge(id, symbol)
    }
  }, [api, connect, onStatus, id, symbol])

  useEffect(() => {
    if (!api) return
    api.setStudies(studies)
    onLegend(readLegend(api, hovered.current, series.current))
  }, [api, studies, onLegend])

  // 指标脚本在 Worker 里算（决策记录 0036）：算完让图重算一次、图例跟着刷新。
  useEffect(() => {
    if (!api || !studies.some((spec) => spec.def)) return
    return subscribeScriptOutputs(() => {
      api.refreshStudies()
      onLegend(readLegend(api, hovered.current, series.current))
    })
  }, [api, studies, onLegend])

  // 比较的品种（#146）：每个一条加上的序列，接它自己的数据源（往左补到主序列最早那一根）。数据到了刷新一次图例。
  const compareStatus = useRef(onCompareStatus)
  compareStatus.current = onCompareStatus
  useEffect(() => {
    if (!api) return
    const entries = series.current
    const wanted = new Set(compares.map((compare) => compare.id))
    const drop = (id: string, entry: CompareEntry) => {
      entry.detach?.()
      entry.series.remove()
      entries.delete(id)
    }
    for (const [id, entry] of entries) if (!wanted.has(id)) drop(id, entry)
    for (const compare of compares) {
      const key = [compare.symbol, compare.style, compare.interval, compare.source, compare.adjust].join('|')
      const options = { color: compare.color, priceScaleId: compare.priceScaleId, visible: !compare.hidden }
      const entry = entries.get(compare.id)
      if (entry?.key === key) {
        entry.series.applyOptions(options)
        continue
      }
      if (entry) drop(compare.id, entry)
      const added = api.addSeries(compare.style, options)
      const detach = compare.feed
        ? attachDatafeed(api, compare.feed, {
            symbol: compare.symbol,
            interval: compare.interval,
            adjust: compare.adjust,
            series: added,
            onStatus: (status) => {
              compareStatus.current(compare.id, status)
              onLegend(readLegend(api, hovered.current, entries))
            },
          }).detach
        : null
      entries.set(compare.id, { key, series: added, detach })
    }
    onLegend(readLegend(api, hovered.current, entries))
  }, [api, compares, onLegend])
  // 图表拆掉时断开比较品种的数据源（序列跟着图表一起没了）。
  useEffect(
    () => () => {
      for (const entry of series.current.values()) entry.detach?.()
      series.current.clear()
    },
    [api],
  )

  useEffect(() => {
    if (!api) return
    onPanes(api.panes())
    return api.subscribePanes(onPanes)
  }, [api, onPanes])

  // 在图上拖了表格副图的行名（集群统计排序）：把新的参数并进那个图层，走同一个 panelAction。
  useEffect(() => {
    if (!api) return
    return api.subscribeStudyInputs(({ id, inputs }) => {
      const layer = latest.current.instance.config.layers.find((item) => item.id === id)
      if (layer) latest.current.dispatch({ type: 'layer', id, params: { ...layer.params, ...inputs } })
    })
  }, [api])

  // 副图的折叠、最大化与先后（存法见 pane-layout.ts）：先后跟着图层走（上面 setStudies）；折叠与最大化整份放进图，
  // 放在 setStudies 后面，id 才对得上。在图上点按钮时图先改，再存下来，存下来的放回去跟图上一样，什么也不变。
  const { collapsed, maximized } = storedPaneLayout(ctx.instance.config.layers, ctx.settings)
  const collapsedKey = collapsed.join(',')
  useEffect(() => {
    if (!api) return
    const stored = storedPaneLayout(latest.current.instance.config.layers, latest.current.settings)
    api.setPaneLayout(stored)
  }, [api, studies, collapsedKey, maximized])
  useEffect(() => {
    if (!api) return
    return api.subscribePaneChanges((change) => {
      const { instance, settings, dispatch } = latest.current
      for (const action of paneChangeActions(change, instance.config.layers, settings)) dispatch(action)
    })
  }, [api])

  useEffect(() => {
    if (!api) return
    return api.subscribeCrosshair((event) => {
      hovered.current = event.index
      onLegend(readLegend(api, event.index, series.current))
    })
  }, [api, onLegend])

  // 在图上手动拖了价格轴（或双击回自动）：设置里的「自动缩放」跟着变，走同一个 panelAction（price-scale.ts）。
  useEffect(() => {
    if (!api) return
    return api.subscribeAutoScale((on) => syncAutoScale(latest.current, on))
  }, [api])

  useAlertLines(api, symbol, ctx.openDialog)
  const edits = useDrawings(api, ctx, symbol, zone, armed, onToolDone)
  useSettingsOnDoubleClick(api, ctx)
  useReplayLine(api, ctx)
  useReplayClock(api, ctx.instance.id)
  useBidAsk(api, bidAskShown(ctx.settings), symbol)
  useGroupSync(api, ctx)
  useShowRange(ctx)

  return (
    <>
      <div ref={host} className="kc-live-chart" />
      {(edits.text || edits.table) && (
        <div className="kc-drawing-edits">
          {edits.text && (
            <DrawingTextEdit
              key={edits.text.id}
              at={edits.text.at}
              initial={edits.text.before}
              hint={textHint(edits.text.kind)}
              onEnd={edits.endText}
            />
          )}
          {edits.table && (
            <DrawingTableEdit
              key={`${edits.table.id}:${edits.table.cell.join(',')}`}
              edit={edits.table}
              onEnd={edits.endTable}
              onMove={edits.moveTable}
              onOp={edits.opTable}
            />
          )}
        </div>
      )}
      {armed?.kind === 'image' && (
        <DrawingImageDialog budget={edits.imageRoom} onConfirm={edits.addImage} onClose={onToolDone} />
      )}
      <TradeOverlay api={api} ctx={ctx} symbol={symbol} />
      <TradePlus api={api} ctx={ctx} />
    </>
  )
}

/**
 * 回放时这张图的「现在」是回放时刻，不是真实时钟：十字线时间标签下面的「5 天 8 小时前」以它为基准（回放里写「3 年前」就错了）。
 * 回放时刻随墙上时间一步步走（replayTime），所以交给引擎一个函数，每帧现算，不在这里按秒刷新。没在回放（或不跟这段回放）时还给墙上时间。
 */
function useReplayClock(api: ChartApi | null, id: string) {
  const replay = useReplay()
  const mine = replayFollows(replay, id) ? replay : null
  useEffect(() => {
    api?.setNow(mine ? () => replayTime(mine, Date.now()) : null)
  }, [api, mine])
}

/**
 * 回放的蓝色竖线与剪刀（replay-line.ts）：选起点时线跟着鼠标、点一根 K 线就从那里开始；回放开着时起点那一根上有一条线
 * （跟着回放走的图都有）。
 */
function useReplayLine(api: ChartApi | null, ctx: PanelContext) {
  const host = usePanelHost()
  const mode = useReplayMode()
  const replay = useReplay()
  const id = ctx.instance.id
  const picking = mode?.owner === id && mode.pick
  const start = replayFollows(replay, id) ? replay.start : null
  const line = useRef<ReplayLine | null>(null)
  const pick = useEffectEvent((time: number) => beginReplay(ctx, host, time))
  useEffect(() => {
    if (!api) return
    const color = () => token('--signal-blue', '#4fa3ff')
    const primitive = replayLine(color, () => scissorsCursor(color()))
    line.current = primitive
    const detach = api.attachPrimitive(primitive)
    const stop = api.subscribeCrosshair((event) => {
      if (!event.external) primitive.hover(event.index)
    })
    return () => {
      stop()
      detach()
      line.current = null
    }
  }, [api])
  useEffect(() => {
    line.current?.set({ start, picking })
  }, [api, start, picking])
  useEffect(() => {
    if (!api || !picking) return
    return api.subscribeClick((event) => {
      if (event.time !== null) pick(event.time)
    })
  }, [api, picking])
}

/**
 * 双击主图的 K 线（线类图是那条线）或现价线打开设置，落在「样式」页（settings-hit.ts）。双击在可画层上（告警线、交易线）、
 * 副图里、K 线之外的空白处都不开。现价线没画出来（设置里关了）时不算。
 */
function useSettingsOnDoubleClick(api: ChartApi | null, ctx: PanelContext) {
  const open = useEffectEvent((chart: ChartApi, event: ChartMouseEvent) => {
    const main = chart.panes()[0]
    if (event.hovered !== null || event.price === null || !main || event.pane !== main.id) return
    const { settings, openSettings } = ctx
    const y = event.y - main.top
    const above = chart.coordinateToPrice(y - HIT_PIXELS, main.id)
    const below = chart.coordinateToPrice(y + HIT_PIXELS, main.id)
    if (above === null || below === null) return
    const tolerance = Math.abs(above - below) / 2
    const lastBar = chart.mainSeries().bars().at(-1)
    const lastLine = lastPriceShown(settings).line
    if (
      (event.bar && hitsBar(event.bar, event.price, chart.options().seriesType, tolerance)) ||
      (lastLine && lastBar && hitsLastPriceLine(event.price, lastBar.close, tolerance))
    )
      openSettings('style')
  })
  useEffect(() => {
    if (!api) return
    return api.subscribeDblClick((event) => open(api, event))
  }, [api])
}

/** 图上的告警线（alert-lines.ts）：跟着这个品种的告警与「设置 › 告警」走；拖着松手存新价，双击打开编辑窗。 */
function useAlertLines(api: ChartApi | null, symbol: string, openDialog: PanelContext['openDialog']) {
  const host = usePanelHost()
  const alerts = useSelector(host.store, (state) => state.prefs.alerts.alerts)
  const prefs = useSelector(host.store, (state) => state.prefs.alertPrefs)
  const theme = useThemeRevision()
  const lines = useRef(new Map<string, AlertLine>())
  const mine = alerts.filter((alert) => alert.symbol === symbol && (!prefs.onlyActive || alert.status === 'active'))
  // 线只在告警的价、条件、状态、颜色变了（或换了图、换了主题）时重画；画的时候读最新的告警与回调。
  const signature = `${theme}|${prefs.lineColor}|${mine.map((alert) => `${alert.id}:${alert.price}:${alert.upper}:${alert.condition}:${alert.status}`).join(',')}`
  const sync = useEffectEvent((chart: ChartApi) => {
    const colors = {
      active: prefs.lineColor ?? token('--signal-amber', '#ffc03a'),
      inactive: token('--ink-300', '#8f887a'),
    }
    syncAlertLines(lines.current, mine, chart, colors, (id, price, edge) => {
      const result = host.alertAction({ type: 'edit', id, patch: edge === 'upper' ? { upper: price } : { price } })
      if (result.ok) return
      // 没存上（例：已经过了到期时间、上沿拖到了下沿下面）：线放回告警原来的价，打开编辑窗，在那里能看到为什么、改了再存。
      const alert = host.store.get().prefs.alerts.alerts.find((item) => item.id === id)
      const back = edge === 'upper' ? alert?.upper : alert?.price
      if (back != null) lines.current.get(alertLineKey(id, edge))?.line.applyOptions({ price: back })
      openDialog(edge === 'upper' ? { type: 'alert', id } : { type: 'alert', id, price })
    })
  })
  useEffect(() => {
    if (api) sync(api)
  }, [api, signature])
  useEffect(() => {
    if (!api) return
    return api.subscribeDblClick((event) => {
      const id = alertOfLine(event.hovered)
      if (id) openDialog({ type: 'alert', id })
    })
  }, [api, openDialog])
  // 图表一起拆掉时线不用一条条摘（引擎已经没了），只退订。
  useEffect(
    () => () => {
      for (const entry of lines.current.values()) entry.stop()
      lines.current.clear()
    },
    [api],
  )
}

/** 导出的文件名（截图、导出数据共用）：品种、周期、导出的时刻。 */
const exportName = (ctx: PanelContext, extension: string) =>
  `${(ctx.instance.symbol ?? 'chart').replace(/[@/]/g, '_')}-${String(ctx.settings.timeframe)}-${formatFileStamp(Date.now())}.${extension}`

/** 截图照 TradingView：整张图（含坐标轴与十字线层）存成 PNG。 */
export function saveScreenshot(ctx: PanelContext) {
  const chart = liveCharts.get(ctx.instance.id)
  if (!chart) return
  const link = document.createElement('a')
  link.href = chart.screenshot().toDataURL('image/png')
  link.download = exportName(ctx, 'png')
  link.click()
}

/** 截图菜单的「复制图片」（照 TradingView 的 Copy image）：同一张 PNG 写进剪贴板，成没成都在图上提示一句。 */
export function copyScreenshot(ctx: PanelContext) {
  const chart = liveCharts.get(ctx.instance.id)
  if (!chart) return
  const id = ctx.instance.id
  chart.screenshot().toBlob((blob) => {
    if (!blob) return setViewNote(id, t`图片没复制：截图生成失败`)
    void copyImage(blob).then((result) => setViewNote(id, result.ok ? t`图片已复制到剪贴板` : result.message))
  }, 'image/png')
}

/**
 * 导出图表数据照 TradingView 的 Export chart data（格式见 chart-data-csv.ts）：图上已载入的全部柱（不只是看得见的），
 * 加上图上看得见的各指标；没有载入的柱什么也不导。
 */
export function exportChartData(ctx: PanelContext) {
  const chart = liveCharts.get(ctx.instance.id)
  const bars = chart?.mainSeries().bars()
  if (!chart || !bars?.length) return
  const layers = ctx.instance.config.layers
  const studies = chart.studyData().flatMap((data) => {
    const layer = layers.find((item) => item.id === data.id)
    const def = layer && layerDef(layer)
    return def ? [{ label: studyLabel(def, layer.params), precision: data.precision, plots: data.plots }] : []
  })
  const { precision, timeZone } = chart.options()
  downloadText(
    chartCsv({ bars, precision: precision ?? inferPrecision(bars), timeZone, studies }),
    exportName(ctx, 'csv'),
  )
}
