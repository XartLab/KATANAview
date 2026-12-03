import { attachDatafeed, createChart, type ChartApi, type FeedStatus, type Trade } from '@katanaview/chart'
import type { DataSource } from '@katanaview/kernel'
import { Button } from '@katanaview/ui'
import { useEffect, useRef, useState } from 'react'
import type { KitRow } from '../../connections/kit-monitor'
import { forecastPaths } from './forecast-paths'
import { forecastView, forecastViewAfterLoad } from './forecast-view'

const frames: Record<string, { interval: string; ms: number }> = {
  '1m': { interval: 'M1', ms: 60_000 },
  '3m': { interval: 'M3', ms: 180_000 },
  '5m': { interval: 'M5', ms: 300_000 },
  '15m': { interval: 'M15', ms: 900_000 },
  '1h': { interval: 'H1', ms: 3_600_000 },
  '4h': { interval: 'H4', ms: 14_400_000 },
  '12h': { interval: 'H12', ms: 43_200_000 },
  '1d': { interval: 'D', ms: 86_400_000 },
  '3d': { interval: 'D3', ms: 259_200_000 },
}
const price = (value: number) => value.toLocaleString('en-US', { maximumFractionDigits: 2 })
const time = (value: number) => `${new Date(value).toISOString().slice(11, 19)} UTC`

export function KitForecastChart({
  source,
  symbol,
  period,
  row,
  showPaths,
}: {
  source: DataSource | undefined
  symbol: string
  period: string
  row: KitRow | undefined
  showPaths: boolean
}) {
  const host = useRef<HTMLDivElement>(null)
  const chart = useRef<ChartApi | null>(null)
  const current = useRef(row)
  const pendingView = useRef(false)
  const interacted = useRef(false)
  const [status, setStatus] = useState<FeedStatus | null>(null)
  const [tradeLive, setTradeLive] = useState(false)
  const [quote, setQuote] = useState<Trade | null>(null)
  const [clock, setClock] = useState(Date.now)
  const [retry, setRetry] = useState(0)
  const frame = frames[period]
  useEffect(() => {
    current.current = row
  })

  useEffect(() => {
    const element = host.current
    if (!element || !source || !frame) return
    const api = createChart(element, {
      timeZone: 'utc',
      intervalMs: frame.ms,
      volume: { visible: false },
      maxima: 'off',
      grid: 'both',
      timeScale: { rightOffset: 20, minBarSpacing: 2 },
    })
    chart.current = api
    pendingView.current = false
    interacted.current = false
    const markInteraction = () => {
      interacted.current = true
    }
    element.addEventListener('pointerdown', markInteraction)
    element.addEventListener('wheel', markInteraction, { passive: true })
    element.addEventListener('keydown', markInteraction)
    const feed = source.feed()
    const ref = symbol === 'BTC-USDT-SWAP' ? 'BTCUSDT.P@okx' : 'ETHUSDT.P@okx'
    let active = true
    let sized = false
    let wasLive = false
    let reconnecting = false
    let last: Trade | null = null
    const handle = attachDatafeed(api, feed, {
      symbol: ref,
      interval: frame.interval,
      initial: 300,
      onStatus(next) {
        if (!active) return
        if (!next.live && wasLive) reconnecting = true
        if (next.live && reconnecting) {
          reconnecting = false
          setRetry((value) => value + 1)
          return
        }
        wasLive = next.live
        setStatus(next)
        if (!sized && next.state === 'ready' && api.mainSeries().bars().length) {
          sized = true
          const length = api.mainSeries().bars().length
          const selected = current.current
          const end = selected?.status === 'ready' ? selected.trajectory?.times.at(-1) : undefined
          const horizon =
            end !== undefined && selected?.inputEnd !== undefined ? (end - selected.inputEnd) / frame.ms : undefined
          api.setVisibleLogicalRange(forecastView(length, horizon))
          if (horizon === undefined) pendingView.current = true
        }
      },
    })
    const stopTrades = feed.subscribeTrades?.(
      { symbol: ref },
      (trades) => {
        if (!active) return
        for (const item of trades)
          if (
            Number.isFinite(item.price) &&
            item.price > 0 &&
            Number.isFinite(item.time) &&
            (!last || item.time >= last.time)
          )
            last = item
      },
      (live) => {
        if (active) setTradeLive(live)
      },
    )
    const timer = setInterval(() => {
      if (active) {
        setQuote(last)
        setClock(Date.now())
      }
    }, 1000)
    return () => {
      active = false
      element.removeEventListener('pointerdown', markInteraction)
      element.removeEventListener('wheel', markInteraction)
      element.removeEventListener('keydown', markInteraction)
      clearInterval(timer)
      stopTrades?.()
      handle.detach()
      chart.current = null
      api.remove()
    }
  }, [source, symbol, period, frame, retry])

  useEffect(() => {
    const api = chart.current
    const selected = current.current
    if (
      !api ||
      !source ||
      !frame ||
      !showPaths ||
      selected?.status !== 'ready' ||
      !selected.trajectory ||
      selected.inputEnd === undefined ||
      selected.inputClose === undefined
    )
      return
    if (pendingView.current) {
      const end = selected.trajectory.times.at(-1)!
      const view = forecastViewAfterLoad(
        api.mainSeries().bars().length,
        (end - selected.inputEnd) / frame.ms,
        interacted.current,
      )
      pendingView.current = false
      if (view) api.setVisibleLogicalRange(view)
    }
    const foreground = getComputedStyle(api.element).getPropertyValue('--ink-100').trim()
    const color = getComputedStyle(api.element).getPropertyValue('--signal-blue').trim()
    return api.attachPrimitive(
      forecastPaths(selected.inputClose, selected.trajectory.paths, selected.trajectory.times, color, {
        inputEnd: selected.inputEnd,
        intervalMs: frame.ms,
        foreground,
        bars: () => api.mainSeries().bars(),
      }),
    )
  }, [source, symbol, period, frame, retry, showPaths, row?.generatedAt, row?.status])

  const fresh = quote !== null && clock - quote.time <= 30_000 && quote.time <= clock + 5000
  const live = status?.state === 'ready' && status.live && tradeLive && fresh
  return (
    <section className="kc-kit-market" aria-label="OKX 行情图">
      <div className="kc-kit-market-status" role="status">
        <strong>{quote && fresh ? price(quote.price) : '—'}</strong>
        <span>
          {live
            ? 'OKX 实时成交'
            : !source
              ? 'OKX 行情未连接'
              : (status?.message ?? (status?.state === 'error' ? '行情加载失败' : '等待实时行情'))}
        </span>
        {quote && fresh && <span>{time(quote.time)}</span>}
        {source && status?.state === 'error' && (
          <Button onClick={() => setRetry((value) => value + 1)}>重试行情</Button>
        )}
      </div>
      {showPaths && row?.status === 'ready' && row.samples !== undefined && row.samples > 1 && (
        <div className="kc-kit-legend">蓝线：{row.samples} 条样本 · 实线：中位数 · 虚线：5% / 95% 分位</div>
      )}
      <div
        ref={host}
        className="kc-kit-forecast-chart"
        role="img"
        aria-label={`${symbol} ${period} OKX 行情与 KiT 预测`}
      />
    </section>
  )
}
