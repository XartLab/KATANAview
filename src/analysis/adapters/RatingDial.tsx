// SPDX-License-Identifier: AGPL-3.0-only
import { TechnicalRating, type RatingGroup, type TechnicalRatingLabels } from '@katana-ui/react/quant'
import { useLingui } from '@lingui/react/macro'
import { useState, type ReactNode } from 'react'
import type { RatingGroupKey, RatingItem } from '../technical-rating'
import { RatingBreakdown, scoreText } from './RatingBreakdown'

/**
 * Rating 件的画法：KatanaUI 的 TechnicalRating（评级盘，分数 −1 到 +1 落在五档里），下面接每一项的明细（有 items 时，#2665）。
 * 档名用「偏多 / 偏空」不用「买 / 卖」：这是技术指标的机械读数，不是买卖建议（#2665 替用户定），件里写一句免责。
 * 盘名后面带分数（「综合 −0.27」）：TechnicalRating 只画档位与个数，不画数。
 * 没有组时画 empty（取数中或原因）；展开着的明细组记在这里，换周期重取那一下不收起。
 */
export function RatingDial({
  groups,
  items = [],
  empty,
}: {
  groups: readonly RatingGroup[]
  items?: readonly RatingItem[]
  empty?: ReactNode
}) {
  const { t } = useLingui()
  const [open, setOpen] = useState<ReadonlySet<RatingGroupKey>>(() => new Set())
  if (groups.length === 0 && empty !== undefined) return empty
  const labels: TechnicalRatingLabels = {
    zones: [t`强偏空`, t`偏空`, t`中性`, t`偏多`, t`强偏多`],
    verdict: { sell: t`偏空`, neutral: t`中性`, buy: t`偏多` },
    total: (n) => t`${n} 项参与`,
    columns: { name: t`指标`, reading: t`读数`, verdict: t`判定` },
    timeframe: t`周期`,
    list: t`技术评级`,
    empty: t`没有评级`,
  }
  const scored = groups.map((group) => ({ ...group, label: `${group.label} ${scoreText(group.value)}` }))
  return (
    <div className="kc-an-rating">
      <TechnicalRating
        groups={scored}
        labels={labels}
        disclaimer={items.length > 0 ? t`技术指标的机械读数，不是买卖建议。` : undefined}
      />
      {items.length > 0 ? <RatingBreakdown items={items} open={open} onOpenChange={setOpen} /> : null}
    </div>
  )
}
