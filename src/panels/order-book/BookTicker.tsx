// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { Bar } from '@katanaview/chart'
import { pricePrecision } from '@katanaview/market/rules'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { mergeBar } from '../kit/paint/bar-flow'
import { formatAmount, formatFunding } from '../kit/symbol/watchlist-model'
import { DAY_MINUTES, dayRange, type DayRange } from './book-ticker'
import type { Source } from './use-book'

function useDayRange(resolved: Source) {
  const { symbol, source } = resolved
  const current = useEffectEvent(() => resolved)
  const [range, setRange] = useState<DayRange | null>(null)
  useEffect(() => {
    const { feed, source } = current()
    const request = { symbol, interval: 'M1' } as const
    // 多取一根，兼容历史中包含尚未收盘的一分钟。
    const limit = DAY_MINUTES + 1
    let abort: AbortController | undefined
    let bars: Bar[] = []
    let stopped = false
    let connected = true
    const reset = () => {
      abort?.abort()
      bars = []
      setRange(null)
    }
    const load = async () => {
      reset()
      abort = new AbortController()
      const { signal } = abort
      try {
        const history = await feed.getBars({ ...request, limit, signal })
        if (signal.aborted) return
        // 交易所单次返回量可能小于 1441，往前再取缺少的分钟。
        const first = history[0]
        if (first && history.length < DAY_MINUTES) {
          const earlier = await feed.getBars({ ...request, limit: limit - history.length, end: first.time - 1, signal })
          if (signal.aborted) return
          history.unshift(...earlier)
        }
        bars = bars.reduce((all, bar) => mergeBar(all, bar, limit), history)
        setRange(dayRange(bars, source.now()))
      } catch {
        // 不提供历史的源仍展示 Quote24h 的可用字段。
        if (!signal.aborted) setRange(null)
      }
    }
    void load()
    const stop = feed.subscribeBars(
      request,
      (bar) => {
        if (stopped || !connected) return
        const changed = bar.time !== bars.at(-1)?.time
        if (changed) {
          bars = mergeBar(bars, bar, limit)
          setRange(dayRange(bars, source.now()))
        } else bars[bars.length - 1] = bar
      },
      (live) => {
        if (stopped || connected === live) return
        connected = live
        if (!live) reset()
        else void load()
      },
      () => {
        if (!stopped && connected) void load()
      },
    )
    return () => {
      stopped = true
      abort?.abort()
      stop()
    }
  }, [symbol, source.id])
  return range
}

// #2983，2026-12-22 实测 OpenMarket Orderbook-D2ahvKmg.js 行情条的项目顺序和颜色。
// 缺项省略，成交量用币数，只有 Quote24h 时明确标成计价货币的成交额。
export function BookTicker({ resolved }: { resolved: Source }) {
  const { t } = useLingui()
  const { quote, instrument } = resolved
  const range = useDayRange(resolved)
  const digits = pricePrecision(instrument)
  const items: { label: string; value: string; side?: 'bid' | 'ask' }[] = []
  if (range) {
    items.push({ label: t`24h 高`, value: range.high.toFixed(digits), side: 'bid' })
    items.push({ label: t`24h 低`, value: range.low.toFixed(digits), side: 'ask' })
    items.push({ label: t`24h 成交量`, value: formatAmount(range.volume) + ' ' + instrument.base })
  } else if (quote && Number.isFinite(quote.quoteVolume)) {
    items.push({ label: t`24h 成交额`, value: formatAmount(quote.quoteVolume) + ' ' + instrument.quote })
  }
  const rate = quote?.fundingRate
  if (rate != null && Number.isFinite(rate))
    items.push({
      label: t`资金费率`,
      value: formatFunding(rate),
      side: rate > 0 ? 'bid' : rate < 0 ? 'ask' : undefined,
    })
  if (quote?.openInterest != null && Number.isFinite(quote.openInterest))
    items.push({ label: t`持仓量`, value: formatAmount(quote.openInterest) + ' ' + instrument.quote })
  const root = useRef<HTMLDivElement>(null)
  const sample = useRef<HTMLDivElement>(null)
  const [copies, setCopies] = useState(2)
  const visible = items.length > 0
  useEffect(() => {
    const viewport = root.current
    const strip = sample.current
    if (!viewport || !strip) return
    const resize = new ResizeObserver(() => {
      const width = strip.getBoundingClientRect().width
      if (!width) return
      viewport.style.setProperty('--ob-repeat', -width + 'px')
      setCopies(Math.max(2, Math.ceil(viewport.clientWidth / width) + 1))
    })
    resize.observe(viewport)
    resize.observe(strip)
    return () => resize.disconnect()
  }, [visible])
  if (!visible) return null
  return (
    <div
      className="kc-ob-ticker"
      ref={root}
      title={range ? t`高低价与成交量按最近 24 小时已收盘的分钟线统计` : undefined}
    >
      <div className="kc-ob-track">
        {Array.from({ length: copies }, (_, i) => (
          <div key={i} ref={i === 0 ? sample : undefined} aria-hidden={i !== 0}>
            {items.map(({ label, value, side }) => (
              <span key={label}>
                {label}
                <b data-side={side}>{value}</b>
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}
