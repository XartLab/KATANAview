// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { createChart, type ChartApi, type PriceLine } from '@katanaview/chart'
import type { Excursion, Trip } from '@katanaview/ledger'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { DataSource } from '../../connections/source-types'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { CHART_LIMIT, chartWindow, tripLines, tripMarkers, type TripLine } from './trip-chart'

// 单笔页内嵌的静态图（#578，决策记录 0027「图第一版静态」）：开仓前后的 K 线，画这一笔每一步的进出场箭头、开仓 / 平仓均价线、
// 最大浮亏 / 最大浮盈出现的价位线。不接实时、不回放；点「在图上看」才取行情建图。
// 为什么内嵌而不是去驱动工作区里的图：面板之间只经 PanelHost / dispatch 联系（0003），而工作区里的图是用户自己在看的（品种、周期、回放都是
// 它的状态），为看一笔去改它会弄乱用户的图；TradeOverlay 也只在回放品种上画线。内嵌的图自带数据，互不影响，也是 TraderSync 单笔页的做法。

type Loaded =
  | { state: 'loading' }
  | { state: 'failed'; text: string }
  | { state: 'ready'; from: number; to: number; frame: string }

const css = (element: Element, name: string, fallback: string) =>
  getComputedStyle(element).getPropertyValue(name).trim() || fallback

export function TripChart({
  trip,
  source,
  excursion,
  places,
  label,
}: {
  trip: Trip
  source: DataSource
  /** 有行情算出来的 MAE / MFE（没有就不画那两条线）。 */
  excursion: Excursion | null
  places: { price: number | null; qty: number | null }
  label: string
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const host = useRef<HTMLDivElement>(null)
  const [api, setApi] = useState<ChartApi | null>(null)
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' })
  const [range, setRange] = useState<{ from: number; to: number } | null>(null)
  const lines = useRef(new Map<string, PriceLine>())

  const markers = useMemo(() => tripMarkers(trip, places.qty), [trip, places.qty])
  const levels = useMemo(() => tripLines(trip, excursion), [trip, excursion])

  // 建图 + 取行情
  useEffect(() => {
    const element = host.current
    if (!element) return
    const chart = createChart(element, {
      precision: places.price ?? undefined,
      grid: 'horizontal',
      timeZone: zone,
      volume: { visible: false },
      lastPrice: { line: false, label: 'off', countdown: false, pulse: false, momentum: false },
      maxima: 'off',
      buttons: { navigation: 'hover', pane: 'hidden' },
      colors: {
        background: css(element, '--bg-100', '#0b0d10'),
        up: css(element, '--pnl-up', '#2ebd85'),
        down: css(element, '--pnl-down', '#f6465d'),
      },
    })
    setApi(chart)
    const abort = new AbortController()
    const window = chartWindow(trip, source.now())
    if (!window) {
      setLoaded({ state: 'failed', text: t`这一笔持仓太久，画不下。` })
    } else {
      source
        .feed()
        .getBars({
          symbol: trip.instrument,
          interval: window.frame,
          start: window.from - window.ms,
          end: window.to,
          limit: CHART_LIMIT,
          signal: abort.signal,
        })
        .then(
          (bars) => {
            if (abort.signal.aborted) return
            if (bars.length === 0) {
              setLoaded({ state: 'failed', text: t`行情源没有这一笔前后的 K 线（超出回溯范围）。` })
              return
            }
            chart.mainSeries().setData(bars)
            chart.setVisibleTimeRange({ from: bars[0].time, to: bars[bars.length - 1].time })
            setLoaded({ state: 'ready', from: bars[0].time, to: bars[bars.length - 1].time, frame: window.frame })
          },
          (error: unknown) => {
            if (!abort.signal.aborted)
              setLoaded({
                state: 'failed',
                text: t`K 线没取到（${error instanceof Error ? error.message : String(error)}）`,
              })
          },
        )
    }
    const stop = chart.subscribeVisibleRange(() => setRange(chart.visibleTimeRange()))
    const entries = lines.current
    return () => {
      abort.abort()
      stop()
      entries.clear()
      setApi(null)
      chart.remove()
    }
    // 一笔一张图：换了一笔或数据源才重建；时区、精度变了走下面的 applyOptions
    // oxlint-disable-next-line react/exhaustive-deps
  }, [trip.id, source])

  useEffect(() => {
    api?.applyOptions({ timeZone: zone })
  }, [api, zone])

  useEffect(() => {
    if (api && loaded.state === 'ready') api.setFillMarkers(markers)
  }, [api, loaded.state, markers])

  useEffect(() => {
    if (!api || loaded.state !== 'ready' || !host.current) return
    const element = host.current
    const tone: Record<TripLine['tone'], string> = {
      entry: css(element, '--signal-blue', '#4fa3ff'),
      exit: css(element, '--ink-100', '#e6e8ea'),
      up: css(element, '--pnl-up', '#2ebd85'),
      down: css(element, '--pnl-down', '#f6465d'),
    }
    const entries = lines.current
    for (const line of levels) {
      const options = { price: line.price, color: tone[line.tone], title: line.title, lineStyle: 'dashed' as const }
      const existing = entries.get(line.id)
      if (existing) existing.applyOptions(options)
      else entries.set(line.id, api.createPriceLine(options))
    }
    for (const [id, line] of entries)
      if (!levels.some((item) => item.id === id)) {
        line.remove()
        entries.delete(id)
      }
  }, [api, loaded.state, levels])

  return (
    <div className="kc-jr-trip-chartbox">
      <div ref={host} className="kc-jr-trip-chart" role="group" aria-label={label} />
      {loaded.state === 'loading' && <p className="kc-jr-trip-hint">{t`正在取 K 线…`}</p>}
      {loaded.state === 'failed' && (
        <p className="kc-jr-error" role="status">
          {loaded.text}
        </p>
      )}
      {loaded.state === 'ready' && (
        <>
          <p
            className="kc-jr-trip-hint"
            data-testid="trip-chart-range"
            data-from={range?.from ?? loaded.from}
            data-to={range?.to ?? loaded.to}
          >
            {t`图上 ${formatDateTime(range?.from ?? loaded.from, zone)} 至 ${formatDateTime(range?.to ?? loaded.to, zone)}，${loaded.frame} K 线`}
          </p>
          {/* 箭头和线画在画布上，读屏和测试看不到：同一份文字再放一份（视觉上隐藏），跟图上交易线一样 */}
          <ul className="kc-visually-hidden" aria-label={t`图上的进出场标记与价位线`}>
            {markers.map((marker) => (
              <li key={marker.id}>
                {marker.side === 'buy' ? t`买` : t`卖`} {marker.qty} @ {marker.price}{' '}
                {formatDateTime(marker.time, zone)}
              </li>
            ))}
            {levels.map((line) => (
              <li key={line.id}>
                {line.title} {line.price}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
