// SPDX-License-Identifier: AGPL-3.0-only
import { EstimateBadge as EstimateBadgeBlock } from '@katana-ui/react/blocks'
import { t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { Tag } from '@katana-ui/react'
import { usePanelHost } from './host'

// 「按 K 线估算」标记（#394，决策记录 0032）：这次回放交易回放到的那一段没有逐笔，成交是按已收盘的 K 线估算的。
// 件在 @katana-ui/react/blocks 的 EstimateBadge（#1869，包里不知道回放交易，字与规则都是这里传的）。
// 永久显示、不能关：回放交易面板头上、结果弹窗、交易列表、暂停着的列表、下单面板、回放控制条上都带，悬浮写规则摘要。

/** 规则摘要（悬浮提示）：在函数里取，跟着当时的界面语言。 */
export const estimateTitle = (): string =>
  t`这一段回放没有能用来撮合的逐笔，成交按已收盘的 1 分钟（现货可能是 1 秒）K 线估算：开盘价离最高价近就走开→高→低→收，否则开→低→高→收；止损按触发价成交，开盘就跳过的按开盘价；同一根里止盈止损都到价时算止损先成交；提交时正在走的那一根不参与。和真实成交会有出入。`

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

/** 回放账户按哪一种撮合：两种都写出来，不让人猜。 */
export function FillBasisBadge({ estimated }: { estimated: boolean }) {
  const { t } = useLingui()
  if (estimated) return <EstimateBadge />
  return <Tag title={t({ message: '成交按回放到的真实逐笔撮合', context: 'tooltip' })}>{t`按逐笔撮合`}</Tag>
}

/** 撮合用的行情现在怎样（回放交易面板头上）：只写状态，原因和办法在下单面板的按钮上方；跟得上什么也不画。 */
export function ReplayFeedTag() {
  const { t } = useLingui()
  const feed = useSelector(usePanelHost().execution.store, (state) => state.replayFeed)
  if (!feed) return null
  return (
    <Tag className="kc-rt-feed">
      {{
        loading: () => t`正在取数据`,
        behind: () => t`撮合还没跟上`,
        none: () => t`没有成交数据`,
        failed: () => t`成交数据取不到`,
      }[feed.state]()}
    </Tag>
  )
}

/** 撮合用的行情没跟上、取不到、这里没有时的一行说明（只在下单面板的按钮上方）；跟得上什么也不画。 */
export function ReplayFeedNote() {
  const { t } = useLingui()
  const feed = useSelector(usePanelHost().execution.store, (state) => state.replayFeed)
  if (!feed) return null
  const detail = feed.state === 'failed' ? feed.detail : ''
  const text = {
    loading: () => t`正在取这一段的成交数据，取到了才能下单。`,
    behind: () => t`正在取成交数据，撮合还没跟上回放时刻：先暂停等一会儿，或放慢速度，挂单会按时间先后补上成交。`,
    none: () => t`这段没有成交数据，单不会成交：往前放到有 K 线的地方，或点回放条上的「重选起点」换一段。`,
    failed: () => t`这段的成交数据取不到，单不会成交：${detail}。检查网络，取到了会自动恢复。`,
  }[feed.state]()
  return (
    <p className="kc-rt-note is-warn" role="status">
      {text}
    </p>
  )
}
