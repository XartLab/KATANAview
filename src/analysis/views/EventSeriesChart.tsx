// SPDX-License-Identifier: AGPL-3.0-only
import { createChart, eventFlagTarget, eventFlagsPrimitive, type Bar, type ChartApi } from '@katanaview/chart'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { useThemeRevision } from '../../styles/appearance'

// 带事件旗的序列图（#2423「分时 + 事件标注」）：用图表包画，旗子走图表包的可画层（primitives/event-flags.ts），不另做画布、不叠 HTML。
// 横轴是类目轴：第 i 点的 Bar.time 就是 i，timeFormatter 写回它的名字（时刻或日子）。缺的点不插值：那一段断开。

export type SeriesEvent = {
  /** 落在序列的第几行（横轴第几点）。 */
  index: number
  label: string
  /** 第二段字（如领涨股）。 */
  detail?: string
  /** 偏多（涨色）、偏空（跌色）或多空都有。 */
  tone?: 'up' | 'down' | 'mixed'
  /** 点一下做什么（如联动到板块）；没有就只是读。 */
  onPick?: () => void
}

type Line = { kind: 'line' | 'area' | 'bar'; values: readonly (number | null)[] }

/** 一条线的柱：缺的点不给柱，前一根记 gapAfter，线不连过去。 */
export function seriesBars(values: readonly (number | null)[]): Bar[] {
  const bars: Bar[] = []
  values.forEach((value, i) => {
    if (value === null) {
      const before = bars.at(-1)
      if (before) before.gapAfter = true
    } else bars.push({ time: i, open: value, high: value, low: value, close: value, volume: 0 })
  })
  return bars
}

/** 点中的旗或展开列表里的一条 → 那条事件的动作。 */
export function pickEvent(events: readonly SeriesEvent[], hit: string | null): void {
  const id = eventFlagTarget(hit)
  if (id !== null) events[Number(id)]?.onPick?.()
}

export function EventSeriesChart({
  labels,
  series,
  events,
  signed,
  formatTick,
  label,
}: {
  labels: readonly string[]
  series: readonly Line[]
  events: readonly SeriesEvent[]
  /** 涨跌幅：第一条线按 0 线上下分涨跌色。 */
  signed: boolean
  formatTick: (value: number) => string
  label: string | undefined
}) {
  const host = useRef<HTMLDivElement>(null)
  const chart = useRef<{ api: ChartApi; flags: ReturnType<typeof eventFlagsPrimitive> } | null>(null)
  // 回调与格式化每次渲染都是新的：经 ref 取最新的，不重建图。
  const latest = useRef({ labels, events, series, formatTick })
  useLayoutEffect(() => {
    latest.current = { labels, events, series, formatTick }
  })
  const theme = useThemeRevision()
  const shape = `${signed}|${series.map((line) => line.kind).join()}`
  const dataKey = JSON.stringify([labels, series.map((line) => line.values)])
  const eventKey = JSON.stringify(events.map((event) => [event.index, event.label, event.detail, event.tone]))

  useEffect(() => {
    const element = host.current
    if (!element) return
    const style = getComputedStyle(element)
    const css = (name: string) => style.getPropertyValue(name).trim()
    const up = css('--pnl-up')
    const down = css('--pnl-down')
    const api = createChart(element, {
      seriesType: series[0]?.kind === 'bar' ? 'histogram' : signed ? 'baseline' : (series[0]?.kind ?? 'line'),
      baselinePrice: signed ? 0 : null,
      grid: 'horizontal',
      volume: { visible: false },
      lastPrice: { line: false, label: 'off', countdown: false, pulse: false, momentum: false },
      maxima: 'off',
      // 悬停导航按钮压在图的下部，窄窗格里正盖住旗子列表的翻页行；这张图的一段是固定的，用不着平移缩放按钮。
      buttons: { navigation: 'hidden', pane: 'hidden' },
      timeScale: { rightOffset: 1, minBarSpacing: 0.1 },
      timeFormatter: (time) => latest.current.labels[time] ?? '',
      priceFormatter: (value) => latest.current.formatTick(value),
      colors: { background: css('--bg-100'), up, down, lineSeries: css('--series-1') },
    })
    const flags = eventFlagsPrimitive()
    api.attachPrimitive(flags.primitive)
    api.attachPrimitive(flags.tip)
    api.subscribeClick((event) => {
      if (!flags.click(event.hovered)) pickEvent(latest.current.events, event.hovered)
    })
    chart.current = { api, flags }
    // 横轴是固定的一段（分时的一整天）：窗格换宽后整段重新铺满，不然收窄只剩最后几分钟，前面的线和旗都出了视野。
    const resize = new ResizeObserver(() => api.fitContent())
    resize.observe(element)
    return () => {
      resize.disconnect()
      chart.current = null
      api.remove()
    }
    // shape、theme 变了图型和颜色要重读，整张重建。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shape, theme])

  useEffect(() => {
    const api = chart.current?.api
    const element = host.current
    if (!api || !element) return
    const [main, ...rest] = latest.current.series
    api.mainSeries().setData(seriesBars(main?.values ?? []))
    const added = rest.map((line, i) => {
      const color = getComputedStyle(element)
        .getPropertyValue(`--series-${(i % 6) + 2}`)
        .trim()
      const one = api.addSeries(line.kind === 'area' ? 'area' : 'line', { color })
      one.setData(seriesBars(line.values))
      return one
    })
    api.fitContent()
    return () => {
      // 整张图已经拿掉时（重建、卸载）不用逐条拿。
      if (chart.current?.api === api) for (const one of added) one.remove()
    }
  }, [dataKey, shape, theme])

  useEffect(() => {
    const element = host.current
    if (!element || !chart.current) return
    const style = getComputedStyle(element)
    const css = (name: string) => style.getPropertyValue(name).trim()
    const colors = { up: css('--pnl-up'), down: css('--pnl-down'), mixed: css('--ink-100') }
    const values = latest.current.series[0]?.values ?? []
    chart.current.flags.set(
      latest.current.events.map((event, i) => ({
        id: String(i),
        time: event.index,
        price: values[event.index] ?? null,
        label: event.label,
        detail: event.detail,
        at: latest.current.labels[event.index],
        color: colors[event.tone ?? 'mixed'],
      })),
    )
  }, [eventKey, dataKey, shape, theme])

  return <div ref={host} className="kc-an-series-events-chart" role="group" aria-label={label} />
}
