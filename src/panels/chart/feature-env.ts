// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartApi } from '@katanaview/chart'
import type { PanelContext } from '../kit/types'

/** 图表面板的功能钩子（features.ts）共用的入参：各钩子各取自己要的几样，钩子内部不再另收参数。 */
export type ChartFeatureEnv = {
  api: ChartApi | null
  ctx: PanelContext
  symbol: string
  /** 回放里的图（行情不是今天的）。 */
  replay: boolean
  /** 主图例的根节点（useLegendBox 量它占的矩形）。 */
  legend: HTMLElement | null
  /** 左价格轴的宽：它挪动图例的位置，变了重量。 */
  legendShift: number
}
