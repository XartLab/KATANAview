// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { PanelContext } from '../../kit/types'
import { timeframeLabel } from '../shared'
import { TimeframePopover } from './TimeframePopover'

// 图例上的周期：点开的是工具条同一份周期面板（TimeframePopover），弹层锚在图例上；不挂工具条、周期按钮进了 ⋮ 的时候也能点。
// 照 TradingView 的状态行（Charting Library 的 legend_inplace_edit，默认开：图例里原地改周期；2026-10-15 读自
// charting-library-docs 的 Featuresets 页）：品种名后面的周期是可点的，点了弹出周期选择。
// 悬停的样子（淡底色加正文色）是按 OpenMarket 图例按钮的做法定的，TradingView 本身的悬停样式没有实测，待核对。

export function LegendInterval({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const label = timeframeLabel(ctx)
  return (
    <TimeframePopover
      ctx={ctx}
      className="kc-legend-interval"
      label={t`${label}，改时间框架`}
      title={t({ message: '时间框架', context: 'tooltip' })}
    >
      {label}
    </TimeframePopover>
  )
}
