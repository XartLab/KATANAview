// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { ChartApi, PriceLine } from '@katanaview/chart'
import { useEffect, useEffectEvent, useRef } from 'react'
import { useThemeRevision } from '../../styles/appearance'
import { token } from './appearance/css-token'
import type { ChartFeatureEnv } from './feature-env'
import { publishIntradayBase, useIntradayView } from './intraday/intraday-view'

// 基准线和日期标签共用首日读数，行情更新时也不会各自选到不同的昨收。
export function usePrevCloseBase({ api, ctx, replay }: ChartFeatureEnv) {
  const theme = useThemeRevision()
  const on = ctx.settings.chartType === 'baseline' && ctx.settings.baselineAtPrevClose === true && !replay
  const intraday = useIntradayView(ctx.instance.id)
  const official = intraday?.days[0]?.official === true
  const fromBars = intraday?.barsBase ?? null
  // 多日分时：轴上那块牌写「基准」（首日昨收，口径写在图头），不写「昨收」（不是今天的昨收）。
  const multiDay = (intraday?.days.length ?? 0) > 1
  const base = on && fromBars !== null && fromBars > 0 ? fromBars : null
  useEffect(() => {
    if (intraday) publishIntradayBase(ctx.instance.id, base === null ? null : { price: base, official })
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
