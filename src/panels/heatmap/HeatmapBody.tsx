// SPDX-License-Identifier: AGPL-3.0-only
import { canTradeHeatmap } from './heatmap-view'
import { QuickTrade } from '../ledger-tables/QuickTrade'
import { TradeBar } from '../ledger-tables/TradeBar'
import { usePanelTrading, type TradeInstrument } from '../ledger-tables/use-panel-trading'
import { useStopKey } from '../ledger-tables/use-stop-key'
import { heldBooks } from '../kit/order/held-books'
import { usePanelHost } from '../kit/host'
import { t } from '@lingui/core/macro'
import { pricePrecision } from '@katanaview/market/rules'
import { useLingui } from '@lingui/react'
import { createStore } from '@tanstack/react-store'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { tradingDayClockOf, type TradingDayClock } from '@katanaview/market/rules'
import { FIELD_GROUPING_SHARE, GROUPING_SHARE, priceDecimals, resolveGrouping } from '../kit/toolbar/grouping'
import { PaintSurface } from '../kit/paint/PaintSurface'
import { missingReason } from '../kit/market/missing-reason'
import { PanelErrorState } from '../kit/PanelErrorState'
import { PanelState } from '../kit/PanelState'
import { useResolvedSymbol } from '../kit/symbol/resolve-symbol'
import { SymbolState } from '../kit/symbol/SymbolState'
import type { PanelContext } from '../kit/types'
import { HeatmapLegend } from './HeatmapLegend'
import { toHexColor } from '../../styles/css-color'
import { amountUnitOf } from './heatmap-legend'
import { heatmapSummary, volumeFieldSummary } from './heatmap-summary'
import {
  HEATMAP_LIVE,
  HEATMAP_PAINTER,
  HEATMAP_SUMMARY_MS,
  VOLUME_MODES,
  plotColors,
  type HeatmapColors,
  type HeatmapStatus,
  type HeatmapView,
  type VolumeMode,
} from './heatmap-view'
import { matchHotkey } from '../../hotkeys/match'
import { canvasFont } from '../kit/paint/canvas-font'

// 热力图主体（主线程这一半）：热力、线、气泡与坐标轴都画在自己的画布上，在画图 Worker 里（heatmap-painter.ts）。
// 这里算画法参数、显示状态，把滚轮、指针、双击转过去。

/** 工具条的「回到实时」够不着主体，经这张表找到它（跟市场深度的「回到中间」一样）。 */
export const heatmapViews = new Map<string, { live(): void }>()
/** 各个热力图是不是正跟着实时走：工具条按它决定「回到实时」能不能点。 */
export const heatmapFollowing = createStore<Record<string, boolean>>({})
/** 成交量场自动档按 K 线挑出的档位（最小价位的倍数）：工具条的价位合并显示它。 */
export const heatmapSteps = createStore<Record<string, number>>({})

const INITIAL: HeatmapStatus = {
  ready: false,
  live: false,
  following: true,
  span: 0,
  pxPerLevel: 0,
  history: 'loading',
  notice: null,
  gpuError: null,
  legend: null,
  summary: null,
  step: null,
  clipped: 0,
}

const css = (style: CSSStyleDeclaration, name: string) => style.getPropertyValue(name).trim()

/** 从元素上读颜色（Worker 读不到 CSS 变量）。 */
export function readColors(element: Element): HeatmapColors {
  const style = getComputedStyle(element)
  const light = style.colorScheme === 'light'
  // 二维画的（价格轴底、刻度字）照原样用 CSS 写法，半透明的面色不能丢透明度；只有按通道算的和铺给 GPU 的换成不透明的
  // #rrggbb（扩展配色可以用别的写法）。
  const hex = (value: string, under: string) => toHexColor(element.ownerDocument, value, under) ?? value
  const surface = css(style, '--kc-surface')
  const solid = hex(surface, light ? '#ffffff' : '#000000')
  const outer = {
    background: surface,
    axis: surface,
    text: css(style, '--ink-100'),
    muted: css(style, '--ink-300'),
    grid: css(style, '--line-100'),
    ask: css(style, '--pnl-down-area'),
    bid: css(style, '--pnl-up-area'),
    buy: css(style, '--pnl-up-area'),
    sell: css(style, '--pnl-down-area'),
    now: css(style, '--ink-300'),
    poc: css(style, '--signal-amber'),
    valueArea: css(style, '--ink-200'),
    crosshair: css(style, '--ink-200'),
    labelText: css(style, '--bg-000'),
  }
  const lcd = hex(css(style, '--lcd-bg'), solid)
  const island = light ? { fg: hex(css(style, '--lcd-fg'), lcd), bg: lcd } : null
  // 轴底保留透明度；标签的底一律不透明，盖住下面的东西，字色在画标签时按这块底选。
  const opaque = Object.fromEntries(
    [outer.ask, outer.bid, outer.text, outer.poc, outer.valueArea, outer.crosshair].map((fill) => [
      fill,
      hex(fill, solid),
    ]),
  )
  // plot 是热力区（GPU 那层）的一套：没有深色岛时底色也要不透明。
  return {
    ...outer,
    light,
    labelText: hex(outer.labelText, solid),
    axisInk: solid,
    opaque,
    plot: plotColors({ ...outer, background: solid }, island),
  }
}

export function HeatmapBody({ ctx }: { ctx: PanelContext }) {
  useLingui()
  const resolved = useResolvedSymbol(ctx.instance.symbol)
  // 交易日起点按打开时的规则取一次就够（同设置里取涨跌幅的做法）。
  const [openedAt] = useState(() => Date.now())
  if (resolved.state !== 'ready')
    return (
      <SymbolState
        ctx={ctx}
        resolved={resolved}
        idle={t`选择一个品种看它的订单簿热力`}
        offline={t`热力图不显示任何挂单`}
      />
    )
  const { feed, source, symbol, instrument, quote } = resolved
  // 成交量场只要 K 线（每个数据源都有）；挂单要实时订单簿。
  if (ctx.settings.source === 'orders' && !(feed.getOrderEvents && feed.subscribeOrderEvents)) {
    const why = missingReason(source, 'orders')
    return (
      <PanelState tag={t`不支持`} title={t`这个数据源不提供逐笔委托`}>
        <p>{t`逐笔委托模式要委托级的逐笔数据（A 股 L2）。在设置里把数据来源换回「盘口」。`}</p>
        {why && <p>{why}</p>}
      </PanelState>
    )
  }
  if (ctx.settings.source !== 'orders' && ctx.settings.source !== 'volumeField' && !feed.subscribeDepth) {
    const why = missingReason(source, 'depth')
    return (
      <PanelState tag={t`不支持`} title={t`这个数据源不提供订单簿`}>
        <p>{t`热力图要实时订单簿。`}</p>
        {why && <p>{why}</p>}
      </PanelState>
    )
  }
  return (
    <HeatmapPlot
      key={symbol}
      ctx={ctx}
      source={source.id}
      symbol={symbol}
      precision={pricePrecision(instrument)}
      unit={amountUnitOf(instrument)}
      instrument={instrument}
      tick={instrument.tickSize}
      price={quote?.last ?? null}
      tradingDay={tradingDayClockOf(instrument, openedAt)}
    />
  )
}

function HeatmapPlot({
  ctx,
  source,
  symbol,
  precision,
  unit,
  instrument,
  tick,
  price,
  tradingDay,
}: {
  ctx: PanelContext
  source: string
  symbol: string
  precision: number
  /** 挂单量与成交量的单位（基础币）；不知道是 null。 */
  unit: string | null
  instrument: TradeInstrument
  tick: number
  price: number | null
  /** 品种的交易日起点（逐笔委托模式从当天开盘重建盘口）；交易所没有规则是 null。 */
  tradingDay: TradingDayClock | null
}) {
  useLingui()
  const { settings, instance } = ctx
  const [status, setStatus] = useState<HeatmapStatus>(INITIAL)
  // 图例收起来只是看的时候的事（点标题），不进面板设置、不进撤销；换品种（重挂）回到展开。
  const [legendFolded, setLegendFolded] = useState(false)
  const code = parseSymbolRef(symbol).code
  const gpuError = status.gpuError ?? ''
  const field = settings.source === 'volumeField'
  const grouping = resolveGrouping(
    tick,
    price,
    Number(settings.grouping),
    field ? FIELD_GROUPING_SHARE : GROUPING_SHARE,
  )
  const autoGrouping = !grouping.options.includes(Number(settings.grouping))
  // 成交量场自动时档位由画家按 K 线挑（报价变了不跟着变）；价格的小数位跟着它在用的那一档。
  const fieldStep = field && autoGrouping ? status.step : null
  const step = fieldStep ?? grouping.step
  const interval = String(settings.barInterval)
  const host = usePanelHost()
  const trading = usePanelTrading(ctx, symbol, instrument, price)
  const book = canTradeHeatmap(settings)
  const enabled = book && settings.heatmapTrading === true
  const root = useRef<HTMLDivElement>(null)
  const forceStop = useStopKey(enabled, root)
  const lastAct = useRef(0),
    cancelGesture = useRef<(() => void) | null>(null)
  const account = trading.account?.id
  const view = (element: HTMLElement): HeatmapView => ({
    ...(book
      ? {
          trade: {
            enabled,
            forceStop,
            account,
            precision,
            buy: t`左键买入`,
            sell: t`右键卖出`,
            limit: t`限价`,
            stop: t`止损`,
            lines: [
              ...trading.marks.map((m) => ({
                id: m.id,
                ticks: m.ticks,
                side: m.side,
                label: [
                  m.side === 'buy' ? t`买入` : t`卖出`,
                  m.leg === 'takeProfit' ? t`止盈` : m.stop || m.leg === 'stopLoss' ? t`止损` : t`限价`,
                  m.qty,
                ].join(' '),
              })),
              ...(account
                ? heldBooks(host.execution, account, symbol).flatMap((row) =>
                    row.avgPrice
                      ? [
                          {
                            ticks: Number(row.avgPrice) / grouping.tick,
                            side: Number(row.qty) > 0 ? ('buy' as const) : ('sell' as const),
                            label: [
                              Number(row.qty) > 0 ? t`多头` : t`空头`,
                              t`持仓均价`,
                              Math.abs(Number(row.qty)),
                            ].join(' '),
                          },
                        ]
                      : [],
                  )
                : []),
            ],
          },
        }
      : {}),
    source: field ? 'volumeField' : settings.source === 'orders' ? 'orders' : 'book',
    field: {
      grouping: autoGrouping ? null : grouping.step,
      interval,
      wickWeight: Number(settings.wickWeight),
      window: Number(settings.profileBars),
      valueArea: Number(settings.valueArea) / 100,
    },
    tick: grouping.tick,
    step: grouping.step,
    decimals: priceDecimals(tick, precision, step),
    palette: String(settings.palette),
    lowerPercentile: Number(settings.lowerCutoff),
    upperPercentile: Math.max(Number(settings.upperCutoff), Number(settings.lowerCutoff)),
    heatmap: settings.heatmap === true,
    bubbles: settings.bubbles === true,
    bestPrices: settings.bestPrices === true,
    depth: settings.depth === true,
    volume: settings.volume === true,
    volumeMode: VOLUME_MODES.includes(settings.volumeMode as VolumeMode)
      ? (settings.volumeMode as VolumeMode)
      : 'split',
    volumeByDelta: settings.volumeByDelta === true,
    lastPrice: settings.lastPrice === true,
    cvd: settings.cvd === true,
    bubbleSize: Number(settings.bubbleSize),
    clustering: Number(settings.clustering),
    bubbleCalc: settings.bubbleCalc === 'volume' ? 'volume' : 'delta',
    bubbleFill: settings.bubbleFill === 'dominant' ? 'dominant' : 'pie',
    mode: settings.mode === '3d' ? '3d' : '2d',
    tradingDay,
    orderTexts: {
      loading: t`正在从交易日开盘重建逐笔委托盘口`,
      gap: t`逐笔委托续传有缺口，正在从交易日开盘重建盘口`,
      failed: t`逐笔委托历史没取到：${'{error}'}。连接恢复后重取`,
      noDay: t`不知道这个品种的交易日从几点开始，没法从开盘重建盘口`,
    },
    legend: settings.legend === true,
    names: { last: t`最新`, bid: t`买一`, ask: t`卖一` },
    fieldNames: { poc: t`POC`, valueHigh: t`VAH`, valueLow: t`VAL` },
    colors: readColors(element),
    font: canvasFont(element, 'caption', 'mono'),
  })

  useEffect(() => {
    heatmapFollowing.setState((state) => ({ ...state, [instance.id]: status.following }))
  }, [instance.id, status.following])
  useEffect(() => () => heatmapFollowing.setState(({ [instance.id]: _gone, ...rest }) => rest), [instance.id])
  useEffect(() => {
    heatmapSteps.setState(({ [instance.id]: _old, ...rest }) =>
      fieldStep === null ? rest : { ...rest, [instance.id]: fieldStep },
    )
  }, [instance.id, fieldStep])
  useEffect(() => () => heatmapSteps.setState(({ [instance.id]: _gone, ...rest }) => rest), [instance.id])

  // 面板有焦点时的热键（键在快捷键表里）；改设置走 dispatch，跟工具条、设置窗口同一条路。
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const action = matchHotkey(event, ['heatmap'])
    if (action === null) return
    event.preventDefault()
    const key = action === 'heatmap.toggleHeatmap' ? 'heatmap' : 'bestPrices'
    ctx.dispatch({ type: 'set', key, value: settings[key] !== true })
  }

  return (
    <div
      ref={root}
      className="kc-heatmap"
      tabIndex={-1}
      onPointerCancelCapture={() => cancelGesture.current?.()}
      onKeyDown={onKeyDown}
      data-following={status.following}
      data-span={status.span}
      data-px-per-level={status.pxPerLevel.toFixed(2)}
    >
      <PaintSurface
        // 换数据来源要重新订阅：画家按创建时的来源取数，换了就重建。
        key={String(settings.source)}
        kind={HEATMAP_PAINTER}
        source={source}
        symbol={symbol}
        view={view}
        wheel
        pointer
        secondary={enabled || settings.mode === '3d'}
        onStatus={(next) => {
          const state = next as HeatmapStatus
          setStatus(state)
          if (state.act && state.act.seq > lastAct.current) {
            lastAct.current = state.act.seq
            if (enabled) trading.act(state.act)
          }
        }}
        onHandle={(handle) => {
          lastAct.current = 0
          cancelGesture.current = handle ? () => handle.input({ type: 'command', name: 'cancel-gesture' }) : null
          if (handle)
            heatmapViews.set(instance.id, { live: () => handle.input({ type: 'command', name: HEATMAP_LIVE }) })
          else heatmapViews.delete(instance.id)
        }}
        className="kc-heatmap-plot"
        canvasClassName="kc-heatmap-canvas"
        label={field ? t`${code} 成交量场` : t`${code} 订单簿热力图`}
        description={field ? volumeFieldSummary(status, price, precision) : heatmapSummary(status, price, precision)}
        describeEvery={HEATMAP_SUMMARY_MS}
        title={
          status.live
            ? undefined
            : field
              ? t({ message: '实时 K 线未连上', context: 'tooltip' })
              : t({ message: '实时订单簿未连上', context: 'tooltip' })
        }
      >
        {settings.legend === true && status.ready && status.gpuError === null && (
          <HeatmapLegend
            source={field ? 'volumeField' : 'book'}
            palette={String(settings.palette)}
            lowerCutoff={Number(settings.lowerCutoff)}
            upperCutoff={Math.max(Number(settings.upperCutoff), Number(settings.lowerCutoff))}
            heatmap={settings.heatmap === true}
            depth={!field && settings.depth === true}
            bubbles={!field && settings.bubbles === true}
            volume={settings.volume === true}
            cvd={!field && settings.cvd === true}
            bubbleCalc={settings.bubbleCalc === 'volume' ? 'volume' : 'delta'}
            mode={settings.mode === '3d' ? '3d' : '2d'}
            legend={status.legend}
            unit={unit}
            folded={legendFolded}
            onFold={() => setLegendFolded((folded) => !folded)}
            onHide={() => ctx.dispatch({ type: 'set', key: 'legend', value: false })}
          />
        )}
        {status.gpuError !== null ? (
          <PanelState tag={t`不支持`} title={t`这个浏览器画不了热力图`}>
            <p>{t`热力图要 WebGL2：${gpuError}`}</p>
          </PanelState>
        ) : settings.source === 'orders' && !status.live && status.notice !== null ? (
          // 逐笔委托是有状态的增量：重建中、有缺口、历史没取到时盘口不完整，盖住不给看（#2638）。
          <div className="kc-heatmap-unavailable">
            <PanelState tag={t`未就绪`} title={t`逐笔委托盘口不可用`}>
              <p>{status.notice}</p>
            </PanelState>
          </div>
        ) : field && status.history === 'error' && !status.ready ? (
          <PanelErrorState tag={t`出错`} title={t`取不到 K 线`}>
            <p>{t`成交量场要这个品种的 K 线，数据源没给或计算模块没加载`}</p>
          </PanelErrorState>
        ) : field && status.history === 'ready' && !status.ready ? (
          <PanelState tag={t`没有 K 线`} title={t`这个周期还没有 K 线`}>
            <p>{t`数据源没有 ${code} 的 ${interval} K 线，有新 K 线时会自动画，也可以换个周期`}</p>
          </PanelState>
        ) : (
          !status.ready && <PanelState tag={t`加载中`} title={field ? t`正在取 K 线` : t`正在等订单簿`} />
        )}
        {field && status.ready && <FieldNotes status={status} />}
      </PaintSurface>
      {enabled && (
        <>
          <TradeBar ctx={ctx} symbol={symbol} trading={trading} positionOnly={false} />
          <QuickTrade ctx={ctx} symbol={symbol} trading={trading} base={instrument.base} />
        </>
      )}
    </div>
  )
}

/** 成交量场画着的时候要知道的事：重取失败（画的是之前的）、有根没画全。 */
export function FieldNotes({ status }: { status: HeatmapStatus }) {
  const notes: string[] = []
  if (status.history === 'error') notes.push(t`K 线重取失败：画的是之前取到的，实时照常更新`)
  if (status.clipped > 0) {
    const count = status.clipped
    notes.push(t`有 ${count} 根没画全；价位合并调粗些或用自动可画全`)
  }
  if (notes.length === 0) return null
  return (
    <div className="kc-heatmap-note" role="status">
      {notes.join(' · ')}
    </div>
  )
}
