// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react'
import {
  attachDatafeed,
  createChart,
  type ChartApi,
  type FeedStatus,
  type PaneInfo,
  type StudySpec,
  subscribeStudyModules,
} from '@katanaview/chart'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { subscribeScriptOutputs } from '../../analysis/script/study'
import { currentReplay } from '../../connections/sources/replay'
import { useThemeRevision } from '../../styles/appearance'
import { useChartZone } from '../kit/drawing/chart-zone'
import { isAshareRef, symbolCode } from '../kit/symbol/symbol-identity'
import type { PanelContext } from '../kit/types'
import { paneChangeActions, storedPaneLayout } from './appearance/pane-layout'
import { syncAutoScale } from './appearance/price-scale'
import { DrawingImageDialog } from './drawings/DrawingImageDialog'
import { DrawingTableEdit } from './drawings/DrawingTableEdit'
import { DrawingTextEdit } from './drawings/DrawingTextEdit'
import { textHint } from './drawings/drawing-text'
import { useDrawings, type ArmedDrawing } from './drawings/use-drawings'
import { useChartFeatures } from './features'
import { onLegendRest } from './hud/legend-rest'
import { StrategyOverlays } from './indicators/StrategyOverlays'
import { PathFan } from './indicators/PathFan'
import { StrategyFills } from './indicators/StrategyFills'
import { liveCharts } from './live-charts'
import { NewsMarks } from './news/NewsMarks'
import { effectiveChartType, timeframeLabel, type PriceGrid } from './shared'
import { pinLeftEdge, rememberLeftEdge, takeLeftEdge } from './timeframe/go-to'
import { TradeOverlay } from './trade/TradeOverlay'
import { TradePlus } from './trade/TradePlus'
import { ChartClickTrading } from './trade/ChartClickTrading'
import type { ChartStatus } from './trade/trade-feed'
import {
  chartOptions,
  readLegend,
  type ChartConnect,
  type CompareEntry,
  type CompareFeed,
  type LegendValues,
} from './live/live-chart-options'

export {
  chartBarCount,
  chartBarSpanAt,
  chartHitAt,
  chartLastPrice,
  chartMarkAt,
  chartPrecision,
  chartPriceAt,
  chartPricePending,
  chartRegionAt,
  isNativeSeries,
} from './live/live-chart-queries'
export { chartOptions, type ChartConnect, type CompareFeed, type LegendValues } from './live/live-chart-options'
export { copyScreenshot, exportChartData, saveScreenshot } from './live/live-chart-export'

export function LiveChart({
  ctx,
  connect,
  symbol,
  grid,
  replay,
  adjusted,
  studies,
  compares,
  legend,
  legendShift,
  onLegend,
  onStatus,
  onCompareStatus,
  onPanes,
  armed,
  clickPlot,
  onToolDone,
}: {
  ctx: PanelContext
  connect: ChartConnect
  symbol: string
  grid: PriceGrid
  /** 数据源是回放（不是实时行情）。 */
  replay: boolean
  /** 主图的价是复权的（涨跌停价对不上整分，一字板判涨跌的容差放到 2 分）。 */
  adjusted: boolean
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
  clickPlot: HTMLElement | null
  /** 画完一个，工具自己放下了。 */
  onToolDone: () => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const hovered = useRef<number | null>(null)
  /** 图上的比较品种：按比较图层的 id。品种、样式、周期、数据源变了才重接，颜色、坐标轴、显示只改选项。 */
  const series = useRef(new Map<string, CompareEntry>())
  const [api, setApi] = useState<ChartApi | null>(null)
  // 切换周期或复权会复用画布。只有当前连接已写入历史，才允许用画布上的柱计算报告。
  const [readyConnect, setReadyConnect] = useState<ChartConnect | null>(null)
  const id = ctx.instance.id
  // 品种水印写品种与周期（图例里的那两个）；设置里打开了才用。
  const code = symbolCode(symbol)
  const title = `${code}, ${timeframeLabel(ctx)}`
  // 时间轴与十字线的时区：设置 › 时间轴 › 时区（默认跟随菜单 › 设置 › 时区）；全局的变了这里跟着变。
  const zone = useChartZone(ctx, symbol)
  // A 股：一字板（涨停、跌停封死）按上一根收盘算出的涨跌停价判涨跌，别的市场照原来的规则。
  const limitBoard = isAshareRef(symbol)

  useEffect(() => {
    const chart = createChart(
      host.current!,
      chartOptions(ctx.settings, grid, replay, title, code, zone, limitBoard, adjusted, host.current!),
    )
    liveCharts.set(id, chart)
    setApi(chart)
    return () => {
      liveCharts.delete(id)
      chart.remove()
    }
    // 引擎只建一次；设置变化走下面的 applyOptions。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  // 换主题（#370）：颜色是从 CSS 变量读出来交给引擎的，变量变了重读一遍、applyOptions；引擎与画布元素不重建。
  const themeRevision = useThemeRevision()
  // 界面语言：切了要重新 applyOptions（localization 随 chartOptions 一起给），图上的文字才跟着换。
  const { i18n } = useLingui()
  useEffect(() => {
    if (!api) return
    api.applyOptions(chartOptions(ctx.settings, grid, replay, title, code, zone, limitBoard, adjusted, host.current!))
    // 价格精度、时区这些设置会改读数怎么写，光标不动也要重读一遍，图例和数据窗口才不留着旧的写法。
    onLegend(readLegend(api, hovered.current, series.current))
  }, [api, ctx.settings, grid, replay, title, code, zone, limitBoard, adjusted, onLegend, themeRevision, i18n.locale])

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
  useLayoutEffect(() => {
    latest.current = ctx
  })
  useEffect(() => {
    if (!api) return
    // 线类图最新一点的脉冲只在实时行情连着时出现，断线或历史数据时不跳。
    let pinTo = takeLeftEdge(id, symbol)
    let active = true
    const detach = connect(api, (status) => {
      if (!active) return
      setReadyConnect(() => (status.state === 'ready' ? connect : null))
      api.applyOptions({ lastPrice: { pulse: status.state === 'ready' && status.live } })
      onStatus(status)
      if (pinTo !== null && status.state === 'ready') {
        void pinLeftEdge(id, pinTo)
        pinTo = null
      }
    })
    return () => {
      active = false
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

  // 跟着时钟走的指标（量比的盘中折算）到了整分引擎自己重算：图例跟着重读，不然值和「折算中 · 已过 N 分钟」停在旧时刻（#2715 评审）。
  useEffect(() => {
    if (!api) return
    return api.subscribeStudyClock(() => onLegend(readLegend(api, hovered.current, series.current)))
  }, [api, onLegend])

  // 社区指标的算法第一次用到才下载：下完让图重算一次、图例跟着刷新。
  useEffect(() => {
    if (!api) return
    return subscribeStudyModules(() => {
      api.refreshStudies()
      onLegend(readLegend(api, hovered.current, series.current))
    })
  }, [api, onLegend])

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
  useLayoutEffect(() => {
    compareStatus.current = onCompareStatus
  })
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
      const options = {
        color: compare.color,
        priceScaleId: compare.priceScaleId,
        pane: compare.pane,
        visible: !compare.hidden,
      }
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
            offline: 'allow',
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
    const stopRest = onLegendRest(api, () => onLegend(readLegend(api, hovered.current, series.current)))
    const stop = api.subscribeCrosshair((event) => {
      hovered.current = event.index
      onLegend(readLegend(api, event.index, series.current))
    })
    return () => {
      stop()
      stopRest()
    }
  }, [api, onLegend])

  // 在图上手动拖了价格轴（或双击回自动）：设置里的「自动缩放」跟着变，走同一个 panelAction（price-scale.ts）。
  useEffect(() => {
    if (!api) return
    return api.subscribeAutoScale((on) => syncAutoScale(latest.current, on))
  }, [api])

  // 绘图层要先于回放线挂上（都是引擎的可画层，先后决定叠放），所以 useDrawings 留在这里、排在功能钩子前面。
  const edits = useDrawings(api, ctx, symbol, zone, armed, onToolDone)
  useChartFeatures({ api, ctx, symbol, replay, legend, legendShift })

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
      <TradeOverlay api={api} ctx={ctx} symbol={symbol} legend={legend} />
      <NewsMarks api={api} ctx={ctx} symbol={symbol} replay={replay} />
      {readyConnect === connect && <StrategyOverlays api={api} ctx={ctx} symbol={symbol} grid={grid} />}
      <StrategyFills api={api} ctx={ctx} replay={replay} />
      {!replay && <PathFan api={api} ctx={ctx} />}
      <TradePlus api={api} ctx={ctx} />
      {api && clickPlot && readyConnect === connect && (
        <ChartClickTrading api={api} ctx={ctx} plot={clickPlot} grid={grid} />
      )}
    </>
  )
}
