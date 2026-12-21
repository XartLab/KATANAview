// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react'
import { dayAverage } from '@katanaview/alerts'
import { liveSourceFor } from '../../connections/sources/sources'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

/** 建分时均价提醒时给人看的当日均价：同服务判定的口径（一分钟 K，按 UTC 日清零），每分钟取一次。取不到或当天还没成交是 null。 */
export function useDayAverage(symbol: string | null, connections: readonly string[]): number | null {
  const key = symbol === null ? null : `${symbol}|${connections.join(',')}`
  const [loaded, setLoaded] = useState<{ key: string; average: number | null } | null>(null)
  useEffect(() => {
    if (key === null) return
    const [ref, list] = key.split('|') as [string, string]
    const source = liveSourceFor(ref, list.split(','))
    if (!source) return
    const abort = new AbortController()
    const load = async () => {
      const start = Math.floor(source.now() / DAY) * DAY
      const average = await source
        .feed()
        .getBars({ symbol: ref, interval: 'M1', start, limit: DAY / MINUTE, signal: abort.signal })
        .then(dayAverage, () => null)
      if (!abort.signal.aborted) setLoaded({ key, average })
    }
    void load()
    const timer = setInterval(() => void load(), MINUTE)
    return () => {
      abort.abort()
      clearInterval(timer)
    }
  }, [key])
  return loaded !== null && loaded.key === key ? loaded.average : null
}
