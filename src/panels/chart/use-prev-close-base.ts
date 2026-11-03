// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { openSourceIds } from '../../connections/connection'
import type { ChartApi, PriceLine } from '@katanaview/chart'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useEffectEvent, useRef } from 'react'
import { useLiveQuotes } from '../../connections/data-sources'
import { useThemeRevision } from '../../styles/appearance'
import { usePanelHost } from '../kit/host'
import { useResolvedSymbol } from '../kit/resolve-symbol'
import { token } from './css-token'
import type { ChartFeatureEnv } from './feature-env'

/**
 * 分时（intraday-preset.ts）：基线图勾了「昨收为基准」时，基准线画在行情里交易所给的昨收上（Quote24h.prevClose，不从 K 线推）、
 * 价格轴围绕它对称（图表包的 baselinePrice 与 priceScale.centerOn），价格轴上另写一块「昨收」标签。
 * 实时行情的报价没到时先用品种目录里的那份。行情没给昨收、回放里（回放的行情不是今天的）、没勾，回到基线在窗格正中、照可见范围贴合。
 */
export function usePrevCloseBase({ api, ctx, symbol, replay }: ChartFeatureEnv) {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const resolved = useResolvedSymbol(symbol, ctx.instance.id)
  const quotes = useLiveQuotes([symbol], connections)
  const theme = useThemeRevision()
  const prevClose =
    quotes.get(symbol)?.prevClose ?? (resolved.state === 'ready' ? resolved.quote?.prevClose : undefined)
  const on = ctx.settings.chartType === 'baseline' && ctx.settings.baselineAtPrevClose === true && !replay
  const base = on && prevClose !== undefined && prevClose > 0 ? prevClose : null
  const label = useRef<PriceLine | null>(null)
  const sync = useEffectEvent((chart: ChartApi) => {
    chart.applyOptions({ baselinePrice: base, priceScale: { centerOn: base } })
    if (base === null) {
      label.current?.remove()
      label.current = null
      return
    }
    const look = { price: base, title: t`昨收`, color: token('--ink-300', '#8f887a'), lineVisible: false }
    if (label.current) label.current.applyOptions(look)
    else label.current = chart.createPriceLine({ ...look, lineStyle: 'dashed', id: 'prev-close-base' })
  })
  useEffect(() => {
    if (api) sync(api)
  }, [api, base, theme])
  // 换了图（引擎重建）时线跟着没了，不用摘；只忘掉句柄。
  useEffect(
    () => () => {
      label.current = null
    },
    [api],
  )
}
