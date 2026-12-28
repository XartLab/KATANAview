// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { openSourceIds } from '../../connections/connect/connection'
import type { ChartApi, PriceLine } from '@katanaview/chart'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useEffectEvent, useRef } from 'react'
import { useLiveQuotes } from '../../connections/sources/data-sources'
import { useThemeRevision } from '../../styles/appearance'
import { usePanelHost } from '../kit/host'
import { useResolvedSymbol } from '../kit/symbol/resolve-symbol'
import { token } from './appearance/css-token'
import type { ChartFeatureEnv } from './feature-env'
import { publishIntradayBase, useIntradayView } from './intraday/intraday-view'

/**
 * 分时（intraday-preset.ts）：基线图勾了「昨收为基准」时，基准线画在行情里交易所给的昨收上（Quote24h.prevClose，不从 K 线推）、
 * 价格轴围绕它对称（图表包的 baselinePrice 与 priceScale.centerOn），价格轴上另写一块「昨收」标签。
 * 实时行情的报价没到时先用品种目录里的那份。行情没给昨收、回放里（回放的行情不是今天的）、没勾，回到基线在窗格正中、照可见范围贴合。
 * 多日分时、看往日的分时（use-intraday-window.ts，K16）：基准是画的首日的昨收，按 K 线推（前一交易日最后一根的收盘）；
 * 只有画的是今天这一天时才用行情里的昨收（它是今天的昨收）。定下的基准写回给图头。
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
  const intraday = useIntradayView(ctx.instance.id)
  const today = !intraday || (intraday.latest && intraday.days.length <= 1)
  const official = today && prevClose !== undefined && prevClose > 0 ? prevClose : null
  const fromBars = intraday?.barsBase ?? null
  // 多日分时：轴上那块牌写「基准」（首日昨收，口径写在图头），不写「昨收」（不是今天的昨收）。
  const multiDay = (intraday?.days.length ?? 0) > 1
  const base = !on ? null : (official ?? (fromBars !== null && fromBars > 0 ? fromBars : null))
  useEffect(() => {
    if (intraday)
      publishIntradayBase(ctx.instance.id, base === null ? null : { price: base, official: base === official })
  }, [ctx.instance.id, intraday, base, official])
  const label = useRef<PriceLine | null>(null)
  const sync = useEffectEvent((chart: ChartApi) => {
    chart.applyOptions({ baselinePrice: base, priceScale: { centerOn: base } })
    if (base === null) {
      label.current?.remove()
      label.current = null
      return
    }
    const look = {
      price: base,
      title: multiDay ? t`基准` : t`昨收`,
      color: token('--ink-300', '#8f887a'),
      lineVisible: false,
    }
    if (label.current) label.current.applyOptions(look)
    else label.current = chart.createPriceLine({ ...look, lineStyle: 'dashed', id: 'prev-close-base' })
  })
  useEffect(() => {
    if (api) sync(api)
  }, [api, base, theme, multiDay])
  // 换了图（引擎重建）时线跟着没了，不用摘；只忘掉句柄。
  useEffect(
    () => () => {
      label.current = null
    },
    [api],
  )
}
