// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartApi } from '@katanaview/chart'
import { useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react'
import { isCompareMember } from '../kit/compare-link'
import { usePanelHost } from '../kit/host'
import { useHoverPriceChannel } from '../kit/use-hover-price'
import type { ChartFeatureEnv } from './feature-env'
import { barContaining, latestWindow, rangeToTimes, timesToRange } from './group-sync'
import { crosshairOptions } from './shared'
import { isIntradayMode } from './intraday/intraday-view'

// 联动组内同步十字线与可见时间范围（TradingView 的 Sync in layout、ATAS 的 Sync Crosshair）。
// 两样都是视图状态：十字线随鼠标每秒几十次，范围拖动时每帧一次，所以不进存档，也不走 ctx.dispatch / panelAction
// （那会写存储、记修改），走宿主的短暂通道 host.link（kit/link-bus.ts）。谁在同一组、开关开没开由宿主定，这里不查别的面板。
// 链接价格轴（ATAS 的 Link Price Axis，help.atas.net「Link Price Axis」，2026-10-11 读）：帮助里的目的是「同一价位在同一水平线上」，
// 用来对照同一品种在不同周期的图、热力图、SmartDOM；帮助里是在一个窗口里并排的几个模块之间手动选邻居去链，没有联动组的概念，
// 也没写不同品种怎么办。这里照 issue #233 的建议套进联动组：同组、两边都开了「链接价格轴」、同品种才联动（不同品种价格不可比），
// 价格范围（低、高）走同一条短暂通道，不另开一条（ADR 0012）。ATAS 的 Display Price Panel（只留一张图的价格轴）不在这一条里。
// 防回声：十字线靠引擎事件的 external 标记，别人摆给我的不再发出去；范围靠「摆好之后的样子」，跟它一样的变化不发。

/**
 * 多股对比开页时日 K 看最近几根：120 根约半年日线（同 TSP 个股日 K 默认的 6 个月，#2662 的注记）；右边留 5 根空，同引擎默认的 rightOffset。
 */
const COMPARE_WINDOW_BARS = 120
const COMPARE_WINDOW_PAD = 5

/** 可见范围现在的样子，只用来认出「没变」（摆给别人的范围引起的变化不该再发回去）。 */
function viewKey(chart: ChartApi): string {
  const range = chart.visibleLogicalRange()
  return range ? `${range.from.toFixed(3)}:${range.to.toFixed(3)}` : ''
}

/** 绘图区的宽：图宽扣掉左右价格轴（价格轴随标签变宽时，绘图区变窄、可见范围的一端跟着挪，这不是拖动）。 */
function plotWidth(chart: ChartApi): number {
  const main = chart.panes()[0]
  return chart.element.clientWidth - (main ? main.left + main.right : 0)
}

export function useGroupSync({ api: chart, ctx, symbol: chartSymbol, replay }: ChartFeatureEnv) {
  const host = usePanelHost()
  const id = ctx.instance.id
  // 多股对比的成员（#3005，kit/compare-link.ts）不进联动组也收发十字线与范围：宿主把同页的成员算作同伴（品种不同只画竖线、范围按时刻对）。
  const linked = ctx.instance.group !== null || isCompareMember(ctx.instance)
  // 光标设成圆点、箭头的图不画十字线，也就不发不收（ATAS：只在开了十字线的图之间同步）。
  const normalCursor = crosshairOptions(ctx.settings).mode === 'normal'
  const crosshairOn = linked && ctx.sync.crosshair && normalCursor
  const hoverPriceOn = ctx.instance.group !== null && normalCursor && chartSymbol !== null
  const hoverOwned = useRef(false)
  // 分时模式的图（K16）不收发可见范围：它的横轴由看几天、看哪一天摆定（use-intraday-window.ts），收了别的图的范围会被拨走，
  // 发出去会把同组的日线图摆成只剩几根。同组的几张分时靠交易日（tradeDate）对齐到同一天，不靠范围。
  const timeOn = linked && ctx.sync.time && !isIntradayMode(ctx.settings)
  const priceAxisOn = linked && ctx.settings.linkPriceAxis === true
  // 多股对比的日 K（#3005）开页时各自按同一个规则摆（最新一根右对齐、同样的根数），再把这段时间发给同页的别的成员：
  // 开页就是同一段日子，不用先拖一下。各只默认的可见范围本来就各算各的（价格轴宽度、柱数不同就差开）。
  const alignOnLoad = timeOn && isCompareMember(ctx.instance)
  const symbol = useEffectEvent(() => ctx.instance.symbol)

  useEffect(() => {
    if (!chart || !crosshairOn) return
    let sent = false
    const stopEvents = chart.subscribeCrosshair((event) => {
      // 别人摆给我的十字线：不再发出去，不然两张图互相摆下去。
      if (event.external) return
      if (event.bar === null) {
        if (!sent) return
        sent = false
        host.link.publish(id, { type: 'crosshair', at: null })
        return
      }
      sent = true
      // 价格是那一格价格轴上的值，只有在主图上才是这个品种的价格。
      const price = event.pane === 'main' ? event.price : null
      host.link.publish(id, { type: 'crosshair', at: { time: event.bar.time, symbol: symbol(), price } })
    })
    const stopLink = host.link.subscribe(id, (message) => {
      if (message.type !== 'crosshair') return
      const at = message.at
      const bars = chart.mainSeries().bars()
      const index = at ? barContaining(bars, at.time, chart.options().intervalMs) : -1
      if (!at || index < 0) {
        chart.setCrosshair(null)
        return
      }
      // 同品种连价格横线一起画，不同品种只画竖线；时间落到包含那一刻的柱。
      hoverOwned.current = false
      const samePrice = at.symbol !== null && at.symbol === symbol()
      chart.setCrosshair({ time: bars[index].time, price: samePrice ? at.price : null })
    })
    return () => {
      stopEvents()
      stopLink()
      // 光标还在这张图上就拆掉（换品种重建、关了开关）：告诉同组的图收起十字线。
      if (sent) host.link.publish(id, { type: 'crosshair', at: null })
    }
  }, [chart, host, id, crosshairOn])

  // OpenMarket 回测说明（#3149，2026-12-25）：报告只指向来源图。setCrosshair 精确匹配时间，
  // 不移动视口，不给权益值画价格横线。另一份报告接手后，旧报告卸载不能清掉它。
  const workspaceId = ctx.workspaceId
  useLayoutEffect(() => {
    if (!chart || !normalCursor || replay) return
    let owner: string | null = null
    const stop = host.link.subscribe(id, (message) => {
      if (message.type === 'crosshair' && crosshairOn) owner = null
      if (message.type !== 'reportTime' || message.workspaceId !== workspaceId || message.symbol !== chartSymbol) return
      if (message.time === null && message.reportId !== owner) return
      owner = message.time === null ? null : message.reportId
      if (message.time !== null) hoverOwned.current = false
      chart.setCrosshair(message.time === null ? null : { time: message.time, price: null })
    })
    // 换品种或进入回放时立即清掉旧时间。layout 的清理早于 LiveChart 销毁引擎。
    return () => {
      stop()
      if (owner !== null) chart.setCrosshair(null)
    }
  }, [chart, host, id, workspaceId, chartSymbol, normalCursor, replay, crosshairOn])

  const publishHoverPrice = useHoverPriceChannel(ctx, hoverPriceOn ? chartSymbol : null, (price) => {
    if (!chart || !hoverPriceOn) return
    if (price !== null) {
      hoverOwned.current = true
      chart.setCrosshair({ time: null, price })
    } else if (hoverOwned.current) {
      hoverOwned.current = false
      chart.setCrosshair(null)
    }
  })

  useEffect(() => {
    if (!chart || !hoverPriceOn) return
    return chart.subscribeCrosshair((event) => {
      if (event.external) return
      publishHoverPrice(event.pane === 'main' ? event.price : null)
    })
  }, [chart, hoverPriceOn, publishHoverPrice])

  // 不同步了（关了开关、出了联动组、改成圆点或箭头光标）：收起别人摆在这张图上的十字线。
  // 普通 effect 的清理可能晚于 LiveChart 销毁引擎，因此在同步状态改变后处理。
  useEffect(() => {
    if (chart && !crosshairOn && !hoverOwned.current) chart.setCrosshair(null)
  }, [chart, crosshairOn])
  useEffect(() => {
    if (chart && !hoverPriceOn && hoverOwned.current) {
      hoverOwned.current = false
      chart.setCrosshair(null)
    }
  }, [chart, hoverPriceOn])

  useEffect(() => {
    if (!chart || !timeOn) return
    let seen = viewKey(chart)
    let count = chart.mainSeries().bars().length
    let width = plotWidth(chart)
    // 开页时摆一次：数据到了（柱数从 0 变多，或挂上时已经有柱）就摆，摆完把这段时间发出去；之后只跟着同步走。
    let aligned = !alignOnLoad
    const align = () => {
      const bars = chart.mainSeries().bars()
      const range = latestWindow(bars.length, COMPARE_WINDOW_BARS, COMPARE_WINDOW_PAD)
      if (!range) return
      aligned = true
      chart.setVisibleLogicalRange(range)
      seen = viewKey(chart)
      const times = rangeToTimes(bars, chart.options().intervalMs, range)
      if (times) host.link.publish(id, { type: 'range', ...times })
    }
    if (!aligned && count > 0) align()
    const stopRange = chart.subscribeVisibleRange((event) => {
      if (!aligned && event.count > 0) {
        count = event.count
        width = plotWidth(chart)
        align()
        return
      }
      // 来了新柱、补了历史、绘图区变宽变窄（改了图的大小、价格轴随标签变宽）引起的挪动不发：每张图自己会跟着最新一根走，
      // 发出去只会一次次拨偏，同组的图也会被摆成这张的时间窗。
      const passive = event.count !== count || plotWidth(chart) !== width
      count = event.count
      width = plotWidth(chart)
      const now = viewKey(chart)
      const changed = now !== seen
      seen = now
      if (passive || !changed) return
      const range = chart.visibleLogicalRange()
      const times = range && rangeToTimes(chart.mainSeries().bars(), chart.options().intervalMs, range)
      if (times) host.link.publish(id, { type: 'range', ...times })
    })
    const stopLink = host.link.subscribe(id, (message) => {
      if (message.type !== 'range') return
      const range = timesToRange(chart.mainSeries().bars(), chart.options().intervalMs, message)
      if (range) chart.setVisibleLogicalRange(range)
      // 刚按组里的范围摆好：它引起的变化是回声，不发回去。
      seen = viewKey(chart)
    })
    return () => {
      stopRange()
      stopLink()
    }
  }, [chart, host, id, timeOn, alignOnLoad])

  useEffect(() => {
    if (!chart || !priceAxisOn) return
    const group = ctx.instance.group
    const linkedSymbol = ctx.instance.symbol
    const send = (range: { low: number; high: number } | null) => {
      if (!range) return
      // 别人摆给我的范围引起的变化引擎不会再发出来，所以不会互相回声。
      host.link.publish(id, { type: 'priceRange', symbol: symbol(), low: range.low, high: range.high })
    }
    const stopRange = chart.subscribeVisiblePriceRange(send)
    send(chart.visiblePriceRange())
    const stopLink = host.link.subscribe(id, (message) => {
      if (message.type === 'priceRangeAsk' && message.symbol === symbol()) send(chart.visiblePriceRange())
      if (message.type !== 'priceRange') return
      // 只跟同品种的图：不同品种价格不可比，联动没有意义。
      if (message.symbol === null || message.symbol !== symbol()) return
      chart.setVisiblePriceRange({ low: message.low, high: message.high })
    })
    return () => {
      stopRange()
      stopLink()
      if (group && linkedSymbol) host.link.publish(id, { type: 'priceRangeEnd', group, symbol: linkedSymbol })
    }
  }, [chart, host, id, priceAxisOn, ctx.instance.group, ctx.instance.symbol])
}
