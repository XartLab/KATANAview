// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useMemo, useState } from 'react'
import { loadCardBars } from '../../analysis/adapters/RpsHoverCard'
import { openSourceIds } from '../../connections/connect/connection'
import { useServiceSources } from '../../connections/sources/data-sources'
import { sourceFor } from '../../connections/sources/sources'
import { usePanelHost } from '../kit/host'

// 一只票的日线和分钟线：股票栏、「今天盯的」那一排共用。

type Bars =
  | { status: 'loading' }
  | { status: 'failed'; why: 'source' | 'error' }
  | { status: 'ready'; daily: readonly Bar[]; minutes: readonly Bar[] }

export function useBars(symbol: string, date: string | null, refresh: number | undefined): Bars {
  const connections = useSelector(usePanelHost().store, (state) => openSourceIds(state.prefs.connections))
  const service = useServiceSources()
  const source = useMemo(
    () => sourceFor(symbol, connections),
    // service：本机服务的数据源清单到了要重找。
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [symbol, connections, service],
  )
  const key = `${source?.id ?? ''} ${symbol} ${date ?? ''}`
  const [loaded, setLoaded] = useState<{ key: string; bars: Bars } | null>(null)
  useEffect(() => {
    if (!source) return
    let live = true
    loadCardBars(source, symbol, date).then(
      (bars) => live && setLoaded({ key, bars: { status: 'ready', ...bars } }),
      () => live && setLoaded({ key, bars: { status: 'failed', why: 'error' } }),
    )
    return () => {
      live = false
    }
  }, [source, symbol, date, key, refresh])
  if (!source) return { status: 'failed', why: 'source' }
  return loaded?.key === key ? loaded.bars : { status: 'loading' }
}
