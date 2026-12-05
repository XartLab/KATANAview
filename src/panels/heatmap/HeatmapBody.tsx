// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react'
import { createStore } from '@tanstack/react-store'
import { useEffect, useState, type KeyboardEvent } from 'react'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { tradingDayClockOf, type TradingDayClock } from '@katanaview/market/rules'
import { priceDecimals, resolveGrouping } from '../kit/grouping'
import { PaintSurface } from '../kit/PaintSurface'
import { missingReason } from '../kit/missing-reason'
import { PanelState } from '../kit/PanelState'
import { useResolvedSymbol } from '../kit/resolve-symbol'
import { SymbolState } from '../kit/SymbolState'
import type { PanelContext } from '../kit/types'
import { HeatmapLegend } from './HeatmapLegend'
import { amountUnitOf } from './heatmap-legend'
import { heatmapSummary } from './heatmap-summary'
import {
  HEATMAP_LIVE,
  HEATMAP_PAINTER,
  HEATMAP_SUMMARY_MS,
  VOLUME_MODES,
  type HeatmapColors,
  type HeatmapStatus,
  type HeatmapView,
  type VolumeMode,
} from './heatmap-view'
import { matchHotkey } from '../../hotkeys/match'
import { canvasFont } from '../kit/canvas-font'

// 热力图主体（主线程这一半）：热力、线、气泡与坐标轴都画在自己的画布上，在画图 Worker 里（heatmap-painter.ts）。
// 这里算画法参数、显示状态，把滚轮、指针、双击转过去。

/** 工具条的「回到实时」够不着主体，经这张表找到它（跟市场深度的「回到中间」一样）。 */
export const heatmapViews = new Map<string, { live(): void }>()
/** 各个热力图是不是正跟着实时走：工具条按它决定「回到实时」能不能点。 */
export const heatmapFollowing = createStore<Record<string, boolean>>({})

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
}

const css = (style: CSSStyleDeclaration, name: string) => style.getPropertyValue(name).trim()

/** 从元素上读颜色（Worker 读不到 CSS 变量）。 */
function readColors(element: Element): HeatmapColors {
  const style = getComputedStyle(element)
  return {
    background: css(style, '--bg-100'),
    axis: css(style, '--bg-100'),
    text: css(style, '--ink-100'),
    muted: css(style, '--ink-300'),
    grid: css(style, '--line-100'),
    ask: css(style, '--pnl-down-area'),
    bid: css(style, '--pnl-up-area'),
    buy: css(style, '--pnl-up-area'),
    sell: css(style, '--pnl-down-area'),
    now: css(style, '--ink-300'),
    crosshair: css(style, '--ink-200'),
    labelText: css(style, '--bg-000'),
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
  if (ctx.settings.source === 'orders' && !(feed.getOrderEvents && feed.subscribeOrderEvents)) {
    const why = missingReason(source, 'orders')
    return (
      <PanelState tag={t`不支持`} title={t`这个数据源不提供逐笔委托`}>
        <p>{t`逐笔委托模式要委托级的逐笔数据（A 股 L2）。在设置里把数据来源换回「盘口」。`}</p>
        {why && <p>{why}</p>}
      </PanelState>
    )
  }
  if (ctx.settings.source !== 'orders' && !feed.subscribeDepth) {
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
      precision={instrument.precision}
      unit={amountUnitOf(instrument)}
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
  const grouping = resolveGrouping(tick, price, Number(settings.grouping))
  const view = (element: HTMLElement): HeatmapView => ({
    tick: grouping.tick,
    step: grouping.step,
    decimals: priceDecimals(tick, precision, grouping.step),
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
    source: settings.source === 'orders' ? 'orders' : 'book',
    tradingDay,
    orderTexts: {
      loading: t`正在从交易日开盘重建逐笔委托盘口`,
      gap: t`逐笔委托续传有缺口，正在从交易日开盘重建盘口`,
      failed: t`逐笔委托历史没取到：${'{error}'}。连接恢复后重取`,
      noDay: t`不知道这个品种的交易日从几点开始，没法从开盘重建盘口`,
    },
    legend: settings.legend === true,
    names: { last: t`最新`, bid: t`买一`, ask: t`卖一` },
    colors: readColors(element),
    font: canvasFont(element, 'caption', 'mono'),
  })

  useEffect(() => {
    heatmapFollowing.setState((state) => ({ ...state, [instance.id]: status.following }))
  }, [instance.id, status.following])
  useEffect(() => () => heatmapFollowing.setState(({ [instance.id]: _gone, ...rest }) => rest), [instance.id])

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
      className="kc-heatmap"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      data-following={status.following}
      data-span={status.span}
      data-px-per-level={status.pxPerLevel.toFixed(2)}
    >
      <PaintSurface
        // 换数据来源要重新订阅：画家按创建时的来源取数，换了就重建。
        key={settings.source === 'orders' ? 'orders' : 'book'}
        kind={HEATMAP_PAINTER}
        source={source}
        symbol={symbol}
        view={view}
        wheel
        pointer
        secondary={settings.mode === '3d'}
        onStatus={(next) => setStatus(next as HeatmapStatus)}
        onHandle={(handle) => {
          if (handle)
            heatmapViews.set(instance.id, { live: () => handle.input({ type: 'command', name: HEATMAP_LIVE }) })
          else heatmapViews.delete(instance.id)
        }}
        className="kc-heatmap-plot"
        canvasClassName="kc-heatmap-canvas"
        label={t`${code} 订单簿热力图`}
        description={heatmapSummary(status, price, precision)}
        describeEvery={HEATMAP_SUMMARY_MS}
        title={status.live ? undefined : t({ message: '实时订单簿未连上', context: 'tooltip' })}
      >
        {settings.legend === true && status.ready && status.gpuError === null && (
          <HeatmapLegend
            palette={String(settings.palette)}
            lowerCutoff={Number(settings.lowerCutoff)}
            upperCutoff={Math.max(Number(settings.upperCutoff), Number(settings.lowerCutoff))}
            heatmap={settings.heatmap === true}
            depth={settings.depth === true}
            bubbles={settings.bubbles === true}
            volume={settings.volume === true}
            cvd={settings.cvd === true}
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
        ) : (
          !status.ready && <PanelState tag={t`加载中`} title={t`正在等订单簿`} />
        )}
      </PaintSurface>
    </div>
  )
}
