// SPDX-License-Identifier: AGPL-3.0-only
import { EstimateBadge as EstimateBadgeBlock } from '@katana-ui/react/blocks'
import { t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'

// 「按 K 线估算」标记（#394，决策记录 0032）：这次回放交易回放到的那一段没有逐笔，成交是按已收盘的 K 线估算的。
// 件在 @katana-ui/react/blocks 的 EstimateBadge（#1869，包里不知道回放交易，字与规则都是这里传的）。
// 永久显示、不能关：回放交易面板头上、结果弹窗、交易列表、暂停着的列表、下单面板、回放控制条上都带，悬浮写规则摘要。

/** 规则摘要（悬浮提示）：在函数里取，跟着当时的界面语言。 */
export const estimateTitle = (): string =>
  t`这一段回放没有逐笔，成交按已收盘的 1 分钟（现货可能是 1 秒）K 线估算：开盘价离最高价近就走开→高→低→收，否则开→低→高→收；止损按触发价成交，开盘就跳过的按开盘价；同一根里止盈止损都到价时算止损先成交；提交时正在走的那一根不参与。和真实成交会有出入。`

/** prefix 写在规则摘要前面（回放控制条上还没开账户时说「现在开回放交易会……」）。 */
export function EstimateBadge({ prefix }: { prefix?: string }) {
  const { t } = useLingui()
  const title = estimateTitle()
  return (
    <EstimateBadgeBlock
      className="kc-rt-estimate"
      label={t`按 K 线估算`}
      title={prefix ? `${prefix}${title}` : title}
    />
  )
}
