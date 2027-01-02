// SPDX-License-Identifier: AGPL-3.0-only
import { ContextMenu, ContextMenuTrigger } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useState,
  type FocusEvent,
  type KeyboardEvent,
} from 'react'
import { DRAWING_HIT, type FeedStatus, type PaneInfo } from '@katanaview/chart'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { now as clockNow } from '../../connections/clock'
import { useThemeRevision } from '../../styles/appearance'
import { useChartZone } from '../kit/drawing/chart-zone'
import { ChartFillNotices } from '../kit/order/FillNotice'
import { usePanelHost } from '../kit/host'
import { useMarketStatus } from '../kit/market/use-market-status'
import { usePathsOpen } from '../kit/order/paths'
import { clearTradeFocus, useTradeFocus } from '../kit/order/trade-focus'
import { plotAttr } from '../kit/symbol/hover-guard'
import { useResolvedSymbol } from '../kit/symbol/resolve-symbol'
import { useLocalServiceDisconnected } from '../kit/use-service-down'
import type { MenuEntry, PanelContext } from '../kit/types'
import { adjustBlocked, adjustSetting, effectiveAdjust, rescaledNow } from './appearance/adjust-mode'
import { chartUpDown } from './appearance/css-token'
import { priceScaleSide } from './appearance/price-scale'
import { chartAskText, volumeUnitOf } from './chart-ask'
import { panelQuestion } from '../kit/ask-agent'
import { useDerivativesFeed } from './derivatives-feed'
import { drawingLayers, selectionChanged } from './drawings/chart-drawings'
import { ALL_DRAWING_TOOLS, GLYPH_TOOLS } from './drawings/drawings'
import type { Armed } from './drawings/drawing-rail/rail-contract'
import { ChartHover } from './hud/ChartHover'
import { ChartHud } from './hud/ChartHud'
import { ChartSummary } from './hud/ChartSummary'
import { noteChartFeedState, useChartFeedState } from './hud/feed-state'
import { noteLastClose } from './hud/last-close'
import { LegendFeed } from './hud/LegendFeed'
import { darkCanvasInk } from './hud/dark-canvas-ink'
import { createLegendStore } from './hud/legend-store'
import { useCornerClearance } from './hud/use-hud-inset'
import { useReadoutMode } from './hud/use-readout-mode'
import { scriptTexts, studySpecs } from './indicators/studies'
import { usePineMarket } from '../kit/use-pine-market'
import { liveCharts } from './live-charts'
import {
  chartBarCount,
  chartBarSpanAt,
  chartHitAt,
  chartLastPrice,
  chartMarkAt,
  chartPriceAt,
  chartPricePending,
  chartRegionAt,
  LiveChart,
} from './LiveChart'
import { NewsRail } from './news/NewsRail'
import { alertEntriesAt, useChartConnect, useCompares } from './parts/chart-connect-hooks'
import { handleChartKeyDown } from './parts/chart-keydown'
import { ChartDrawingRail, ChartLegend, compareNotes, PaneLegends } from './parts/ChartLegend'
import { ChartContextMenuBody, ChartOverlays } from './parts/ChartOverlays'
import { ReplayBar } from './replay/ReplayBar'
import { timeframeLabel } from './shared'
import { createChartUiController } from './state/chart-ui-store'
import { IntervalInputDialog } from './timeframe/IntervalInputDialog'
import { RangeBar } from './timeframe/RangeBar'
import { useIntervalInput } from './timeframe/use-interval-input'
import { clearFocusedTrip, useFocusedTrip } from './trade/focused-trip'
import type { ChartStatus } from './trade/trade-feed'
import { fillOrdersAt, orderTicketEntry, tradeLineEntries, tradeOrderEntries } from './trade/trade-menu'
import { tradingPlot } from './trade/chart-click-input'
import { usePublishObjects } from './use-publish-objects'
import { useSmallChart } from './use-small-chart'
import { followTheme } from '../kit/market/follow-theme'

export function ChartBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const { settings, instance } = ctx
  const host = usePanelHost()
  const tradeFocus = useTradeFocus(ctx.workspaceId, instance.id)
  const journalFocus = useFocusedTrip(instance.id)
  const picking = usePathsOpen(instance.id)
  const reviewing = Boolean(tradeFocus?.replay || journalFocus?.replay)
  useEffect(() => {
    const chartId = instance.id
    const workspaceId = ctx.workspaceId
    return () => {
      clearTradeFocus(workspaceId, chartId)
      clearFocusedTrip(chartId)
    }
  }, [ctx.workspaceId, instance.id, settings.timeframe])
  const [ui] = useState(createChartUiController)
  const uiState = useSelector(ui.store, (state) => state)
  const { armed, menuPricePending, status, attempt, panes } = uiState
  const arm = useCallback(
    (next: Armed) => {
      ui.armTool(next, Boolean(next && GLYPH_TOOLS[next.tool]))
    },
    [ui],
  )
  // 面板动作 drawingTool（命令搜索 #697、window.katana）：宿主经联动通道递来要拿起的工具，跟点绘图栏一样（不常驻）。
  useEffect(
    () =>
      host.link.subscribe(instance.id, (message) => {
        if (message.type === 'drawingTool') arm(message.tool === null ? null : { tool: message.tool, sticky: false })
      }),
    [host, instance.id, arm],
  )
  /** 「改周期」小框：敲数字或逗号时打开。 */
  const typing = useIntervalInput(ctx)
  usePublishObjects(ctx)
  /** 菜单里买卖两项与「下单…」：右键那一刻、和价格轴排好后补价时都用它。 */
  const menuTradeOrders = (price: number | null, rescaled: boolean): MenuEntry[] => [
    ...tradeOrderEntries(host, ctx, price, chartLastPrice(instance.id), rescaled),
    orderTicketEntry(host, ctx, price, rescaled),
  ]
  /**
   * 右键时价格轴还没按第一批 K 线排好（chartPriceAt 给 null，#977）：记下指针的 clientY，等价轴排好那一刻补上菜单里的价
   * （告警项、买卖项），菜单还开着就看得到。
   */
  const settleMenuPrice = useEffectEvent((clientY: number) => {
    const price = chartPriceAt(instance.id, clientY)
    if (price === null) return
    const orders = menuTradeOrders(price, rescaledNow(host, ctx))
    ui.settlePendingMenuPrice(price, orders)
  })
  useEffect(() => {
    if (menuPricePending === null) return
    const stop = liveCharts.get(instance.id)?.subscribeVisiblePriceRange(() => settleMenuPrice(menuPricePending))
    // 订阅前价轴可能已经排好了（只在范围变化时才发）：下一个微任务补一次。
    let active = true
    queueMicrotask(() => {
      if (active) settleMenuPrice(menuPricePending)
    })
    return () => {
      active = false
      stop?.()
    }
  }, [menuPricePending, instance.id])
  const resolved = useResolvedSymbol(instance.symbol, instance.id)
  const updown = useSelector(host.store, (state) => chartUpDown(instance.symbol, state.prefs.appearance.updownChoice))
  const ready = resolved.state === 'ready' ? resolved : null
  const grid = ready?.instrument ?? null
  const [legendStore] = useState(createLegendStore)
  // 读数不进 ChartBody 的状态（每笔行情都会变，#1417）：进 legendStore，按帧合并，只有显示读数的组件订阅它。
  // 读数模式拿十字线那一根的读数用 legendStore.seen()：十字线事件是同步发的，seen 同步写。
  const onLegend = legendStore.push
  // 工具条上的最新价读最后收盘价：跟着屏幕上显示的读数走，图卸掉时清掉。
  useEffect(() => {
    const unbind = legendStore.bind((values) => noteLastClose(instance.id, values, instance.symbol))
    return () => {
      unbind()
      noteLastClose(instance.id, null)
    }
  }, [legendStore, instance.id, instance.symbol])
  const onStatus = useCallback((next: ChartStatus) => ui.setStatus(next), [ui])
  const onPanes = useCallback((next: readonly PaneInfo[]) => ui.setPanes(next), [ui])
  const [legendRoot, setLegendRoot] = useState<HTMLDivElement | null>(null)
  // 绘图工具提示在右上角：HUD 卡排到它下面（use-hud-inset.ts）。
  const [armedNote, setArmedNote] = useState<HTMLDivElement | null>(null)
  // 右上角的状态牌与绘图提示：HUD 卡排到它们下面，提示排到状态牌下面，主图例让开状态牌（use-hud-inset.ts）。
  const [badgesNote, setBadgesNote] = useState<HTMLDivElement | null>(null)
  useCornerClearance(badgesNote, armedNote)
  /** 绘图区：浮动数据窗与悬停卡相对它摆、在它上面听指针（ChartHover）。 */
  const [plotRoot, setPlotRoot] = useState<HTMLDivElement | null>(null)
  const layers = instance.config.layers
  const hideIndicators = settings.hideIndicators === true
  const theme = useThemeRevision()
  const canvasInk = plotRoot ? darkCanvasInk(plotRoot.ownerDocument, followTheme(settings).background) : undefined
  const pineMarket = usePineMarket(instance.id, instance.symbol)
  const studies = useMemo(
    () => (hideIndicators ? [] : studySpecs(layers, pineMarket, plotRoot ?? undefined)),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- 均线彩带随主题和图表涨跌色更新。
    [layers, hideIndicators, plotRoot, theme, updown, pineMarket],
  )
  const scripts = useMemo(() => scriptTexts(layers), [layers])
  const timeBars = settings.barType === 'time'
  // 有持仓量、资金费率、强平指标时，数据源的柱上带衍生品数据（derivatives-feed.ts）
  const chartFeed = useDerivativesFeed(ready?.source.id ?? null, ready?.feed ?? null, hideIndicators ? [] : layers)
  const connect = useChartConnect(
    ctx,
    ready?.source.id ?? null,
    chartFeed,
    grid,
    effectiveAdjust(settings, ready?.source ?? null, layers),
  )
  const compares = useCompares(
    instance.id,
    layers,
    timeBars ? String(settings.timeframe) : 'M1',
    priceScaleSide(settings),
    // 主图的柱从逐笔建时比较的品种也不复权，跟灰掉的开关一致
    adjustBlocked(settings, layers) === null ? adjustSetting(settings) : 'none',
  )
  const [compareStatus, setCompareStatus] = useState<ReadonlyMap<string, FeedStatus>>(new Map())
  const onCompareStatus = useCallback(
    (id: string, next: FeedStatus) => setCompareStatus((current) => new Map(current).set(id, next)),
    [],
  )
  const live = connect !== null
  const serviceDown = useLocalServiceDisconnected()
  const disconnectReason: 'service' | 'feed' | null =
    !live || ready?.source.replay === true
      ? null
      : serviceDown
        ? 'service'
        : ready?.source.offline !== undefined || (status?.state === 'ready' && !status.live && Boolean(status.message))
          ? 'feed'
          : null
  useEffect(() => {
    noteChartFeedState(instance.id, disconnectReason, clockNow())
  }, [instance.id, disconnectReason])
  useEffect(() => () => noteChartFeedState(instance.id, null, 0), [instance.id])
  const feedDisconnect = useChartFeedState(instance.id)
  const plotName = instance.symbol ? parseSymbolRef(instance.symbol) : null
  const summaryId = useId()
  // 市场状态只在能确定的时候算：数据源连着（status.live）、不在回放里（回放走的是历史）；时刻用数据源的时钟（测试车道拨的时间也走它）。
  const statusClock =
    live && ready?.source.replay !== true && status?.state === 'ready' && status.live
      ? (ready?.source.now ?? null)
      : null
  const marketStatus = useMarketStatus(grid, statusClock)
  const chart = () => liveCharts.get(instance.id)
  const zone = useChartZone(ctx)
  /**
   * 「问 Agent」的摘要：十字光标下那根 K 线（读数模式里是读数指着的那根）和可见范围。十字光标不在柱上（图例跟着最新一根）是 null：什么都没指，
   * 菜单项仍写一段全是「无」的摘要，快捷键只打开对话面板。
   */
  const askSummary = (pointed: boolean): string | null => {
    const values = legendStore.seen()
    if (pointed && (values === null || values.latest)) return null
    const api = chart()
    const options = api?.options()
    const bar = values !== null && !values.latest ? values.bar : null
    const ref =
      ready && instance.symbol && timeBars
        ? { source: ready.source.id, symbol: instance.symbol, period: String(settings.timeframe) }
        : undefined
    const summary = chartAskText(
      {
        code: plotName?.code ?? null,
        timeframe: timeframeLabel(ctx),
        bar,
        intervalMs: options?.intervalMs ?? null,
        dayBars: options?.dayBars ?? false,
        precision: values?.precision ?? null,
        volumeUnit: volumeUnitOf(grid),
        visible: api?.visibleTimeRange() ?? null,
        zone,
      },
      ref,
    )
    return panelQuestion(ctx, ready?.source.replay ? t`[回放] ${summary}` : summary)
  }
  const readout = useReadoutMode(instance.id, instance.symbol, live, legendStore.seen)
  // 图例和数据窗口读同一份：比较品种的线色，和它们接不上、没数据的原因。
  const paneIds = useMemo(() => new Set(panes.map((pane) => pane.id)), [panes])
  const compareInfo = {
    colors: new Map(compares.feeds.map((feed) => [feed.id, feed.color])),
    notes: compareNotes(compares.notes, compareStatus),
  }

  // 图表获得焦点时的快捷键（键在快捷键表里，src/hotkeys）：Alt+数字切收藏周期；Alt 组合照 TradingView / OpenMarket
  // （图型与足迹内容的键照 ATAS X，见 chart-keys.ts）；表里没有的单个字母键直接打字开品种搜索，数字或逗号开「改周期」小框。
  const onKeyDown = (event: KeyboardEvent) =>
    handleChartKeyDown(event, {
      ctx,
      host,
      ui,
      armed,
      live,
      reviewing,
      tradeFocus,
      chart,
      askSummary,
      typing,
      readout,
    })

  const armedTool = armed ? ALL_DRAWING_TOOLS.find((tool) => tool.id === armed.tool) : undefined
  const armedDrawing = useMemo(
    () => (armed && armedTool?.kind ? { kind: armedTool.kind, sticky: armed.sticky, glyph: armed.glyph } : null),
    [armed, armedTool],
  )
  const toolDone = useCallback(() => ui.setArmed(null), [ui])
  const chromeRef = useSmallChart(ctx.instance.id, settings.chrome !== 'full' && settings.chrome !== 'bare')
  return (
    <>
      <div
        ref={chromeRef}
        className="kc-chart"
        data-updown={updown}
        data-chrome={settings.chrome === 'full' || settings.chrome === 'bare' ? settings.chrome : 'auto'}
        onKeyDown={onKeyDown}
      >
        {settings.showDrawingRail === true && <ChartDrawingRail ctx={ctx} armed={armed} onArm={arm} />}
        <div className={`kc-chart-main${live ? ' is-live' : ''}`}>
          {live && !ready?.source.replay && !settings.hideIndicators && (
            <ChartFillNotices chart={instance} workspaceId={ctx.workspaceId} />
          )}
          <ContextMenu>
            <ContextMenuTrigger asChild>
              <div
                ref={setPlotRoot}
                tabIndex={0}
                {...{ [plotAttr]: ctx.instance.id }}
                role="group"
                aria-label={plotName ? t`${plotName.code} 图表` : t`图表`}
                aria-describedby={summaryId}
                onBlur={(event: FocusEvent<HTMLDivElement>) => {
                  // 焦点离开绘图区（Tab 走了、点了别处）就退出读数模式：十字线不留在没人读的图上。
                  if (!event.currentTarget.contains(event.relatedTarget as Node | null)) readout.exit(false)
                }}
                className={`kc-chart-plot${feedDisconnect ? ' is-disconnected' : ''}`}
                data-cursor={String(settings.cursor)}
                onContextMenu={(event) => {
                  if (reviewing) return event.preventDefault()
                  const price = live ? chartPriceAt(instance.id, event.clientY) : null
                  const region = live ? chartRegionAt(instance.id, event.clientX, event.clientY) : null
                  const nextAxisMenu =
                    region?.kind === 'time'
                      ? 'time'
                      : region?.kind === 'price' && region.pane === 'main'
                        ? region.secondary
                          ? 'secondary'
                          : 'primary'
                        : null
                  const hit = live ? chartHitAt(instance.id, event.clientX, event.clientY) : null
                  const drawingId =
                    hit?.startsWith(DRAWING_HIT) && hit !== `${DRAWING_HIT}place` ? hit.slice(DRAWING_HIT.length) : null
                  if (drawingId !== null && !drawingLayers.get(instance.id)?.selection().includes(drawingId)) {
                    drawingLayers.get(instance.id)?.select(drawingId)
                    selectionChanged(instance.id)
                  }
                  const rescaled = rescaledNow(host, ctx)
                  ui.openContextMenu({
                    menuPrice: price,
                    axisMenu: nextAxisMenu,
                    menuLoaded: live && chartBarCount(instance.id) > 0,
                    menuAsk: live ? askSummary(false) : null,
                    menuMark: live ? chartMarkAt(instance.id, event.clientX, event.clientY) : null,
                    menuDrawing: drawingId,
                    menuPricePending: live && price === null && chartPricePending(instance.id) ? event.clientY : null,
                    menuAlerts: live ? alertEntriesAt(ctx, ready?.source ?? null, event.nativeEvent, drawingId) : [],
                    menuRescaled: rescaled,
                    menuFills: live ? fillOrdersAt(host, ctx, chartBarSpanAt(instance.id, event.clientX)) : [],
                    menuTrade: {
                      orders: menuTradeOrders(price, rescaled),
                      line: live ? tradeLineEntries(host, ctx, hit) : null,
                    },
                  })
                }}
              >
                <ChartSummary
                  id={summaryId}
                  store={legendStore}
                  code={plotName?.code ?? null}
                  timeframe={timeframeLabel(ctx)}
                  live={live}
                />
                {/* 读数模式的读出（#474）：只在用户按键后写；每秒变的行情摘要不放在这里（那个走 aria-describedby）。 */}
                <span className="kc-visually-hidden" role="status">
                  {readout.text}
                </span>
                {live && grid && (
                  <LiveChart
                    key={`${instance.symbol}:${attempt}`}
                    ctx={ctx}
                    connect={connect}
                    symbol={instance.symbol!}
                    grid={grid}
                    replay={ready?.source.replay ?? false}
                    adjusted={effectiveAdjust(settings, ready?.source ?? null, layers) !== 'none'}
                    studies={studies}
                    compares={compares.feeds}
                    legend={legendRoot}
                    legendShift={panes[0]?.left ?? 0}
                    onLegend={onLegend}
                    onStatus={onStatus}
                    onCompareStatus={onCompareStatus}
                    onPanes={onPanes}
                    armed={armedDrawing}
                    clickPlot={tradingPlot(plotRoot, reviewing, armed !== null, settings.cursor, picking)}
                    onToolDone={toolDone}
                  />
                )}
                <LegendFeed store={legendStore} live={live} scripts={scripts}>
                  {(values) => (
                    <>
                      <div style={canvasInk ?? { display: 'contents' }}>
                        <ChartLegend
                          ctx={ctx}
                          instrument={grid}
                          values={values}
                          live={live}
                          left={panes[0]?.left ?? 0}
                          right={panes[0]?.right ?? 0}
                          rootRef={setLegendRoot}
                          folded={panes[0]?.collapsed === true}
                          compares={compareInfo}
                          paneIds={paneIds}
                          marketStatus={marketStatus}
                        />
                        {live && (
                          <PaneLegends
                            ctx={ctx}
                            panes={panes}
                            values={values}
                            compares={compareInfo}
                            hideIndicators={hideIndicators}
                          />
                        )}
                        {live && !hideIndicators && (
                          <ChartHud studies={values?.studies} pane={panes[0]} last={panes.length === 1} />
                        )}
                        <ChartHover
                          ctx={ctx}
                          plot={plotRoot}
                          values={values}
                          live={live}
                          panes={panes}
                          compares={compareInfo}
                          armed={armed !== null}
                          code={plotName ? `${plotName.code} · ${timeframeLabel(ctx)}` : null}
                        />
                      </div>
                    </>
                  )}
                </LegendFeed>
                <ChartOverlays
                  ctx={ctx}
                  ui={ui}
                  uiState={uiState}
                  live={live}
                  timeBars={timeBars}
                  resolved={resolved}
                  source={ready?.source ?? null}
                  disconnect={feedDisconnect}
                  panes={panes}
                  onArm={arm}
                  onToolDone={toolDone}
                  onBadgesRoot={setBadgesNote}
                  onArmedRoot={setArmedNote}
                />
              </div>
            </ContextMenuTrigger>
            <ChartContextMenuBody ctx={ctx} host={host} uiState={uiState} chart={chart} />
          </ContextMenu>
          {live && grid && <ReplayBar ctx={ctx} />}
          {live && grid && (
            <RangeBar ctx={ctx} adjustable={ready?.source.adjust === true} source={ready?.source.id ?? null} />
          )}
          {!live && (
            <>
              <div className="kc-chart-price-axis" aria-hidden="true" />
              <div className="kc-chart-time-axis" aria-hidden="true" />
              <div className="kc-chart-corner" aria-hidden="true" />
            </>
          )}
        </div>
        <NewsRail ctx={ctx} />
      </div>
      {/* 小框放在 .kc-chart 外面：对话框里的按键不会冒泡回图上的 onKeyDown（React 事件会穿过 Portal）。 */}
      <IntervalInputDialog key={typing.session} {...typing.dialogProps} />
    </>
  )
}
