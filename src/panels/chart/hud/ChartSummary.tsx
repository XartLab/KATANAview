// SPDX-License-Identifier: AGPL-3.0-only
import { useThrottledText } from '../../kit/paint/use-throttled-text'
import { chartSummary } from './chart-summary'
import { useLegendLatest, type LegendStore } from './legend-store'

/** 绘图区的读屏摘要（aria-describedby 指它）：最新一根的读数，每秒最多更新一次；订阅读数 store，ChartBody 不跟着行情重渲染。 */
export function ChartSummary({
  id,
  store,
  code,
  timeframe,
  live,
}: {
  id: string
  store: LegendStore
  /** 品种代码；没有品种是 null，摘要为空。 */
  code: string | null
  timeframe: string
  live: boolean
}) {
  const latest = useLegendLatest(store)
  const summary = useThrottledText(code === null ? '' : chartSummary(code, timeframe, latest, live), 1000)
  return (
    <span className="kc-visually-hidden" id={id}>
      {summary}
    </span>
  )
}
