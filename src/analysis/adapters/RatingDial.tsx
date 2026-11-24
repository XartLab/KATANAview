// SPDX-License-Identifier: AGPL-3.0-only
import { TechnicalRating, type RatingGroup, type TechnicalRatingLabels } from '@katana-ui/react/quant'
import { useLingui } from '@lingui/react/macro'

/** Rating 件的画法：KatanaUI 的 TechnicalRating（评级盘，分数 −1 到 +1 落在强卖到强买五档里）。 */
export function RatingDial({ groups }: { groups: readonly RatingGroup[] }) {
  const { t } = useLingui()
  const labels: TechnicalRatingLabels = {
    zones: [t`强烈卖出`, t`卖出`, t`中性`, t`买入`, t`强烈买入`],
    verdict: { sell: t`卖出`, neutral: t`中性`, buy: t`买入` },
    total: (n) => t`共 ${n} 项`,
    columns: { name: t`指标`, reading: t`读数`, verdict: t`判断` },
    timeframe: t`周期`,
    list: t`技术评级`,
    empty: t`没有评级`,
  }
  return <TechnicalRating groups={groups} labels={labels} />
}
