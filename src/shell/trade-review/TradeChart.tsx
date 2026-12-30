// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '@katana-ui/react'
import { createChart, type Bar, type ChartApi, type FillMarker, type TradeLink } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import { sourceFor } from '../../connections/sources/sources'
import { intlLocale } from '../../i18n/intl-locale'
import { chartStyle, readChartTokens } from '../../analysis/views/chart-tokens'
import { useThemeRevision } from '../../styles/appearance'
import { barContaining } from '../../panels/chart/group-sync'
import { reviewWindow } from './trade-chart-window'

type Props = {
  symbol: string
  from: number
  to: number
  precision: number
  zone: string
  fills: readonly FillMarker[]
  link: TradeLink | null
  connections: readonly string[]
  cursor?: { time: number; price: string }
  tradeId: string
}
type Loaded = { key: string; bars: readonly Bar[] | null; error?: string }

/** 单笔复盘的价格图：这笔交易前后的 K 线，标出每次成交和开平仓连线。只读，不接实时行情。 */
export function TradeChart({ symbol, from, to, precision, zone, fills, link, connections, tradeId, cursor }: Props) {
  const { t } = useLingui()
  const host = useRef<HTMLDivElement>(null)
  const chart = useRef<ChartApi | null>(null)
  const theme = useThemeRevision()
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const source = sourceFor(symbol, connections)
  const { interval, intervalMs, start, end, limit } = reviewWindow(from, to)
  const key = [source?.id, symbol, tradeId, interval, start, end, limit, attempt].join(' ')
  const current = loaded?.key === key ? loaded : null
  const bars = current?.bars ?? null

  useEffect(() => {
    if (!source) return
    const abort = new AbortController()
    source
      .feed()
      .getBars({ symbol, interval, start, end, limit, signal: abort.signal })
      .then((next) => {
        if (!abort.signal.aborted) setLoaded({ key, bars: next.filter((bar) => bar.time >= start && bar.time <= end) })
      })
      .catch((error: unknown) => {
        if (!abort.signal.aborted)
          setLoaded({ key, bars: null, error: error instanceof Error ? error.message : String(error) })
      })
    return () => abort.abort()
    // 选区改变取数范围，逐笔定位只移动十字线。
    // oxlint-disable-next-line react/exhaustive-deps
  }, [key])

  useEffect(() => {
    if (!host.current || !bars?.length) return
    const view = createChart(host.current, {
      localization: { locale: intlLocale(), labels: null },
      colors: chartStyle(readChartTokens(host.current), 'candles').colors,
      precision,
      timeZone: zone,
      intervalMs,
      volume: { visible: false },
      lastPrice: { line: false, label: 'off', countdown: false, pulse: false, momentum: false },
      highLow: 'off',
      maxima: 'off',
    })
    chart.current = view
    view.mainSeries().setData([...bars])
    const fit = () => view.setVisibleLogicalRange({ from: -1, to: bars.length })
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(host.current)
    return () => {
      observer.disconnect()
      chart.current = null
      view.remove()
    }
  }, [bars, precision, zone, intervalMs, theme])

  useEffect(() => {
    chart.current?.setFillMarkers([...fills])
    chart.current?.setTradeLinks(link ? [link] : [])
  }, [bars, precision, zone, intervalMs, theme, fills, link])

  const time = cursor?.time
  const price = cursor?.price
  useEffect(() => {
    if (!bars?.length) return
    const index = time === undefined ? -1 : barContaining(bars, time, intervalMs)
    chart.current?.setCrosshair(
      index < 0 ? null : { time: bars[index].time, price: Number.isFinite(Number(price)) ? Number(price) : null },
    )
  }, [bars, precision, zone, intervalMs, theme, time, price])

  const note = !source
    ? t`没有连着这个品种的行情，看不到价格图`
    : current?.error
      ? t`K 线没取到：${current.error}`
      : bars?.length === 0
        ? t`行情源没有这段时间的 K 线`
        : bars
          ? null
          : t`正在取 K 线…`
  return (
    <div className="jr-chart" role="group" aria-label={t`本笔价格图`}>
      <div ref={host} className="jr-chart-view" />
      {note && (
        <p role="status">
          {note}
          {current?.error && (
            <Button size="sm" onClick={() => setAttempt(attempt + 1)}>
              {t`重试`}
            </Button>
          )}
        </p>
      )}
    </div>
  )
}
