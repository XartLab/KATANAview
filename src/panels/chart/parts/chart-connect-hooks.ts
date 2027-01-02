// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { useSelector } from '@tanstack/react-store'
import { useMemo } from 'react'
import { attachDatafeed, type Adjust, type Datafeed, type ScaleSide } from '@katanaview/chart'
import { openSourceIds } from '../../../connections/connect/connection'
import { useDirectory } from '../../../connections/sources/data-sources'
import { sourceFor } from '../../../connections/sources/sources'
import type { DataSource } from '../../../connections/sources/source-types'
import { usePanelHost } from '../../kit/host'
import { useFlow } from '../../kit/paint/flow-client'
import { resolveSymbol, type ResolvedSymbol } from '../../kit/symbol/resolve-symbol'
import type { Layer, MenuEntry, PanelContext } from '../../kit/types'
import { alertItems } from '../alerts/alert-menu'
import { compareViews } from '../appearance/compare'
import { copyText } from '../copy-price'
import { liveDrawings } from '../drawings/chart-drawings'
import type { ReadoutMove } from '../hud/readout-mode'
import { liveCharts } from '../live-charts'
import { chartHitAt, type ChartConnect, type CompareFeed } from '../LiveChart'
import { chartRule, orderFlowWindow, priceStep, type PriceGrid } from '../shared'
import { connectChart, setViewNote } from '../timeframe/go-to'
import { attachTradeBars } from '../trade/trade-feed'

export const addAlert = (ctx: PanelContext, price?: number | null) =>
  ctx.instance.symbol &&
  ctx.openDialog({ type: 'alert', symbol: ctx.instance.symbol, ...(price != null ? { price } : {}) })

/** 右键那一处（图、图例的一行、一条画线）能加的提醒。 */
export function alertEntriesAt(
  ctx: PanelContext,
  source: Pick<DataSource, 'adjust'> | null,
  event: MouseEvent,
  drawing: string | null,
): MenuEntry[] {
  const { id } = ctx.instance
  const chart = liveCharts.get(id)
  if (!chart) return []
  const box = chart.element.getBoundingClientRect()
  const row = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-hover-layer]') : null
  return alertItems(ctx, source, chart, {
    x: event.clientX - box.left,
    y: event.clientY - box.top,
    hit: chartHitAt(id, event.clientX, event.clientY),
    legend: row?.dataset.hoverLayer ?? null,
    drawing: liveDrawings(id).find((item) => item.id === drawing) ?? null,
  })
}

/** 复制价格：剪贴板拒绝时在图右上角的说明牌上写原因（go-to.ts 的说明牌），不静默失败。 */
export function copyToClipboard(ctx: PanelContext, text: string) {
  void copyText(text).then((result) => {
    if (!result.ok) setViewNote(ctx.instance.id, result.message)
  })
}

/** 读数模式里这些键的意思（#474）；模式外 ←/→ 是滚动，其余不拦。 */
export const READOUT_KEYS: Partial<Record<string, ReadoutMove>> = {
  'chart.scrollLeft': 'prev',
  'chart.scrollRight': 'next',
  'chart.readout.first': 'first',
  'chart.readout.last': 'last',
  'chart.readout.back10': 'back10',
  'chart.readout.forward10': 'forward10',
}

export function compareNote(resolved: ResolvedSymbol): string | null {
  switch (resolved.state) {
    case 'ready':
    case 'idle':
      return null
    case 'serviceDown':
      return t`本机服务断了`
    case 'offline':
      return t`数据源没连接`
    case 'loading':
      return t`正在取品种目录…`
    case 'failed':
      return t`品种目录没取到`
    case 'unknown':
      return t`无此品种`
  }
}

/**
 * 比较的品种（#146）：图层 → 图上怎么画、接哪个数据源。
 * 时间柱跟主图同一个周期；非时间柱时用 1 分钟 K 线，引擎按时间并到主序列的柱上。
 */
export function useCompares(
  panelId: string,
  layers: readonly Layer[],
  interval: string,
  side: ScaleSide,
  adjust: Adjust,
): { feeds: CompareFeed[]; notes: ReadonlyMap<string, string> } {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const views = useMemo(() => compareViews(layers, side), [layers, side])
  const directory = useDirectory(views.length > 0 ? connections : [])
  return useMemo(() => {
    const notes = new Map<string, string>()
    const feeds = views.map((view): CompareFeed => {
      const resolved = resolveSymbol(view.symbol, sourceFor(view.symbol, connections, panelId), directory)
      const note = compareNote(resolved)
      if (note) notes.set(view.id, note)
      // 比较的品种跟主图同一种复权（它的数据源支持的话），百分比坐标下才比得齐。
      return resolved.state === 'ready'
        ? {
            ...view,
            interval,
            source: resolved.source.id,
            feed: resolved.feed,
            adjust: resolved.source.adjust === true ? adjust : 'none',
          }
        : { ...view, interval, source: null, feed: null, adjust: 'none' }
    })
    return { feeds, notes }
  }, [views, connections, directory, interval, panelId, adjust])
}

/**
 * 图表怎么接数据：时间柱接数据源（attachDatafeed）；非时间柱在订单流 Worker 里从逐笔建（要知道品种的最小价位）。
 * 接不了（没选品种、没连上、品种目录还没到、数据源里没有这个品种）时是 null。
 */
export function useChartConnect(
  ctx: PanelContext,
  source: string | null,
  feed: Datafeed | null,
  grid: PriceGrid | null,
  adjust: Adjust,
): ChartConnect | null {
  const flow = useFlow()
  const { settings, instance } = ctx
  const symbol = instance.symbol
  const id = instance.id
  const rule = chartRule(settings, ctx.instance.config.layers)
  // 周期只对接数据源的时间柱有用、加载天数只对从逐笔建的柱有用：改了另一边的不用重接。
  const interval = rule ? null : String(settings.timeframe)
  const ruleKey = JSON.stringify(rule)
  // Order Flow 一笔一根，只加载最近几分钟（不往前补）；别的从逐笔建的柱按加载天数。
  const since = orderFlowWindow(settings)
  const days = rule ? (since === null ? Math.max(1, Math.round(Number(settings.loadDays) || 1)) : 1) : 0
  // 价格步长（最小价位乘价位合并）只有从逐笔建的柱要：改价位合并时，接数据源 K 线的不用重接。
  const tick = rule ? priceStep(settings, grid) : null
  // 只有从逐笔建的柱用得上：接数据源 K 线时改它不用重接。
  const inferSide = rule !== null && settings.inferSide === true
  return useMemo(() => {
    if (!symbol || !feed || !source) return null
    // 区间快捷键换了周期后，新连接第一次 ready 时把等着的区间用上（go-to.ts）；接数据源的连接还能往前补历史。
    if (!rule)
      return (chart, onStatus) =>
        connectChart(id, interval!, symbol, onStatus, (report) =>
          attachDatafeed(chart, feed, { symbol, interval: interval!, adjust, offline: 'allow', onStatus: report }),
        )
    if (!flow || tick === null) return null
    const init = { source, symbol, rule, tickSize: tick, days, since, inferSide }
    const frame = settings.barType === 'time' ? String(settings.timeframe) : ''
    return (chart, onStatus) =>
      connectChart(id, frame, symbol, onStatus, (report) => ({ detach: attachTradeBars(chart, flow, init, report) }))
    // rule 每次渲染是新对象，按内容比。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, symbol, feed, source, interval, adjust, ruleKey, flow, tick, days, since, inferSide])
}
