// SPDX-License-Identifier: AGPL-3.0-only
import { openSourceIds } from '../../../connections/connect/connection'
import type { ChartApi } from '@katanaview/chart'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useEffectEvent, useRef } from 'react'
import { useLiveQuotes } from '../../../connections/sources/data-sources'
import { useThemeRevision } from '../../../styles/appearance'
import { usePanelHost } from '../../kit/host'
import { useResolvedSymbol } from '../../kit/symbol/resolve-symbol'
import { colorOrNull } from '../appearance/canvas-appearance'
import { token } from '../appearance/css-token'
import type { ChartFeatureEnv } from '../feature-env'
import { limitLevels, limitLinesShown, syncLimitLines, type LimitLines } from './limit-lines'

/**
 * 图上的涨跌停价线（limit-lines.ts）：基准是行情里交易所给的昨收（Quote24h.prevClose），实时行情的报价没到时先用品种目录里的那份。
 * 回放的行情不是今天的，昨收对不上，回放时不画。
 */
export function useLimitLines({ api, ctx, symbol, replay }: ChartFeatureEnv) {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const resolved = useResolvedSymbol(symbol, ctx.instance.id)
  const quotes = useLiveQuotes([symbol], connections)
  const theme = useThemeRevision()
  const instrument = resolved.state === 'ready' ? resolved.instrument : null
  const prevClose =
    quotes.get(symbol)?.prevClose ?? (resolved.state === 'ready' ? resolved.quote?.prevClose : undefined)
  const parts = limitLinesShown(ctx.settings)
  const color = colorOrNull(ctx.settings.limitLinesColor)
  const lines = useRef<LimitLines | null>(null)
  const signature = `${theme}|${symbol}|${instrument?.ref}|${prevClose}|${parts.value}|${parts.line}|${color}|${replay}`
  const sync = useEffectEvent((chart: ChartApi) => {
    const levels = replay ? null : limitLevels(instrument, prevClose, Date.now())
    lines.current = syncLimitLines(lines.current, chart, levels, parts, {
      up: color ?? token('--pnl-up', '#5bd36b'),
      down: color ?? token('--pnl-down', '#ff5a5a'),
    })
  })
  useEffect(() => {
    if (api) sync(api)
  }, [api, signature])
  // 换了图（引擎重建）时线跟着没了，不用一条条摘；只忘掉句柄。
  useEffect(
    () => () => {
      lines.current = null
    },
    [api],
  )
}
