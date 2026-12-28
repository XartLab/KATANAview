// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartApi, ChartMouseEvent } from '@katanaview/chart'
import { useEffect, useEffectEvent } from 'react'
import type { ChartFeatureEnv } from '../feature-env'
import { HIT_PIXELS, hitsBar, hitsLastPriceLine } from './settings-hit'
import { lastPriceShown } from './style-appearance'

/**
 * 双击主图的 K 线（线类图是那条线）或现价线打开设置，落在「样式」页（settings-hit.ts）。双击在可画层上（告警线、交易线）、
 * 副图里、K 线之外的空白处都不开。现价线没画出来（设置里关了）时不算。
 */
export function useSettingsOnDoubleClick({ api, ctx }: ChartFeatureEnv) {
  const open = useEffectEvent((chart: ChartApi, event: ChartMouseEvent) => {
    const main = chart.panes()[0]
    if (event.hovered !== null || event.price === null || !main || event.pane !== main.id) return
    const { settings, openSettings } = ctx
    const y = event.y - main.top
    const above = chart.coordinateToPrice(y - HIT_PIXELS, main.id)
    const below = chart.coordinateToPrice(y + HIT_PIXELS, main.id)
    if (above === null || below === null) return
    const tolerance = Math.abs(above - below) / 2
    const lastBar = chart.mainSeries().bars().at(-1)
    const lastLine = lastPriceShown(settings).line
    if (
      (event.bar && hitsBar(event.bar, event.price, chart.options().seriesType, tolerance)) ||
      (lastLine && lastBar && hitsLastPriceLine(event.price, lastBar.close, tolerance))
    )
      openSettings('style')
  })
  useEffect(() => {
    if (!api) return
    return api.subscribeDblClick((event) => open(api, event))
  }, [api])
}
