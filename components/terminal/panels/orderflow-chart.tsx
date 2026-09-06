'use client'

// PanelType: 'orderflowchart'
// PANEL_META 建议: orderflowchart: { label: '订单流图', icon: 'blur_linear', w: 8, h: 22, minW: 5, minH: 12 }
// COMMAND_PANELS 建议: OFC: 'orderflowchart'
// 分类: 行情
// quote-bound —— 自研单 canvas 订单流图(clean-room 概念对标 kline-orderbook-chart 商业引擎):
// 订单簿热力背景 + 足迹格(bid|ask/delta) + K线描边 + POC/VWAP/现价线 + 大单气泡 + 十字光标。
// 数据源分层：fixture/replay 走 kd-feed lanes；支持的实时标的走真实逐笔流，拒绝混用。
// 交互:滚轮缩放 bar 宽 / 拖拽平移 / 双击复位。

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { type Quote } from '@/lib/market-data'
import { inferTick, type OrderBook, type TradePrint } from '@/lib/orderflow-data'
import { resolveFootprintTick, useExchangeTick } from '@/lib/exchange-tick'
import {
  subscribeFeedStatus,
  subscribeLane,
  subscribeOrderflowSummary,
  type FootprintFrame,
  type LiquidityFrame,
  type QuoteFrame,
  type TapeFrame,
} from '@/lib/kd-feed'
import {
  aggregateTradesToFootprintBars,
  getOrderflowTradeSnapshot,
  hasOrderflowAdapter,
  subscribeOrderflowTrades,
  summarizeRealTrades,
  useOrderflowTrades,
} from '@/lib/orderflow-live'
import {
  getHistoricalReplayState,
  replayWindowCandles,
  replayWindowFootprintBars,
  subscribeHistoricalReplay,
} from '@/lib/historical-replay'
import { PanelShell } from '../panel-shell'
import { OrderflowSettingsDialog } from './orderflow-settings-dialog'
import { ChartSettingsDialog, useChartAppearance } from './chart-settings-dialog'
import { chartAppearanceOptions, chartAppearanceTheme, type ChartAppearanceSettings } from '@/lib/chart-appearance-settings'
import { OrderflowChartEngine, type ChartType, type ClusterSearchRule, type OfcOptions, type TelemetrySink } from '@katana/ofc'
import { clearRendererStats, reportRendererStats } from '@/lib/perfTelemetry'
import { INTERACTION_TOKENS } from '@/lib/interactionTokens'
import styles from './orderflow-chart.module.css'
import type { PanelSpec } from '@/lib/panel-spec'
import {
  CHART_TYPE_LABELS,
  CLUSTER_KINDS,
  CLUSTER_KIND_LABELS,
  clusterScalingOption,
  depthUnitFromSymbol,
  clusterSearchRulesFromSettings,
  heatmapVisibilityToAlphaMax,
  imbalanceMaxAgeOption,
  imbalanceRatioOption,
  ORDERFLOW_CHART_FIELD_SPECS,
  readOrderflowChartSettings,
  statsRowsFromSettings,
} from '@/lib/orderflow-chart-settings'
import {
  parseDrawings,
  readDrawingsFromString,
  serializeDrawings,
  type Drawing,
  type DrawingType,
} from '@/lib/drawing-model'
import { downloadDrawingsJson, DrawingsToolbar } from '../drawing-toolbar'

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

/** interactionTokens → @katana/ofc OfcOptions 的纯映射——本仓的"手感"唯一真源仍是
 *  interactionTokens,引擎包本身不认识这个概念,所以构造引擎时把 token 现值铺进
 *  options 覆盖包的出厂默认（两者数值目前逐字段相同,迁移前后行为不变）。 */
function ofcOptionsFromTokens(): Partial<OfcOptions> {
  return {
    barWidthMin: INTERACTION_TOKENS.density.barWidthMin,
    barWidthMax: INTERACTION_TOKENS.density.barWidthMax,
    barWidthDefault: INTERACTION_TOKENS.density.barWidthDefault,
    axisWidth: INTERACTION_TOKENS.density.axisWidth,
    axisHeight: INTERACTION_TOKENS.density.axisHeight,
    footprintTextMinBarWidth: INTERACTION_TOKENS.typography.footprintTextMinBarWidth,
    maxTickBubbles: INTERACTION_TOKENS.visibility.maxTickBubbles,
    bubbleMinSize: INTERACTION_TOKENS.visibility.largeTradeMinNotional,
    bubblesPerBar: INTERACTION_TOKENS.visibility.maxBubblesPerBar,
    // 热图色系/可见度/标量/大单标数由面板设置（readOrderflowChartSettings）经 setOptions 下发，
    // 不在此处硬编码——出厂即引擎默认 viridis（PRD orderbook-heatmap.md §3）。
    telemetryLabel: 'orderflowchart',
    emptyText: '等待 kd-feed footprint lane…',
  }
}

/** 面板底部快捷键提示。单行显示、溢出省略，全文走 title —— 见 .hint 的 nowrap/ellipsis。 */
const HINT_TEXT =
  '滚轮缩放 · 拖拽平移 · 双击复位 · 悬停查看足迹/挂单 · 1–7 切换 Bid×Ask / Δ / Δc / Vol / Table / Trades / Time · Tick·Heat 逐 snapshot 深度列 · 点 STATISTIC 折叠统计行'

/** 转发到宿主既有 lib/perfTelemetry.ts 的遥测适配器——OrderflowDebugPanel 继续展示真实数字 */
const ofcTelemetry: TelemetrySink = {
  report: reportRendererStats,
  clear: clearRendererStats,
}

/**
 * 实时逐笔状态徽章。整块面板不再订阅逐笔流之后，status / source / error 这三个标量
 * 由这个叶子自己订阅 —— 每条成交只重渲染这一个 <span>。
 */
function LiveTradeStatus({ symbol }: { symbol: string }) {
  const live = useOrderflowTrades(symbol)
  return (
    <span title={live.error?.message}>
      {live.status} · REAL {live.source} · SEQ <FeedSeqValue />
    </span>
  )
}

/** 「有适配器但一笔都没来」的提示，同样自订阅，不把逐笔数组带进父组件。 */
function NoRealDataHint({ symbol, className }: { symbol: string; className: string }) {
  const live = useOrderflowTrades(symbol)
  if (live.trades.length > 0) return null
  return (
    <div className={className} role="status">
      NO REAL DATA — {live.status}
      {live.error ? ` · ${live.error.message}` : ''}
    </div>
  )
}

/**
 * kd-feed seq 徽章（视觉落地 HP2.b）。
 * seq 以 2Hz 跳动，以前它住在 OrderflowChartPanel 的 state 里，
 * 于是整块订单流面板（含引擎 props 与设置抽屉）每秒重渲染 2 次。
 * 现在订阅下沉到这个只输出一个数字的子组件。
 */
function FeedSeqValue() {
  const [seq, setSeq] = useState(0)
  useEffect(() => subscribeFeedStatus((s) => setSeq(s.seq)), [])
  return <>{seq}</>
}

export function OrderflowChartPanel({
  quote,
  onClose,
  config,
  onConfigChange,
}: {
  quote: Quote
  onClose?: () => void
  /** 大单气泡阈值 / 每 bar 气泡上限（issue #8），走 PanelInstance.config 随工作区持久化；
   *  未传入时按 interactionTokens 出厂默认处理。 */
  config?: Record<string, unknown>
  onConfigChange?: (next: Record<string, unknown>) => void
}) {
  // 纯符号推导，不订阅数据流。以前这里是 useOrderflowTrades(quote.symbol)（useSyncExternalStore），
  // Binance @trade 每一条逐笔成交都会换新 state 对象并 notify，于是整块面板每秒重渲染几十到上百次，
  // 而 render 里真正用到的只有 status / source / error 三个低频标量。
  const realOrderflow = hasOrderflowAdapter(quote.symbol)
  // CERE-328：交易所 tick（/api/exchange-info）优先，取不到回落 inferTick 启发式；
  // 设置里的 Tick（0 = 自动）折算成引擎的 (baseTick, grouping)
  const exchangeTick = useExchangeTick(quote.symbol)
  const baseTick = exchangeTick?.tickSize ?? inferTick(quote.price)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const engineRef = useRef<OrderflowChartEngine | null>(null)
  const barTimeRef = useRef(0)
  const realTradeIdsRef = useRef(new Set<number>())
  const realTradeSymbolRef = useRef('')
  const [ready, setReady] = useState(false)

  // Phase 3.2 历史回放：全局会话与本面板 quote.symbol 匹配时，回放窗口数据覆盖实时/fixture 流
  // （两套时钟不混——回放只喂 setBars，kd-feed 订阅与真实成交 effect 都在 replayActive 时停用）。
  const replayState = useSyncExternalStore(subscribeHistoricalReplay, getHistoricalReplayState)
  const replayActive =
    (replayState.status === 'ready' || replayState.status === 'playing') &&
    replayState.symbol === quote.symbol

  // 设置齿轮 → CERE-340 四 tab 对话框（General / Detection / Display / Signals；改动即时 updateSettings，Save 只关窗）。
  // 扁平 FieldSpecForm 抽屉已由对话框取代——schema 仍是 ORDERFLOW_CHART_FIELD_SPECS，tab 归属见 settingsTabOf。
  const settings = readOrderflowChartSettings(config)
  const [settingsOpen, setSettingsOpen] = useState(false)
  // CERE-341 Chart Settings（图表外观，整图共用，localStorage `chart_appearance_settings`）→ 调色板齿轮开七 tab 对话框；
  // 主题色（up / down / bg / grid / text / crosshair / wick · border）叠在终端主题 CSS 变量之上，其余走 setOptions
  const appearance = useChartAppearance()
  const [chartSettingsOpen, setChartSettingsOpen] = useState(false)
  const appearanceRef = useRef<ChartAppearanceSettings>(appearance)
  const applyThemeRef = useRef<(() => void) | null>(null)
  const watermarkText = `${quote.symbol} · ${replayActive ? replayState.interval : '1m'}`

  function updateSettings(patch: Record<string, boolean | string | number>) {
    onConfigChange?.({ ...(config ?? {}), ...patch })
  }
  // 引擎键盘快捷键 1-4 切换 Cluster 模式（PRD footprint-panel.md §2.1）→ 回写 config；
  // 回调在引擎生命周期 effect 里只接一次，经 ref 读最新的 config 闭包
  const updateSettingsRef = useRef(updateSettings)
  useEffect(() => {
    updateSettingsRef.current = updateSettings
  })
  // CERE-342：kd-feed liquidity 帧在 Tick · Heatmap 下逐帧落一列（pushBookSnapshot），footprint 下仍按 bar 累积均值；
  // 订阅 effect 不依赖 chartType（切换不重订阅），经 ref 读当前值
  const chartTypeRef = useRef<ChartType>(settings.chartType)
  useEffect(() => {
    chartTypeRef.current = settings.chartType
  }, [settings.chartType])

  // Phase 4.1 绘图：drawings 走 PanelInstance.config（config.drawings = serializeDrawings 的 JSON 串），
  // 随工作区持久化；activeTool 是当前激活的绘图工具（draw-mode）。
  const [drawings, setDrawings] = useState<Drawing[]>(() => readDrawingsFromString(config?.drawings))
  const drawingsRef = useRef(drawings)
  useEffect(() => {
    drawingsRef.current = drawings
  }, [drawings])
  const [activeTool, setActiveTool] = useState<DrawingType | null>(null)
  const activeToolRef = useRef(activeTool)
  useEffect(() => {
    activeToolRef.current = activeTool
  }, [activeTool])

  function commitDrawings(next: Drawing[]) {
    setDrawings(next)
    onConfigChange?.({ ...(config ?? {}), drawings: serializeDrawings(next) })
  }
  const commitDrawingsRef = useRef(commitDrawings)
  useEffect(() => {
    commitDrawingsRef.current = commitDrawings
  })

  // 引擎生命周期
  useEffect(() => {
    const engine = new OrderflowChartEngine(ofcOptionsFromTokens(), ofcTelemetry)
    engineRef.current = engine
    if (canvasRef.current) engine.attach(canvasRef.current)
    // Phase 4.1：恢复持久化绘图 + 接线变更回调（画线/拖手柄 → 落盘；Esc 退出 draw-mode → 同步工具栏）
    engine.setDrawings(drawingsRef.current)
    engine.setOnDrawingsChange((d) => commitDrawingsRef.current(d as Drawing[]))
    engine.setOnDrawModeChange((active) => {
      if (!active) setActiveTool(null)
    })
    engine.setOnClusterKindChange((kind) => updateSettingsRef.current({ clusterKind: kind }))
    queueMicrotask(() => setReady(true))

    const applyTheme = () => {
      const pick: Record<string, string> = {}
      const map: Record<string, string> = {
        up: '--term-up',
        down: '--term-down',
        text: '--term-chart-text',
        grid: '--term-chart-grid',
        bg: '--term-chart-bg',
        accent: '--term-series-accent',
      }
      for (const [k, v] of Object.entries(map)) {
        const val = cssVar(v)
        if (val) pick[k] = val
      }
      // CERE-341：Chart Settings 的颜色压在终端主题之上（Reset 回 RENDERING-SPEC §2 的 TapeDelta 默认，不是回 CSS 变量）
      engine.setTheme({ ...pick, ...chartAppearanceTheme(appearanceRef.current) })
    }
    applyThemeRef.current = applyTheme
    applyTheme()
    window.addEventListener('terminal-theme-change', applyTheme)

    return () => {
      window.removeEventListener('terminal-theme-change', applyTheme)
      applyThemeRef.current = null
      engine.detach()
      engineRef.current = null
      setReady(false)
    }
  }, [])

  // CERE-341 Chart Settings → 引擎：主题色经 applyTheme（与终端主题合成），其余（网格 / 十字光标 / 现价线 / 字号 / 水印 `SYMBOL · TF` /
  // Session levels / delta 着色 / 渐变 / 时区）走 setOptions；对话框改动 → store 通知 → 本 effect 即时下发
  useEffect(() => {
    appearanceRef.current = appearance
    applyThemeRef.current?.()
    engineRef.current?.setOptions(chartAppearanceOptions(appearance, watermarkText))
  }, [appearance, watermarkText])

  // 设置变化 → 立即应用到引擎（issue #8：气泡阈值/每 bar 上限；CERE-346 Large Trades 风格/形状/倍率/窗口/标签/whale；
  // 纯 setOptions 调用，无额外节流）
  useEffect(() => {
    engineRef.current?.setOptions({
      bubbleMinSize: settings.largeTradeMinNotional,
      bubblesPerBar: settings.maxBubblesPerBar,
      bubbleStyle: settings.largeTradeStyle,
      bubbleShape: settings.largeTradeShape,
      bubbleScale: settings.largeTradeBubbleScale / 100,
      bubbleMinNotional: settings.largeTradeNotionalMin,
      bubbleMaxNotional: settings.largeTradeNotionalMax,
      bubbleShowLabels: settings.largeTradeShowLabels,
      bubbleWhaleThreshold: settings.largeTradeWhaleThreshold,
    })
  }, [
    settings.largeTradeMinNotional,
    settings.maxBubblesPerBar,
    settings.largeTradeStyle,
    settings.largeTradeShape,
    settings.largeTradeBubbleScale,
    settings.largeTradeNotionalMin,
    settings.largeTradeNotionalMax,
    settings.largeTradeShowLabels,
    settings.largeTradeWhaleThreshold,
  ])

  // Footprint 面板设置（PRD footprint-panel.md §2.1–§2.4）→ 引擎：Cluster 模式 / 强度缩放 / Naked POC / tick 聚合
  useEffect(() => {
    engineRef.current?.setOptions({
      clusterKind: settings.clusterKind,
      cellShape: settings.cellShape,
      footprintColors: settings.footprintColors,
      colorIntensity: settings.colorIntensity,
      fontSizeKey: settings.fontSize,
      volumeUnit: settings.volumeUnit,
      volumeColoring: settings.volumeColoring,
      clusterScaling: clusterScalingOption(settings.clusterScaling),
      showNakedPoc: settings.showNakedPoc,
      footprintPriceGrouping: resolveFootprintTick(settings.footprintTickSize, baseTick).grouping,
      showHeatmap: settings.showHeatmap,
      // 订单簿热图（CERE-334）：顶栏可见度滑杆 → alphaMax（0 = 整层不画）、八套色带、格子标量、大单标数
      heatmapAlphaMax: heatmapVisibilityToAlphaMax(settings.heatmapVisibility),
      heatmapColorScheme: settings.heatmapColorScheme,
      heatmapLabels: settings.heatmapLabels,
      bigOrderLabelMinNotional: settings.bigOrderLabelMinNotional,
      showDeltaPane: settings.showDeltaPane,
      showCvdPane: settings.showCvdPane,
      showSignals: settings.showSignals,
    })
  }, [
    settings.clusterKind,
    settings.cellShape,
    settings.footprintColors,
    settings.colorIntensity,
    settings.fontSize,
    settings.volumeUnit,
    settings.volumeColoring,
    settings.clusterScaling,
    settings.showNakedPoc,
    settings.footprintTickSize,
    baseTick,
    settings.showHeatmap,
    settings.heatmapVisibility,
    settings.heatmapColorScheme,
    settings.heatmapLabels,
    settings.bigOrderLabelMinNotional,
    settings.showDeltaPane,
    settings.showCvdPane,
    settings.showSignals,
  ])

  // Heatmap 组（CERE-338，PRD orderbook-heatmap.md §3）→ 引擎：Depth Profile（源 / 亮度 / 长度）、Wall Signals（墙阈值）、Magnifier；
  // Magnifier 的 Depth 单位后缀按品种代码剥计价币（BTCUSDT → BTC；股票代码无单位）
  useEffect(() => {
    engineRef.current?.setOptions({
      showDepthProfile: settings.showDepthProfile,
      depthProfileSource: settings.depthProfileSource,
      depthProfileBrightness: settings.depthProfileBrightness,
      depthProfileLength: settings.depthProfileLength,
      showWallSignals: settings.showWallSignals,
      wallMinNotional: settings.wallMinNotional,
      showHeatmapMagnifier: settings.showHeatmapMagnifier,
      heatmapDepthUnit: depthUnitFromSymbol(quote.symbol),
    })
  }, [
    settings.showDepthProfile,
    settings.depthProfileSource,
    settings.depthProfileBrightness,
    settings.depthProfileLength,
    settings.showWallSignals,
    settings.wallMinNotional,
    settings.showHeatmapMagnifier,
    quote.symbol,
  ])

  // CVD 指标设置（cvd-indicator.md v2 / CERE-339）→ 引擎：曲线样式 / 源 / 累计重置 / delta 直方图 / 背离 / reliable 段
  useEffect(() => {
    engineRef.current?.setOptions({
      cvdStyle: settings.cvdStyle,
      cvdSource: settings.cvdSource,
      cvdReset: settings.cvdReset,
      cvdShowDeltaHistogram: settings.cvdShowDeltaHistogram,
      cvdShowDivergence: settings.cvdShowDivergence,
      cvdDivergenceKinds: settings.cvdDivergenceKinds,
      cvdReliableSegments: settings.cvdReliableSegments,
    })
  }, [
    settings.cvdStyle,
    settings.cvdSource,
    settings.cvdReset,
    settings.cvdShowDeltaHistogram,
    settings.cvdShowDivergence,
    settings.cvdDivergenceKinds,
    settings.cvdReliableSegments,
  ])

  // Volume 叠加 / VRVP（CERE-347）→ 引擎：主图底部 20% 量柱 + 右缘量分布
  useEffect(() => {
    engineRef.current?.setOptions({
      showVolumeOverlay: settings.showVolumeOverlay,
      volumeColorMode: settings.volumeColorMode,
      volumeMaPeriod: settings.volumeMaPeriod,
      showVolumeMa: settings.showVolumeMa,
      showClimax: settings.showClimax,
      volumeMinFilter: settings.volumeMinFilter,
      showVolumeProfile: settings.showVolumeProfile,
      vrvpType: settings.vrvpType,
      valueAreaPct: settings.valueAreaPct,
      vrvpRange: settings.vrvpRange,
      showVrvpPocLine: settings.showVrvpPocLine,
      volumeProfileWidth: settings.volumeProfileWidth,
    })
  }, [
    settings.showVolumeOverlay,
    settings.volumeColorMode,
    settings.volumeMaPeriod,
    settings.showVolumeMa,
    settings.showClimax,
    settings.volumeMinFilter,
    settings.showVolumeProfile,
    settings.vrvpType,
    settings.valueAreaPct,
    settings.vrvpRange,
    settings.showVrvpPocLine,
    settings.volumeProfileWidth,
  ])

  // Delta strip（delta-histogram.md §2 / CERE-333）→ 引擎：bars / candles 画法、运行累计 delta 线、累计重置（开关 showDeltaPane 走上面的 Footprint 效果）
  useEffect(() => {
    engineRef.current?.setOptions({
      deltaStripStyle: settings.deltaStripStyle,
      showCumulativeLine: settings.showCumulativeLine,
      cumulativeReset: settings.cumulativeReset,
    })
  }, [settings.deltaStripStyle, settings.showCumulativeLine, settings.cumulativeReset])

  // General 组（CERE-330）→ 引擎：ATAS Color mode / Custom 双色 / Max volume filter / 最小文本宽 / 数字格式
  // （Cluster Scaling 仍走上面的 Footprint 面板 effect：clusterScalingOption）
  useEffect(() => {
    engineRef.current?.setOptions({
      colorMode: settings.colorMode,
      customColors: { up: settings.customColorUp, down: settings.customColorDown },
      maxVolumeFilter: settings.maxVolumeFilter,
      minTextWidth: settings.minTextWidth,
      numberFormat: settings.numberFormat,
    })
  }, [settings.colorMode, settings.customColorUp, settings.customColorDown, settings.maxVolumeFilter, settings.minTextWidth, settings.numberFormat])

  // POC 组（CERE-331）→ 引擎：Marker 四态 / bar 级 Value Area / Session POC·VA + 范围 / developing POC
  //（Naked POC 仍走上面的 Footprint effect；VA 百分比走 VRVP effect 的 valueAreaPct）
  useEffect(() => {
    engineRef.current?.setOptions({
      pocMarker: settings.pocMarker,
      showValueArea: settings.showValueArea,
      sessionValueArea: settings.sessionValueArea,
      sessionValueAreaRange: settings.sessionValueAreaRange,
      developingPoc: settings.developingPoc,
    })
  }, [settings.pocMarker, settings.showValueArea, settings.sessionValueArea, settings.sessionValueAreaRange, settings.developingPoc])

  // 堆叠失衡（CERE-344 / PRD v2 §6）→ 引擎：Detection（Mode / Ratio % → 倍数 / Min Rows / Max Age / ATAS 最小量·最小差·只看堆叠）
  // + Display（Cell Highlights / Stack Bracket / 买卖自定义色，'' = 跟随色板）
  useEffect(() => {
    engineRef.current?.setOptions({
      showImbalance: settings.showImbalance,
      imbalanceMethod: settings.imbalanceMode,
      imbalanceRatio: imbalanceRatioOption(settings.imbalanceRatio),
      stackedImbalanceMinCount: settings.minRowsInStack,
      imbalanceMaxAge: imbalanceMaxAgeOption(settings.imbalanceMaxAge),
      imbalanceMinVolume: settings.imbalanceMinVolume,
      imbalanceMinDifference: settings.imbalanceMinDifference,
      imbalanceOnlyStacked: settings.imbalanceOnlyStacked,
      imbalanceCellHighlights: settings.imbalanceCellHighlights,
      imbalanceStackBracket: settings.imbalanceStackBracket,
      imbalanceBuyColor: settings.imbalanceBuyColor,
      imbalanceSellColor: settings.imbalanceSellColor,
    })
  }, [
    settings.showImbalance,
    settings.imbalanceMode,
    settings.imbalanceRatio,
    settings.minRowsInStack,
    settings.imbalanceMaxAge,
    settings.imbalanceMinVolume,
    settings.imbalanceMinDifference,
    settings.imbalanceOnlyStacked,
    settings.imbalanceCellHighlights,
    settings.imbalanceStackBracket,
    settings.imbalanceBuyColor,
    settings.imbalanceSellColor,
  ])

  // Retest Ray（CERE-335 / PRD v2 §6 Display 层 3 = ATAS Imbalance lines）→ 引擎：射线 / Keep Filled Rays / Origin Box / 已触及线上限 / 线宽 / 线型
  useEffect(() => {
    engineRef.current?.setOptions({
      imbalanceRetestRay: settings.imbalanceRetestRay,
      imbalanceKeepFilledRays: settings.imbalanceKeepFilledRays,
      imbalanceOriginBox: settings.imbalanceOriginBox,
      imbalanceMaxFilledRays: settings.imbalanceMaxFilledRays,
      imbalanceRayLineWidth: settings.imbalanceRayLineWidth,
      imbalanceRayLineStyle: settings.imbalanceRayLineStyle,
    })
  }, [
    settings.imbalanceRetestRay,
    settings.imbalanceKeepFilledRays,
    settings.imbalanceOriginBox,
    settings.imbalanceMaxFilledRays,
    settings.imbalanceRayLineWidth,
    settings.imbalanceRayLineStyle,
  ])

  // 底部统计行（CERE-345）→ 引擎：面板开关 + 勾选行（十二个布尔按 STAT_ROW_KEYS 规范序合成一个字符串键做依赖）
  const statsRowsKey = statsRowsFromSettings(settings).join(',')
  useEffect(() => {
    engineRef.current?.setOptions({ showStatsPane: settings.showStatsPane, statsRows: statsRowsKey ? statsRowsKey.split(',') : [] })
  }, [settings.showStatsPane, statsRowsKey])

  // 两级 tooltip（CERE-336）→ 引擎：bar / cell（Alt 按住态由引擎自己跟踪）
  useEffect(() => {
    engineRef.current?.setOptions({ tooltipMode: settings.tooltipMode })
  }, [settings.tooltipMode])

  // Side profile（CERE-332）→ 引擎：开关 / 锚定 bar / ATAS profile type / 宽度 %（绘图区随之缩窄）
  useEffect(() => {
    engineRef.current?.setOptions({
      showProfile: settings.showProfile,
      profileBar: settings.profileBar,
      profileType: settings.profileType,
      profileWidthPct: settings.profileWidthPct,
    })
  }, [settings.showProfile, settings.profileBar, settings.profileType, settings.profileWidthPct])

  // 信号标签（CERE-337）→ 引擎：六种渲染开关 + Cluster Search 规则（五槽 × 10 键合成一个 JSON 键做依赖；
  // 总开关 showSignals 仍走上面的 Footprint effect）
  const clusterSearchKey = JSON.stringify(clusterSearchRulesFromSettings(settings))
  useEffect(() => {
    engineRef.current?.setOptions({
      signalMarkers: { abs: settings.signalAbs, imb: settings.signalImb, div: settings.signalDiv, exh: settings.signalExh, ua: settings.signalUa, hvn: settings.signalHvn },
      clusterSearchRules: JSON.parse(clusterSearchKey) as ClusterSearchRule[],
    })
  }, [settings.signalAbs, settings.signalImb, settings.signalDiv, settings.signalExh, settings.signalUa, settings.signalHvn, clusterSearchKey])

  // Tick Heatmap 组（CERE-342）→ 引擎：主图类型 candle / footprint / tickHeatmap + 列宽 / 行高 / tick 聚合（切换保留数据、指标子面板与绘图）
  useEffect(() => {
    engineRef.current?.setOptions({
      chartType: settings.chartType,
      tickColumnWidth: settings.tickColumnWidth,
      tickRowHeight: settings.tickRowHeight,
      tickPriceGrouping: settings.tickPriceGrouping,
    })
  }, [settings.chartType, settings.tickColumnWidth, settings.tickRowHeight, settings.tickPriceGrouping])

  // Phase 4.1：工具切换 → 引擎 enter/exit draw-mode
  useEffect(() => {
    const engine = engineRef.current
    if (!engine || !ready) return
    if (activeTool) engine.startDrawing(activeTool)
    else engine.cancelDrawing()
  }, [activeTool, ready])

  // Phase 4.1：宿主侧绘图变更（导入/清除）→ 全量喂回引擎；引擎内部画图会经
  // onDrawingsChange 回写宿主，setDrawings 不触发该回调，因此不会形成循环。
  useEffect(() => {
    const engine = engineRef.current
    if (!engine || !ready) return
    engine.setDrawings(drawings)
  }, [drawings, ready])

  // kd-feed 订阅（仅 fixture/replay；真实交易源不会再混入 kd-feed）
  useEffect(() => {
    const engine = engineRef.current
    if (!engine || !ready) return
    const tick = baseTick
    const unsubs: Array<() => void> = []

    if (!realOrderflow && !replayActive) {
      // CERE-342：Tick · Heatmap 的 snapshot 列不随 setBars 裁剪，品种 / tick 切换时手动清空（footprint 的按 bar 列仍由引擎按 alive 集裁）
      if (chartTypeRef.current === 'tickHeatmap') engine.clearHeatmap()
      unsubs.push(
        subscribeLane(quote.symbol, 'footprint', (frame) => {
          const f = frame as FootprintFrame
          if (!f.bars.length) return
          barTimeRef.current = f.bars[f.bars.length - 1].time
          engine.setBars(f.bars, tick)
        }),
        subscribeLane(quote.symbol, 'liquidity', (frame) => {
          const f = frame as LiquidityFrame
          // Tick · Heatmap：每帧簿快照一列（tick-by-tick）；footprint：按当前 bar 累积均值
          if (chartTypeRef.current === 'tickHeatmap') engine.pushBookSnapshot(f.book as OrderBook)
          else if (barTimeRef.current) engine.pushBookSample(f.book as OrderBook, barTimeRef.current)
        }),
        subscribeLane(quote.symbol, 'tape', (frame) => {
          const f = frame as TapeFrame
          if (barTimeRef.current && f.prints.length) {
            engine.pushPrints(f.prints as TradePrint[], barTimeRef.current)
          }
        }),
        subscribeLane(quote.symbol, 'quote', (frame) => {
          engine.setLast((frame as QuoteFrame).price)
        }),
        subscribeOrderflowSummary(quote.symbol, (s) => {
          engine.setVwap(s.vwap)
        }),
      )
    }

    return () => unsubs.forEach((u) => u())
  }, [ready, realOrderflow, replayActive, quote.symbol, baseTick])

  // 实时逐笔 → 引擎。这条路径以前挂在 render 上（依赖 liveTrades.trades），
  // 于是每条成交都要：整块面板重渲染 + 重跑 240 笔的 aggregateTradesToFootprintBars
  // + summarizeRealTrades + 两次 240 元素遍历 + engine.setBars（清 12 个缓存 + 整图重绘）。
  // 现在与 fixture 那套对齐：命令式订阅直连引擎，逐笔数组不进组件树。
  // 再叠一层 rAF 合帧 —— 引擎本来就按 rAF 出帧，一帧内重复聚合是纯浪费；
  // BTCUSDT 活跃时段每秒上百条消息会被压到最多每帧一次。
  useEffect(() => {
    const engine = engineRef.current
    if (!engine || !ready || !realOrderflow || replayActive) return
    if (realTradeSymbolRef.current !== quote.symbol) {
      realTradeSymbolRef.current = quote.symbol
      realTradeIdsRef.current.clear()
    }

    const tick = baseTick
    let frame = 0
    const feed = () => {
      frame = 0
      const trades = getOrderflowTradeSnapshot(quote.symbol).trades
      const bars = aggregateTradesToFootprintBars(trades, tick, Date.now(), 48)
      const realSummary = summarizeRealTrades(trades)
      barTimeRef.current = bars.length ? bars[bars.length - 1].time : 0
      engine.setBars(bars, tick)
      engine.setLast(trades.length ? trades[0].price : 0)
      engine.setVwap(realSummary?.vwap ?? 0)

      const freshPrints = trades.filter((trade: TradePrint) => !realTradeIdsRef.current.has(trade.id))
      for (const trade of trades) realTradeIdsRef.current.add(trade.id)
      if (freshPrints.length && barTimeRef.current) {
        engine.pushPrints(freshPrints, barTimeRef.current)
      }
    }
    const schedule = () => {
      if (frame) return
      frame = requestAnimationFrame(feed)
    }

    feed()
    const unsub = subscribeOrderflowTrades(quote.symbol, schedule)
    return () => {
      if (frame) cancelAnimationFrame(frame)
      unsub()
    }
  }, [ready, realOrderflow, replayActive, quote.symbol, baseTick])

  // 历史回放：会话游标/窗口变化 → 整窗足迹重喂引擎（aggTrades 聚合，或空档位 klines 回退）。
  // setVwap(0) 清掉实时 VWAP 线——历史回放没有实时聚合，不留残留。
  useEffect(() => {
    const engine = engineRef.current
    if (!engine || !ready || !replayActive) return
    const tick = baseTick
    const bars = replayWindowFootprintBars(replayState, tick)
    if (!bars.length) return
    barTimeRef.current = bars[bars.length - 1].time
    engine.setBars(bars, tick)
    const last = replayWindowCandles(replayState)
    engine.setLast(last.length ? last[last.length - 1].close : 0)
    engine.setVwap(0)
    // replayState 对象引用在每次会话 notify 时更换——等价于依赖 sequence，但满足 exhaustive-deps
  }, [ready, replayActive, replayState, quote.symbol, baseTick])

  return (
    <PanelShell
      icon="blur_linear"
      title={`订单流图 · ${quote.symbol}`}
      hint="OFC"
      onClose={onClose}
      bodyClassName={styles.body}
      toolbar={
        <>
          {/* PRD footprint-panel.md §2.1：工具栏 Cluster Mode 按钮（快捷键 1-4 在引擎里处理，悬停画布时生效）；
              CERE-342 chart-type 菜单：七种 Footprint 簇 → 分隔线 → Candle / Tick · Heatmap，点簇按钮即回到 footprint */}
          <div className={`drawing-toolbar no-drag ${styles.clusterBar}`} role="radiogroup" aria-label="Chart type">
            {CLUSTER_KINDS.map((kind) => {
              const meta = CLUSTER_KIND_LABELS[kind]
              const active = settings.chartType === 'footprint' && settings.clusterKind === kind
              return (
                <button
                  key={kind}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={`drawing-toolbar-btn ${styles.clusterBtn}${active ? ' is-active' : ''}`}
                  title={`${meta.label} (${meta.key})`}
                  onClick={() => updateSettings({ chartType: 'footprint', clusterKind: kind })}
                >
                  {meta.short}
                </button>
              )
            })}
            <span className="drawing-toolbar-divider" aria-hidden="true" />
            {(['candle', 'tickHeatmap'] as const).map((type) => (
              <button
                key={type}
                type="button"
                role="radio"
                aria-checked={settings.chartType === type}
                className={`drawing-toolbar-btn ${styles.clusterBtn}${settings.chartType === type ? ' is-active' : ''}`}
                title={CHART_TYPE_LABELS[type].label}
                onClick={() => updateSettings({ chartType: type })}
              >
                {CHART_TYPE_LABELS[type].short}
              </button>
            ))}
          </div>
          <div className={`drawing-toolbar no-drag ${styles.clusterBar}`} role="radiogroup" aria-label="Cell Shape">
            {(['basic', 'advanced'] as const).map((shape) => (
              <button
                key={shape}
                type="button"
                role="radio"
                aria-checked={settings.cellShape === shape}
                className={`drawing-toolbar-btn ${styles.clusterBtn}${settings.cellShape === shape ? ' is-active' : ''}`}
                title={shape === 'basic' ? 'Cell Shape — Basic（等宽 cluster cell）' : 'Cell Shape — Advanced（变宽 profile 条）'}
                onClick={() => updateSettings({ cellShape: shape })}
              >
                {shape === 'basic' ? 'Basic' : 'Adv'}
              </button>
            ))}
          </div>
          <span className="drawing-toolbar-divider" aria-hidden="true" />
          {/* PRD orderbook-heatmap.md §1：顶栏 Heatmap 可见度滑杆 0–100% → 引擎 heatmapAlphaMax（0 = 关） */}
          <label className={`no-drag ${styles.heatSlider}`} title="Orderbook Heatmap 可见度（0 = 关）">
            <span className={styles.heatSliderLabel}>Heat</span>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={settings.heatmapVisibility}
              aria-label="Heatmap 可见度"
              aria-valuetext={`${settings.heatmapVisibility}%`}
              onChange={(e) => updateSettings({ heatmapVisibility: Number(e.currentTarget.value) })}
            />
            <span className={styles.heatSliderValue} aria-hidden="true">
              {settings.heatmapVisibility}%
            </span>
          </label>
          <DrawingsToolbar
            activeTool={activeTool}
            onSelectTool={setActiveTool}
            onClear={() => commitDrawings([])}
            onExport={() => downloadDrawingsJson(serializeDrawings(drawingsRef.current), quote.symbol)}
            onImportText={(text) => {
              try {
                commitDrawings(parseDrawings(text))
              } catch {
                // 非法绘图 JSON：忽略，保持现有绘图
              }
            }}
          />
        </>
      }
      headerExtra={
        <>
          <span
            className={`${styles.tag} md-typescale-label-small no-drag`}
            role={realOrderflow ? 'status' : undefined}
          >
            {replayActive
              ? `REPLAY · historical · ${replayState.interval} · ${replayState.cursor + 1}/${replayState.candles.length}`
              : realOrderflow
                ? <LiveTradeStatus symbol={quote.symbol} />
                : <>FIXTURE · kd-feed · SEQ <FeedSeqValue /></>}
          </span>
          <button
            type="button"
            className={`panel-settings-btn no-drag${settingsOpen ? ' active' : ''}`}
            aria-label="订单流图设置"
            aria-haspopup="dialog"
            aria-expanded={settingsOpen}
            onClick={() => setSettingsOpen((v) => !v)}
          >
            <md-icon aria-hidden="true">tune</md-icon>
          </button>
          {settingsOpen && (
            <OrderflowSettingsDialog
              schema={ORDERFLOW_CHART_FIELD_SPECS}
              values={settings as unknown as Record<string, boolean | string | number>}
              onChange={updateSettings}
              onClose={() => setSettingsOpen(false)}
            />
          )}
          {/* CERE-341：图表外观（Chart Settings 七 tab，整图共用） */}
          <button
            type="button"
            className={`panel-settings-btn no-drag${chartSettingsOpen ? ' active' : ''}`}
            aria-label="图表外观设置"
            aria-haspopup="dialog"
            aria-expanded={chartSettingsOpen}
            title="Chart Settings：蜡烛 / 背景 / 文字 / 十字光标 / 时间轴 / 价格轴 / 持仓"
            onClick={() => setChartSettingsOpen((v) => !v)}
          >
            <md-icon aria-hidden="true">palette</md-icon>
          </button>
          {chartSettingsOpen && <ChartSettingsDialog onClose={() => setChartSettingsOpen(false)} watermarkText={watermarkText} />}
        </>
      }
    >
      <canvas ref={canvasRef} className={styles.canvas} aria-label={`${quote.symbol} 订单流图`} />
      {realOrderflow && !replayActive && <NoRealDataHint symbol={quote.symbol} className={styles.hint} />}
      {/* 单行 + 省略号（见 .hint）：窄面板下截断而不是折行压住右下角的 lane 徽章；title 保留全文 */}
      <div
        className={`${styles.hint} md-typescale-label-small`}
        aria-hidden="true"
        title={HINT_TEXT}
      >
        {HINT_TEXT}
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const ORDERFLOW_CHART_SPEC: PanelSpec<'orderflowchart'> = {
  type: 'orderflowchart',
  component: OrderflowChartPanel,
  meta: {
    label: '订单流图',
    icon: 'blur_linear',
    w: 8,
    h: 22, // 16→22：主图 + Delta/CVD 子面板（RENDERING-SPEC §5）需要更多纵向空间
    minW: 5,
    minH: 12,
    lane: { tier: 'HOT', transport: 'kd-feed', mode: 'FIXTURE' },
  },
  commands: ['OFC'],
  quoteBound: true,
  multiInstance: true,
  // 非空 settings 数组是 panel-registry.tsx 判断"该面板需要 config/onConfigChange prop"的唯一信号
  // （见 withSettingsProps）；真正渲染走 CERE-340 的四 tab 对话框（orderflow-settings-dialog.tsx），
  // 字段控件仍复用 settings-drawer.tsx 的 FieldRow，schema 就是这份 FieldSpec[]。
  settings: ORDERFLOW_CHART_FIELD_SPECS,
}
