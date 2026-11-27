// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartApi } from '@katanaview/chart'
import type { PanelContext } from '../kit/types'
import { useNewsMarks } from './use-news-marks'

/** 图上的新闻标记（#2189）：不画任何节点，只管把标记交给图表、接点击。放在 LiveChart 里跟 TradeOverlay 并排。 */
export function NewsMarks({
  api,
  ctx,
  symbol,
  replay,
}: {
  api: ChartApi | null
  ctx: PanelContext
  symbol: string
  replay: boolean
}) {
  useNewsMarks(api, ctx, symbol, replay)
  return null
}
