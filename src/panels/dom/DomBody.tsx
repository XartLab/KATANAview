// SPDX-License-Identifier: AGPL-3.0-only
import type { PaintHandle } from '../kit/paint/paint-client'
import { useStopKey } from '../ledger-tables/use-stop-key'
import { useThemeRevision } from '../../styles/appearance'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@katana-ui/react'
import { pricePrecision } from '@katanaview/market/rules'
import { t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react'
import { useContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { symbolCode } from '../kit/symbol/symbol-identity'
import { hotkeyText, matchHotkey } from '../../hotkeys/match'
import { Lock, LockOpen } from 'lucide-react'
import { IconButton } from '../../ui/IconButton'
import { domColumns, domDensity, domTracks } from './dom-layout'
import { columnLabel } from '../kit/table/label-text'
import { resolveColumns } from '../kit/config'
import { MenuEntries } from '../kit/toolbar/MenuEntries'
import { ToolButton } from '../kit/toolbar/PanelToolbar'
import { GroupingTool } from '../kit/toolbar/GroupingTool'
import { priceDecimals, resolveGrouping } from '../kit/toolbar/grouping'
import { BookVenues } from '../kit/market/book-venues'
import { PaintSurface } from '../kit/paint/PaintSurface'
import { missingReason } from '../kit/market/missing-reason'
import { PanelState } from '../kit/PanelState'
import { ChangeSymbolButton } from '../kit/ChangeSymbolButton'
import { useResolvedSymbol } from '../kit/symbol/resolve-symbol'
import { SymbolState } from '../kit/symbol/SymbolState'
import type { PanelContext } from '../kit/types'
import { layoutDomColumns, readPalette } from './dom-draw'
import { domColumnHint } from './dom-hints'
import { DomHoverReadout } from './DomHoverReadout'
import { DomFunding } from './DomFunding'
import { TradeBar } from '../ledger-tables/TradeBar'
import { playBigLot } from '../kit/alerts/sound-events'
import { DomFooter } from './DomFooter'
import { QuickTrade } from '../ledger-tables/QuickTrade'
import { usePanelTrading, type TradeInstrument } from '../ledger-tables/use-panel-trading'
import { useDomPosition } from './use-dom-position'
import { domSummary } from './dom-summary'
import {
  DOM_CENTER,
  DOM_LOCATE,
  DOM_CLEAR_CHANGES,
  DOM_CLEAR_TRADES,
  DOM_PAINTER,
  DOM_RESET_PROFILE,
  DOM_RESTORE_TRADES,
  DOM_UNFOLLOW,
  type DomStatus,
  type DomView,
} from './dom-painter'
import { canvasFont } from '../kit/paint/canvas-font'
import { centerAllDoms, domMenu, domViews, type DomCommands } from './dom-views'

// 市场深度主体（主线程这一半）：列头是 DOM；行交给画图 Worker 画，数据也在 Worker 里收（dom-painter.ts）。
// 这里算画法参数（档位、颜色、字体）、显示状态，把滚轮与「回到中间」转过去。
// 热键与右键菜单照 ATAS Smart DOM（Center / Center All / Clear Current Trades / Clear Depth Changes / Apply Auto Scale /
// Change Scale / Increase、Decrease Scale）；档距是设置，Ctrl（Cmd）+滚轮在这里换档，不转给 Worker。

import { tradingDayClockOf, type TradingDayClock } from '@katanaview/market/rules'
import { queueTracks } from './dom-layout'
import { ladderWindow, useLadderRange } from '../kit/market/use-ladder-range'
import { useHoverPriceChannel } from '../kit/use-hover-price'
export function DomBody({ ctx }: { ctx: PanelContext }) {
  // 行高、列宽跟全局文字大小走：改了要重渲染。
  useThemeRevision()
  useLingui()
  const resolved = useResolvedSymbol(ctx.instance.symbol)
  if (resolved.state !== 'ready')
    return (
      <SymbolState
        ctx={ctx}
        resolved={resolved}
        idle={t`选择一个品种看它的订单簿`}
        offline={t`市场深度不显示任何挂单`}
      />
    )
  const { feed, source, symbol, instrument, quote } = resolved
  if (!feed.subscribeDepth || !feed.subscribeTrades) {
    const why = missingReason(source, 'depth', 'trades')
    return (
      <PanelState tag={t`不支持`} title={t`这个数据源不提供订单簿或逐笔`} actions={<ChangeSymbolButton ctx={ctx} />}>
        <p>{t`市场深度要实时订单簿与逐笔成交。`}</p>
        {why && <p>{why}</p>}
      </PanelState>
    )
  }
  return (
    <DomLadder
      key={symbol}
      ctx={ctx}
      now={source.now}
      orderDay={feed.getOrderEvents && feed.subscribeOrderEvents ? tradingDayClockOf(instrument, source.now()) : null}
      source={source.id}
      symbol={symbol}
      precision={pricePrecision(instrument)}
      tick={instrument.tickSize}
      price={quote?.last ?? null}
      trade={{
        tickSize: instrument.tickSize,
        base: instrument.base,
        ...(instrument.minQty === undefined ? {} : { minQty: instrument.minQty }),
        ...(instrument.qtyStep === undefined ? {} : { qtyStep: instrument.qtyStep }),
      }}
    />
  )
}

function DomLadder({
  ctx,
  now,
  orderDay,
  source,
  symbol,
  precision,
  tick,
  price,
  trade,
}: {
  ctx: PanelContext
  /** 数据源的时钟（倒计时用）。 */
  now: () => number
  orderDay: TradingDayClock | null
  source: string
  symbol: string
  precision: number
  tick: number
  price: number | null
  trade: TradeInstrument
}) {
  useLingui()
  const { settings, instance } = ctx
  const [status, setStatus] = useState<DomStatus>({ ready: false, live: false, summary: null, act: null })
  const aggregate = useContext(BookVenues) !== null
  const showTrade = !aggregate && settings.tradeBar === true
  const frame = useRef<HTMLDivElement>(null)
  const forceStop = useStopKey(showTrade, frame)
  const paintHandle = useRef<PaintHandle | null>(null)
  const tradeMenu = useRef(false)
  const trading = usePanelTrading(ctx, symbol, trade, price)
  const position = useDomPosition(symbol, trading.account)
  // 点价下单（#1700）：Worker 回报的动作带 seq，状态整个重发时按它去重
  const lastAct = useRef(0)
  const lastAlarm = useRef(0)
  const lastHoverPrice = useRef<number | null>(null)
  const linkedHoverPrice = useRef<number | null>(null)
  const publishHover = useHoverPriceChannel(ctx, symbol, (nextPrice) => {
    linkedHoverPrice.current = nextPrice
    paintHandle.current?.input({ type: 'hoverPrice', price: nextPrice })
  })
  const axisLink = useLadderRange(ctx)
  const onStatus = (next: DomStatus) => {
    if (next.centerPrice !== undefined) axisLink.center(next.centerPrice)
    if (next.alarm && next.alarm !== lastAlarm.current && settings.bigLot && settings.bigLotSound) playBigLot()
    lastAlarm.current = next.alarm ?? 0
    const nextHoverPrice = next.hover?.price ?? null
    if (nextHoverPrice !== lastHoverPrice.current) {
      lastHoverPrice.current = nextHoverPrice
      publishHover(nextHoverPrice)
    }
    setStatus(next)
    if (next.act && next.act.seq !== lastAct.current) {
      lastAct.current = next.act.seq
      if (showTrade) trading.act(next.act)
    }
  }
  const [height, setHeight] = useState(0)
  const density = domDensity(settings)
  const linked = ladderWindow(axisLink.range, tick, Math.ceil(height / density.rowHeight))
  const grouping = resolveGrouping(tick, price, Number(settings.grouping))
  // 「我的挂单」列只在有交易账户时出现：没有账户的盘口跟以前一样
  const projected = domColumns(
    resolveColumns(ctx.spec.columns, instance.config.columns).filter(
      (column) => column.id !== 'mine' || trading.account !== null,
    ),
    settings,
  )
  const sim1 = !aggregate && symbol === 'SIM1USDT-PERP.SIM'
  const compact = settings.queueLayout === true && !aggregate && (sim1 || !!orderDay)
  const { tracks: columns, minWidth } = compact
    ? queueTracks(settings, !!trading.account && (showTrade || trading.marks.length > 0))
    : domTracks(projected, settings, (price ?? 0).toFixed(precision))
  const theme = String(settings.theme)
  const pairTrades = settings.flowLayout === 'merged'
  const runningDelta = settings.deltaMode === 'running'
  const hasL3 = columns.some((c) => c.id === 'orderCount' || c.id === 'mbo')
  const byOrder = hasL3 && !aggregate && !sim1 && orderDay
  const color = (value: unknown) => (typeof value === 'string' && value ? value : undefined)
  const view = (element: HTMLElement): DomView => ({
    simOrders: sim1 && hasL3,
    ...(byOrder
      ? {
          ordersSource: {
            day: byOrder,
            texts: {
              loading: t`正在从交易日开盘重建逐笔委托盘口`,
              gap: t`逐笔委托续传有缺口，正在从交易日开盘重建盘口`,
              failed: t`逐笔委托历史没取到：${'{error}'}。连接恢复后重取`,
              noDay: t`不知道这个品种的交易日从几点开始，没法从开盘重建盘口`,
            },
          },
        }
      : {}),
    units: settings.units === 'usd' ? 'usd' : 'base',
    sensitivity: Number(settings.sensitivity),
    step: linked?.step ?? grouping.step,
    linkedTop: linked?.top,
    tick: grouping.tick,
    decimals: priceDecimals(tick, precision, linked?.step ?? grouping.step),
    columns,
    palette: readPalette(element, theme, settings),
    ...density,
    bestHeight: linked ? density.rowHeight : density.bestHeight,
    signalSettings: settings,
    pairTrades,
    runningDelta,
    centerOn: settings.centerOn === 'last' ? 'last' : 'bid',
    edgeAmounts: !!settings.edgeAmounts,
    pressureLine: !!settings.pressureLine,
    font: canvasFont(element, Number(settings.fontSize) || 'data', 'sans'),
    retention: Math.max(0, Number(settings.retention)) * 1000,
    flow: settings.flow === 'count' ? 'count' : 'volume',
    flowDisplay: settings.flowDisplay === 'bar' || settings.flowDisplay === 'number' ? settings.flowDisplay : 'both',
    changeMode: settings.changeMode === 'stacking' || settings.changeMode === 'pulling' ? settings.changeMode : 'both',
    depth: settings.depth === 'cumulative' ? 'cumulative' : 'single',
    format: { abbreviate: settings.abbreviate !== false, digits: Number(settings.digits) },
    centerLine:
      settings.centerLine === true
        ? { width: Math.max(1, Number(settings.centerLineWidth)), color: String(settings.centerLineColor ?? '') }
        : null,
    autoCenter: Math.max(0, Number(settings.autoCenter)),
    trade: trading.account
      ? {
          orders: trading.marks,
          account: trading.account.id,
          forceStop,
          interactive: showTrade && trading.ready,
          placeable: showTrade && trading.placeable,
        }
      : null,
    position,
  })
  const commands = useRef<DomCommands | null>(null)
  // 换档：step 在可选档位里挪 by 档；0 是自动。
  const setGrouping = (value: number) => {
    if (linked) ctx.dispatch({ type: 'set', key: 'linkPriceAxis', value: false })
    ctx.dispatch({ type: 'set', key: 'grouping', value })
  }
  const shiftScale = (by: number) => {
    const at = grouping.options.indexOf(grouping.step)
    const next = grouping.options[Math.min(grouping.options.length - 1, Math.max(0, at + by))]
    if (next !== undefined && next !== grouping.step) setGrouping(next)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const action = matchHotkey(event, ['dom'])
    if (action === null) return
    event.preventDefault()
    if (action === 'dom.center') commands.current?.center()
    else if (action === 'dom.centerAll') centerAllDoms()
    else if (action === 'dom.clearTrades') commands.current?.clearTrades()
    else if (action === 'dom.restoreTrades') commands.current?.restoreTrades()
    else if (action === 'dom.resetProfile') commands.current?.resetProfile()
    else if (action === 'dom.clearChanges') commands.current?.clearChanges()
    else if (action === 'dom.autoScale') setGrouping(0)
    else if (action === 'dom.scaleUp') shiftScale(1)
    else if (action === 'dom.scaleDown') shiftScale(-1)
  }
  // Ctrl（Cmd）+滚轮换档、再加 Shift 一次挪三档（ATAS 的 Change Scale / Large Scale Change）。在外框的捕获阶段拦下，
  // 不让它落到画布上翻档位，也不让浏览器缩放页面；React 的 onWheel 是被动监听，拦不住浏览器缩放，这里用原生监听。
  const scroller = useRef<HTMLDivElement>(null)
  const synced = !!axisLink.range
  useLayoutEffect(() => {
    const rows = scroller.current?.querySelector<HTMLElement>('.kc-dom-rows')
    if (!rows || !synced) return
    const observer = new ResizeObserver(() => setHeight(rows.clientHeight))
    observer.observe(rows)
    return () => observer.disconnect()
  }, [synced])
  const panLinked = useEffectEvent((event: WheelEvent) => {
    if (
      !linked ||
      event.shiftKey ||
      event.ctrlKey ||
      event.metaKey ||
      !event.deltaY ||
      Math.abs(event.deltaX) > Math.abs(event.deltaY)
    )
      return false
    axisLink.pan(-Math.sign(event.deltaY) * linked.unit)
    return true
  })
  const onScaleWheel = useEffectEvent((by: number) => shiftScale(by))
  useEffect(() => {
    const element = frame.current
    if (!element) return
    const onWheel = (event: WheelEvent) => {
      if (panLinked(event)) {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      if (!event.ctrlKey && !event.metaKey) {
        const box = scroller.current
        if (
          box &&
          box.scrollWidth > box.clientWidth &&
          (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY))
        ) {
          event.preventDefault()
          event.stopPropagation()
          box.scrollLeft += event.deltaX || event.deltaY
        }
        return
      }
      event.preventDefault()
      event.stopPropagation()
      // 按着 Shift 时 Chrome 在 Windows、Linux 上把竖向位移报成 deltaX（deltaY 为 0），跟 PaintSurface 一样换回来。
      const delta = event.shiftKey && event.deltaY === 0 ? event.deltaX : event.deltaY
      if (delta !== 0) onScaleWheel((delta < 0 ? 1 : -1) * (event.shiftKey ? 3 : 1))
    }
    element.addEventListener('wheel', onWheel, { capture: true, passive: false })
    return () => element.removeEventListener('wheel', onWheel, { capture: true })
  }, [])
  const entries = domMenu(ctx, aggregate)

  const layout = layoutDomColumns(columns, 100)
  const priceTrack = layout.find((c) => c.id === 'price')
  const centerX = priceTrack ? priceTrack.x + priceTrack.width / 2 : 50
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const center = () => {
      el.scrollLeft = (el.scrollWidth * centerX) / 100 - el.clientWidth / 2
    }
    center()
    const observer = new ResizeObserver(center)
    observer.observe(el)
    return () => observer.disconnect()
  }, [centerX, minWidth])
  const code = symbolCode(symbol)
  const pressure = status.pressure ?? null
  const hover = status.hover ?? null
  const centerKey = hotkeyText('dom.center')
  const clearKey = hotkeyText('dom.clearTrades')
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          ref={frame}
          tabIndex={0}
          role="group"
          aria-label={t`${code} 市场深度：${centerKey} 回到中间，${clearKey} 清空主动买卖，按住 Shift 点右键打开菜单`}

          className="kc-dom"
          data-dom-theme={theme}
          style={{ backgroundColor: color(settings.backgroundColor), color: color(settings.textColor) }}
          onPointerCancelCapture={() => paintHandle.current?.input({ type: 'command', name: 'cancel-gesture' })}
          onPointerDownCapture={(event) => {
            tradeMenu.current = false
            if (!showTrade || event.button !== 2 || !(event.target instanceof HTMLCanvasElement)) return
            const box = event.target.getBoundingClientRect(),
              x = event.clientX - box.left
            const col = layoutDomColumns(columns, box.width).find((c) => x >= c.x && x < c.x + c.width)?.id
            tradeMenu.current = !event.shiftKey && (col === 'bids' || col === 'asks' || col === 'mine')
            // PaintSurface 的 secondary 会吞掉整张画布的菜单，只转交易列。
            if (tradeMenu.current) {
              event.target.parentElement?.setPointerCapture(event.pointerId)
              paintHandle.current?.input({
                type: 'pointer',
                phase: 'down',
                x,
                y: event.clientY - box.top,
                button: 'secondary',
              })
            }
          }}
          onContextMenuCapture={(event) => {
            if (tradeMenu.current) {
              event.preventDefault()
              event.stopPropagation()
              tradeMenu.current = false
            }
          }}
          onKeyDown={onKeyDown}
        >
          {!aggregate && <TradeBar ctx={ctx} symbol={symbol} trading={trading} positionOnly={!showTrade} />}
          {settings.showFunding !== false && <DomFunding source={source} symbol={symbol} now={now} />}
          {!settings.pressureLine && (
            <div
              className="kc-dom-pressure"
              role="img"
              aria-label={
                pressure === null ? t`净买卖压力：没有数据` : t`净买卖压力：买 ${pressure}%，卖 ${100 - pressure}%`
              }
              title={t({
                message: '当前画出来的那些档里，买单量合计与卖单量合计各占多少',
                context: 'tooltip',
              })}
            >
              <span className="kc-dom-pressure-label is-buy">{pressure === null ? t`买 —` : t`买 ${pressure}%`}</span>
              <span className="kc-dom-pressure-bar" aria-hidden="true">
                {pressure !== null && (
                  <>
                    <i className="is-buy" style={{ width: `${pressure}%` }} />
                    <i className="is-sell" style={{ width: `${100 - pressure}%` }} />
                  </>
                )}
              </span>
              <span className="kc-dom-pressure-label is-sell">
                {pressure === null ? t`卖 —` : t`卖 ${100 - pressure}%`}
              </span>
            </div>
          )}
          {compact && trading.account && (
            <div className="kc-dom-my-orders">
              <ToolButton
                label={t`点击下单`}
                pressed={showTrade}
                onClick={() => ctx.dispatch({ type: 'set', key: 'tradeBar', value: !showTrade })}
              >
                {showTrade ? t`关闭点价` : t`开启点价`}
              </ToolButton>
              {trading.marks.length === 0 && <span>{t`暂无挂单`}</span>}
              {trading.marks.map((mark) => {
                const front = sim1 && !mark.stop ? status.ahead?.[mark.id] : undefined
                const label = t`定位挂单`
                const count = front?.count ?? 0
                const qty = front ? Number(front.qty.toPrecision(12)) : 0
                return (
                  <ToolButton
                    key={mark.id}
                    label={label}
                    title={showTrade ? t`定位挂单 · 拖动改价，× 撤该档` : label}
                    onClick={() => paintHandle.current?.input({ type: 'command', name: DOM_LOCATE + mark.id })}
                  >
                    {mark.side === 'buy' ? t`买` : t`卖`} {mark.qty} @ {(mark.ticks * tick).toFixed(precision)}
                    {mark.stop ? t` · 条件单` : front ? t` · 前方 ${count} 笔 / ${qty}` : sim1 ? t` · 等待入簿` : null}
                  </ToolButton>
                )
              })}
              {trading.marks.length > 0 && (
                <ToolButton label={t`回到盘口`} onClick={() => commands.current?.center()}>{t`回中`}</ToolButton>
              )}
            </div>
          )}
          {hasL3 && (
            <div className="kc-canvas-table-status" role="status">
              {sim1
                ? status.queueReady
                  ? t`模拟队列 · 右侧优先 · Ctrl 悬停看委托`
                  : t`等待 SIM1 逐笔委托快照`
                : byOrder
                  ? (status.orderNotice ?? t`逐笔委托重建 · 同价按委托先后显示`)
                  : t`当前行情未接入逐笔委托，订单数与 MBO 为空`}
            </div>
          )}
          {status.signalTotal && <div className="kc-dom-stats">{status.signalTotal}</div>}
          <div
            ref={scroller}
            className="kc-dom-scroll"
            style={{ overflowX: 'auto', overflowY: 'hidden', minHeight: 0, flex: 1, scrollbarWidth: 'thin' }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minWidth }}>
              <div
                className="kc-dom-head"
                data-edge-amounts={!!settings.edgeAmounts}
                style={{ borderColor: color(settings.borderColor) }}
              >
                {layout.map((column) => (
                  <span
                    key={column.id}
                    className={`kc-dom-col is-${column.id}`}
                    style={{ width: `${column.width}%`, color: color(settings.headerColor) }}
                    title={domColumnHint(column.id, {
                      pairTrades,
                      runningDelta,
                      retention: Math.max(0, Number(settings.retention)),
                      flow: settings.flow === 'count' ? 'count' : 'volume',
                      depth: settings.depth === 'cumulative' ? 'cumulative' : 'single',
                    })}
                  >
                    {compact && column.id === 'orderCount'
                      ? t`笔数`
                      : compact && column.id === 'size'
                        ? t`挂量`
                        : compact && column.id === 'combined'
                          ? t`挂撤 / 成交`
                          : compact && column.id === 'mbo'
                            ? 'MBO'
                            : pairTrades && column.id === 'buys'
                              ? t`买入 / 卖出`
                              : runningDelta && column.id === 'delta'
                                ? 'CVD'
                                : settings.edgeAmounts && column.id === 'bids'
                                  ? t`买单`
                                  : settings.edgeAmounts && column.id === 'asks'
                                    ? t`卖单`
                                    : columnLabel(ctx.spec.columns, column.id)}
                    {column.id === 'price' && settings.edgeAmounts === true && !showTrade && (
                      <GroupingTool ctx={ctx} linkedStep={linked?.step} />
                    )}
                    {column.id === 'price' && !showTrade && (
                      <IconButton
                        label={status.follow === false ? t`回到中间并跟随行情` : t`锁定行情梯滚动`}
                        onClick={() =>
                          status.follow === false ? commands.current?.center() : commands.current?.unfollow()
                        }
                      >
                        {status.follow === false ? <Lock size={12} /> : <LockOpen size={12} />}
                      </IconButton>
                    )}
                  </span>
                ))}
              </div>
              <PaintSurface
                key={byOrder ? 'orders' : sim1 && hasL3 ? 'sim-queue-' + (trading.account?.id ?? '') : 'depth'}
                kind={DOM_PAINTER}
                source={source}
                symbol={symbol}
                view={view}
                wheel
                pointer
                middle
                onStatus={(next) => onStatus(next as DomStatus)}
                onHandle={(handle) => {
                  lastAct.current = 0
                  paintHandle.current = handle
                  if (handle) {
                    if (linkedHoverPrice.current !== null) {
                      handle.input({ type: 'hoverPrice', price: linkedHoverPrice.current })
                    }
                    const send = (name: string) => handle.input({ type: 'command', name })
                    commands.current = {
                      center: () => send(DOM_CENTER),
                      unfollow: () => send(DOM_UNFOLLOW),
                      clearTrades: () => send(DOM_CLEAR_TRADES),
                      restoreTrades: () => send(DOM_RESTORE_TRADES),
                      resetProfile: () => send(DOM_RESET_PROFILE),
                      clearChanges: () => send(DOM_CLEAR_CHANGES),
                    }
                    domViews.set(instance.id, commands.current)
                  } else {
                    commands.current = null
                    domViews.delete(instance.id)
                  }
                }}
                className={`kc-dom-rows${showTrade && trading.placeable ? ' is-trading' : ''}`}
                canvasClassName="kc-dom-canvas"
                label={t`${code} 市场深度`}
                description={domSummary(
                  status,
                  price,
                  precision,
                  trading.account ? { orders: trading.marks, tick } : null,
                )}
                title={status.live ? undefined : t({ message: '实时订单簿未连上', context: 'tooltip' })}
              >
                {!status.ready && <PanelState tag={t`加载中`} title={t`正在等订单簿`} />}
                {hover && <DomHoverReadout hover={hover} />}
              </PaintSurface>
            </div>
          </div>
          {showTrade && (
            <>
              <DomFooter
                trading={trading}
                bidTotal={status.bidTotal ?? ''}
                askTotal={status.askTotal ?? ''}
                follow={status.follow !== false}
                onLock={() => (status.follow === false ? commands.current?.center() : commands.current?.unfollow())}
              />
              <QuickTrade ctx={ctx} symbol={symbol} base={trade.base} trading={trading} />
            </>
          )}
        </div>
      </ContextMenuTrigger>
      {/* 菜单开着时焦点在菜单里（它挂在面板外面），菜单上标着的键也在这里拦下。 */}
      <ContextMenuContent aria-label={t`市场深度菜单`} onKeyDown={onKeyDown}>
        <MenuEntries entries={entries} />
      </ContextMenuContent>
    </ContextMenu>
  )
}
