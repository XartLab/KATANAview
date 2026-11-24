// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react'
import { createStore } from '@tanstack/react-store'
import { useEffect, useState, type KeyboardEvent } from 'react'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { priceDecimals, resolveGrouping } from '../kit/grouping'
import { PaintSurface } from '../kit/PaintSurface'
import { missingReason } from '../kit/missing-reason'
import { PanelState } from '../kit/PanelState'
import { useResolvedSymbol } from '../kit/resolve-symbol'
import { SymbolState } from '../kit/SymbolState'
import type { PanelContext } from '../kit/types'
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
  gpuError: null,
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
  if (!feed.subscribeDepth) {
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
      tick={instrument.tickSize}
      price={quote?.last ?? null}
    />
  )
}

function HeatmapPlot({
  ctx,
  source,
  symbol,
  precision,
  tick,
  price,
}: {
  ctx: PanelContext
  source: string
  symbol: string
  precision: number
  tick: number
  price: number | null
}) {
  useLingui()
  const { settings, instance } = ctx
  const [status, setStatus] = useState<HeatmapStatus>(INITIAL)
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
        {status.gpuError !== null ? (
          <PanelState tag={t`不支持`} title={t`这个浏览器画不了热力图`}>
            <p>{t`热力图要 WebGL2：${gpuError}`}</p>
          </PanelState>
        ) : (
          !status.ready && <PanelState tag={t`加载中`} title={t`正在等订单簿`} />
        )}
      </PaintSurface>
    </div>
  )
}
