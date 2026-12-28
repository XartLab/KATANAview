// SPDX-License-Identifier: AGPL-3.0-only
import { labelInk } from '../../../styles/legible-ink'
import { currentRendering } from '../../../styles/appearance'
import {
  barTimeParts,
  inferPrecision,
  previousDayClose,
  type Adjust,
  type Bar,
  type BarTimeParts,
  type ButtonsMode,
  type ChartApi,
  type ChartOptions,
  type Datafeed,
  type DeepPartial,
  type SeriesApi,
  type StudyReadout,
  type WheelMode,
} from '@katanaview/chart'
import { frameMs } from '@katanaview/market/frames'
import type { DisplayZone } from '../../../time/zone'
import { bidAskShown, highLowColor, highLowShown, studyLabelsShown } from '../appearance/axis-values'
import { canvasOptions, colorOrNull, withOpacity } from '../appearance/canvas-appearance'
import type { CompareView } from '../appearance/compare'
import { token } from '../appearance/css-token'
import { priceScaleOptions } from '../appearance/price-scale'
import { lastPriceShown, prevCloseShown, styleOptions, symbolLabelParts } from '../appearance/style-appearance'
import { timeFormatOptions } from '../appearance/time-axis'
import { chartLocalization } from '../chart-labels'
import { legendRest } from '../hud/legend-rest'
import { volume24h, type Volume24h } from '../hud/volume-24h'
import {
  axisPrecision,
  crosshairOptions,
  effectiveChartType,
  footprintOptions,
  orderFlowOptions,
  tpoOptions,
  type PriceGrid,
} from '../shared'
import { isDaily } from '../timeframe/go-to-date'
import type { ChartStatus } from '../trade/trade-feed'
import { isNativeSeries } from './live-chart-queries'

const buttonsMode = (value: unknown): ButtonsMode => (value === 'always' || value === 'hidden' ? value : 'hover')

const wheelMode = (value: unknown): WheelMode => (value === 'scroll' || value === 'zoomXY' ? value : 'zoom')

const pick = (value: unknown, fallback: string) => (typeof value === 'string' && value.trim() ? value : fallback)

/**
 * 面板设置 → 引擎选项。涨跌色留空时用主题色（--pnl-up、--pnl-down，跟着「设置 › 外观 › 涨跌颜色」走）。title 是品种水印要写的字（品种与周期），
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
  limitBoard = false,
  adjusted = false,
): DeepPartial<ChartOptions> {
  const up = token('--pnl-up', '#5bd36b')
  const down = token('--pnl-down', '#ff5a5a')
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
  // 设置 › 渲染：帧率上限、文字缩放与对齐（调用方订阅了 useThemeRevision，改了会重新套）。
  const rendering = currentRendering()
  return {
    localization: chartLocalization(),
    seriesType: isNativeSeries(chartType) ? chartType : 'candles',
    precision: axisPrecision(settings, grid),
    colors: {
      background: pick(settings.background, token('--kc-surface', '#141311')),
      text: token('--ink-300', '#8f887a'),
      textMuted: token('--ink-300', '#8f887a'),
      crosshairLabel: token('--kc-chart-label', '#26231e'),
      crosshairLabelText: labelInk(
        globalThis.document?.documentElement,
        token('--ink-100', '#ede6d6'),
        token('--kc-surface', '#141311'),
        token('--kc-chart-label', '#26231e'),
      ),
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
      fillBuy: token('--bid', '#3c86d8'),
      fillSell: token('--ask', '#e85a12'),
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
    maxFps: rendering.frameCap,
    snapText: rendering.snapText,
    grid: (['both', 'horizontal', 'vertical', 'none'] as const).find((mode) => mode === settings.grid) ?? 'none',
    gridStyle: canvas.gridStyle,
    gridStep: canvas.gridStep,
    gridBars: canvas.gridBars,
    axisBorders: canvas.axisBorders,
    lineWidth: style.lineWidth,
    lineOpacity: style.lineOpacity,
    candleDirection: style.candleDirection,
    limitBoard,
    limitTolerance: adjusted ? 0.02 : 0.01,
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

export function readLegend(
  api: ChartApi,
  index: number | null,
  compares: ReadonlyMap<string, CompareEntry>,
): LegendValues | null {
  const bars = api.mainSeries().bars()
  // 不悬停时读最新一根；分时看往日时读那几天的最后一根（legend-rest.ts）。
  const rest = index === null ? legendRest(api) : null
  const at = index ?? (rest !== null && rest < bars.length ? rest : bars.length - 1)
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
    latest: index === null && rest === null,
    volume24h: index === null && rest === null ? volume24h(bars, api.options().intervalMs) : null,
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

export type CompareEntry = { key: string; series: SeriesApi; detach: (() => void) | null }

/** 把数据接到图上，返回断开函数；状态经 onStatus 报。 */
export type ChartConnect = (chart: ChartApi, onStatus: (status: ChartStatus) => void) => () => void
