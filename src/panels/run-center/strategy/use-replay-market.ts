// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useEffectEvent, useMemo, useState } from 'react'
import type { Trade } from '@katanaview/ledger'
import { isTradingDay, localClock } from '@katanaview/market/rules'
import { useDirectoryView } from '../../../connections/sources/data-sources'
import { dollarQuotes } from '../../ledger-tables/book-usd'
import { isAshare } from '../../ledger-tables/nav-view'
import { useManyDayCloses } from '../../ledger-tables/use-day-closes'
import { stressPairs } from './portfolio-stress-history'

export const pair = 'USDT/CNY'
const day = 86400000
type Prices = Map<string, Map<number, string>>
function onBreak(t: number) {
  const { date } = localClock(t, 'Asia/Shanghai')
  const minutes = (t / 60000 + 480) % 1440
  return !isTradingDay(date, 'cn') || minutes <= 570 || minutes > 900 || (minutes > 690 && minutes <= 780)
}

export function alignMarks(raw: Map<number, string>, times: number[], stock: boolean, step: number) {
  const sorted = [...raw].sort(([a], [b]) => a - b)
  let i = 0
  const marks = new Map<number, string>()
  for (const t of times) {
    while (i < sorted.length && sorted[i][0] <= t) i++
    const p = sorted[i - 1]
    if (!p || Number(p[1]) <= 0) continue
    const age = t - p[0]
    if (
      !age ||
      (step === day && age < day) ||
      (stock && age <= 14 * day && onBreak(step === day ? t - 9 * 3600000 : t))
    )
      marks.set(t, p[1])
  }
  return marks
}

export function useReplayMarket(
  trades: Trade[],
  start: number,
  to: number,
  first: number,
  step: number,
  combined: boolean,
  sim: boolean,
  imported: Map<number, string>,
) {
  const directory = useDirectoryView()
  const routes = useMemo(
    () =>
      stressPairs(combined && !imported.size ? ['USDT'] : [], 'CNY', directory.instruments, directory.referenceRefs),
    [combined, directory, imported],
  )
  const symbols = [...new Set(trades.map((t) => t.instrument))]
  const end = Math.floor(to / step) * step
  const closes = useManyDayCloses(
    [...new Set([...symbols, ...routes.refs])],
    start,
    to,
    [step, Math.floor(start / step), end].join('/'),
    step === day ? 'D' : 'M5',
    first,
  )
  const port =
    import.meta.env.DEV &&
    sim &&
    typeof location !== 'undefined' &&
    ['127.0.0.1', 'localhost'].includes(location.hostname)
      ? new URLSearchParams(location.search).get('simHistory')
      : null
  const enable = port === '17637'
  const clock = useMemo(() => {
    const n = Math.max(0, Math.min(2000, Math.floor((end - start) / step) + 1))
    return Array.from({ length: n }, (_, i) => end - (n - i - 1) * step)
  }, [end, start, step])
  const inputs = useMemo(() => {
    const raw: Prices = new Map()
    const jobs = []
    let waiting = false
    for (const [s, h] of closes) {
      if (h.state === 'pending' && h.reason === 'loading') waiting = true
      const data = new Map<number, string>(h.state === 'ready' ? h.closes.map((c) => [c.settleAt, c.close]) : [])
      raw.set(s, data)
      const fill = trades.filter((t) => t.instrument === s).sort((a, b) => a.time - b.time)[0]
      if (enable && fill && !isAshare(s) && (h.state !== 'ready' || h.archived || !data.size)) {
        jobs.push({ symbol: s, reference: Number(fill.price), anchorTime: fill.time })
      }
    }
    const fx = new Map<number, string>()
    if (combined && !imported.size) {
      for (const time of clock) {
        const quotes = new Map<string, string>()
        for (const ref of routes.refs) {
          const value = raw.get(ref)?.get(time)
          if (value) quotes.set(ref, value)
        }
        const rate = dollarQuotes(routes.paths, quotes).spot.get('USDT')
        if (rate) fx.set(time, rate)
      }
      if (enable && !fx.size) jobs.push({ symbol: pair, reference: 7.2, anchorTime: Date.UTC(2026, 0, 1) })
    }
    return { raw, fx, jobs, waiting }
  }, [closes, enable, combined, imported, routes, clock, trades])
  const request = JSON.stringify([clock[0], end, step, inputs.jobs])
  const [generated, setGenerated] = useState<{ key: string; prices: Prices }>()
  const getJobs = useEffectEvent(() => inputs.jobs)
  useEffect(() => {
    const jobs = getJobs()
    if (!enable || !jobs.length || !clock.length || inputs.waiting) return
    const abort = new AbortController()
    const prices: Prices = new Map()
    void Promise.allSettled(
      jobs.map(async (job) => {
        const res = await fetch('http://127.0.0.1:17637/sim/history', {
          method: 'POST',
          credentials: 'omit',
          headers: { 'Content-Type': 'application/json' },
          signal: abort.signal,
          body: JSON.stringify({ ...job, times: clock }),
        })
        if (!res.ok) return
        const body = await res.json()
        if (body.source !== 'simulation' || !Array.isArray(body.closes) || body.closes.length !== clock.length) return
        const marks = new Map<number, string>()
        for (const [i, row] of body.closes.entries()) {
          if (
            row[0] !== clock[i] ||
            typeof row[1] !== 'string' ||
            !Number.isFinite(Number(row[1])) ||
            !(Number(row[1]) > 0)
          )
            return
          marks.set(row[0], row[1])
        }
        prices.set(job.symbol, marks)
      }),
    ).then(() => {
      if (!abort.signal.aborted) setGenerated({ key: request, prices })
    })
    return () => abort.abort()
  }, [enable, request, clock, inputs.waiting])
  const generatedPrices = generated?.key === request ? generated.prices : undefined
  const prices = useMemo(() => {
    const prices: Prices = new Map()
    for (const s of new Set(trades.map((t) => t.instrument))) {
      const raw = inputs.raw.get(s) ?? new Map<number, string>()
      const extra = generatedPrices?.get(s)
      const data = extra ? new Map([...extra, ...raw]) : raw
      prices.set(s, combined ? alignMarks(data, clock, isAshare(s), step) : data)
    }
    return prices
  }, [combined, inputs.raw, generatedPrices, clock, step, trades])
  const rates = imported.size ? imported : (generatedPrices?.get(pair) ?? inputs.fx)
  return {
    closes,
    prices,
    rates,
    clock,
    simulated: [...(generatedPrices?.keys() ?? [])],
    waiting: inputs.waiting || !!(enable && inputs.jobs.length && !generatedPrices && clock.length),
  }
}
