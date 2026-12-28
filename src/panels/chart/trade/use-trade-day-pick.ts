// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, ChartApi, ChartPrimitive, PrimitiveHost } from '@katanaview/chart'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { isCompareMember } from '../../kit/compare-link'
import type { PanelContext } from '../../kit/types'
import { useReplayMode } from '../../kit/replay/replay-mode'
import { drawingLayers } from '../drawings/chart-drawings'
import type { ChartFeatureEnv } from '../feature-env'
import { loadChartHistory } from '../timeframe/go-to'
import { centeredOn } from '../timeframe/go-to-date'
import { tradeDateOf } from '../intraday/intraday-days'
import { isIntradayMode } from '../intraday/intraday-view'

// 日线图上选交易日（K16，#2671；复盘吧 Z97「点 K 线换那一天的分时」）：在联动组里的日线图上单击一根 K 线，
// 写这张图的交易日（tradeDate，带同步通道），同组的分时图转到那一天（use-intraday-window.ts）；选中的那根画一道底色。
// 选中后 ←/→ 挪一天（ChartBody 的快捷键在日线图有选中日时改走 stepPickedDay），挪出视野时图跟着滚。
// 单击而不是双击：双击 K 线已经是「打开设置」（use-settings-on-double-click.ts）。TSP 的个股预览也是单击日 K 选日
// （frontend/src/components/StockPanel.tsx 的 onDateClick，2026-12-05 读，MIT）。
// 点在绘图、交易线这些可画层上（hovered 不空）、拿着绘图工具、回放选起点时不算。点最新那根是「回到最近一个交易日」（tradeDate 清空）。

/**
 * 这张图是不是能选交易日的日线图：进了联动组或是多股对比的成员（都不是的话选了也没人跟；多股对比里点一只的日 K，
 * 同页所有分时都换到那天，#3005）、时间柱、日线、不在分时模式。
 */
export const picksTradeDay = (ctx: PanelContext): boolean =>
  (ctx.instance.group !== null || isCompareMember(ctx.instance)) &&
  ctx.settings.barType === 'time' &&
  ctx.settings.timeframe === 'D' &&
  !isIntradayMode(ctx.settings)

/** 日线的柱时间是交易日的 UTC 0 点（#193），日期直接读。 */
const dateOf = (bar: Pick<Bar, 'time'>) => new Date(bar.time).toISOString().slice(0, 10)

function indexOfDate(bars: readonly Bar[], date: string): number {
  for (let index = bars.length - 1; index >= 0; index--) if (dateOf(bars[index]) === date) return index
  return -1
}

/** 写交易日：最新那一根写空串（最近一个交易日）。 */
function pick(ctx: PanelContext, bars: readonly Bar[], index: number) {
  const value = index === bars.length - 1 ? '' : dateOf(bars[index])
  if (value !== (ctx.settings.tradeDate ?? '')) ctx.dispatch({ type: 'set', key: 'tradeDate', value })
}

/**
 * ←/→ 挪选中的交易日一根（日线图上有选中日时）；挪到的那根不在视野里就把图滚过去。挪了返回 true（调用方拦下这个键），
 * 不是能选日的图或没有选中日返回 false（键照旧滚图）。
 */
export function stepPickedDay(ctx: PanelContext, chart: ChartApi | null | undefined, step: -1 | 1): boolean {
  const date = tradeDateOf(ctx.settings.tradeDate)
  if (!chart || date === null || !picksTradeDay(ctx)) return false
  const bars = chart.mainSeries().bars()
  const at = indexOfDate(bars, date)
  if (at < 0) return false
  const next = Math.min(bars.length - 1, Math.max(0, at + step))
  pick(ctx, bars, next)
  const range = chart.visibleLogicalRange()
  if (range && offscreen(next, range)) chart.scrollBars(step)
  return true
}

const offscreen = (index: number, range: { from: number; to: number }) =>
  index < range.from + 0.5 || index > range.to - 0.5

/**
 * 交易日换了（多半是别的面板换的，#2423 整页换日）：那根不在视野里就挪到正中，看得见的根数不变；看得见就不动。
 * date 是 null（回到最近一个交易日）看最新那根。柱还没到、或这天比已经到的柱都早（更早的历史还没分页到）返回 false（到了再办）；
 * 这天在已到的柱之内或之后但没有柱就不动。
 */
export function revealDay(chart: ChartApi, date: string | null): boolean {
  const bars = chart.mainSeries().bars()
  const range = chart.visibleLogicalRange()
  if (bars.length === 0 || !range || (date !== null && date < dateOf(bars[0]))) return false
  const at = date === null ? bars.length - 1 : indexOfDate(bars, date)
  if (at >= 0 && offscreen(at, range)) chart.setVisibleLogicalRange(centeredOn(at, range))
  return true
}

/**
 * 跟着别处换的交易日走：换过日子还没挪进视野（柱没到）就记着，到了再办；办过一次就不再管，之后用户自己拖走不拽回来。
 * 那天比图上最早一根还早时没人往左拖就不会分页，经 load 替它补到那天。
 */
export function dayFollower(load: (time: number) => void) {
  let shown: string | null = null
  let pending = false
  let asked = false
  return (chart: ChartApi, date: string | null) => {
    if (date !== shown) {
      shown = date
      pending = true
      asked = false
    }
    if (!pending) return
    if (revealDay(chart, date)) pending = false
    // 一次选日只请求一次；请求发出后柱到了序号一变再走到这里。
    else if (date !== null && !asked && chart.mainSeries().bars().length > 0) {
      asked = true
      load(Date.parse(`${date}T00:00:00Z`))
    }
  }
}

/** 选中那根的底色：一道跟柱同宽（至少 5 像素）的淡色竖带，每格都画，画在 K 线下面。 */
function pickedDayBand(): { primitive: ChartPrimitive; set(index: number | null): void } {
  let picked: number | null = null
  const hosts = new Set<PrimitiveHost>()
  return {
    primitive: {
      pane: 'all',
      layer: 'bottom',
      attached: (host) => void hosts.add(host),
      detached: () => hosts.clear(),
      draw(scope) {
        if (picked === null || picked < scope.visible.from - 1 || picked > scope.visible.to + 1) return
        const { ctx, dpr } = scope
        const width = Math.max(5, scope.barSpacing)
        const left = Math.round((scope.x(picked) - width / 2) * dpr)
        ctx.save()
        ctx.fillStyle = scope.options.colors.text
        ctx.globalAlpha = 0.16
        ctx.fillRect(left, 0, Math.round(width * dpr), scope.height * dpr)
        ctx.restore()
      },
    },
    set(index) {
      picked = index
      for (const host of hosts) host.requestUpdate()
    },
  }
}

export function useTradeDayPick({ api, ctx }: ChartFeatureEnv) {
  const on = picksTradeDay(ctx)
  const date = tradeDateOf(ctx.settings.tradeDate)
  const mode = useReplayMode()
  const replayPicking = mode?.owner === ctx.instance.id && mode.pick
  const band = useRef<ReturnType<typeof pickedDayBand> | null>(null)
  const click = useEffectEvent((chart: ChartApi, index: number | null, hovered: string | null) => {
    if (index === null || hovered !== null || replayPicking) return
    if (drawingLayers.get(ctx.instance.id)?.tool()) return
    pick(ctx, chart.mainSeries().bars(), index)
  })
  const mark = useEffectEvent((chart: ChartApi) => {
    const at = date === null ? -1 : indexOfDate(chart.mainSeries().bars(), date)
    band.current?.set(at < 0 ? null : at)
  })
  const [follower] = useState(() => dayFollower((time) => void loadChartHistory(ctx.instance.id, time)))
  const follow = useEffectEvent((chart: ChartApi) => follower(chart, date))

  useEffect(() => {
    if (!api || !on) return
    const created = pickedDayBand()
    band.current = created
    const detach = api.attachPrimitive(created.primitive)
    mark(api)
    const stopClick = api.subscribeClick((event) => click(api, event.index, event.hovered))
    // 补了历史、来了新柱，序号会变：按日期重新找那一根。
    let count = api.mainSeries().bars().length
    const stopRange = api.subscribeVisibleRange((event) => {
      if (event.count === count) return
      count = event.count
      mark(api)
      follow(api)
    })
    return () => {
      stopClick()
      stopRange()
      detach()
      band.current = null
    }
  }, [api, on])

  useEffect(() => {
    if (!api || !on) return
    mark(api)
    follow(api)
  }, [api, on, date])
}
