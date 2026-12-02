// SPDX-License-Identifier: AGPL-3.0-only
import { symbolMenu } from '@katana-ui/react'
import { LimitLadder, type LadderLevel, type LimitLadderLabels } from '@katana-ui/react/quant'
import { useLingui } from '@lingui/react/macro'

/** Ladder 件的画法：KatanaUI 的 LimitLadder（连板天梯）。点一行走 onPick（联动），行快捷操作只有「联动到这一行」。 */
export function LadderBoard({ levels, onPick }: { levels: readonly LadderLevel[]; onPick?: (code: string) => void }) {
  const { t } = useLingui()
  const labels: LimitLadderLabels = {
    board: t`板`,
    promoted: (done, total) => t`晋级 ${done}/${total}`,
    count: (n) => t`${n} 只`,
    status: { sealed: t`封住`, broken: t`炸板`, down: t`跌停`, none: t`没涨停` },
    columns: {
      name: t`名称`,
      change: t`涨跌幅`,
      firstSeal: t`首封`,
      sealAmount: t`封单额`,
      opens: t`开板`,
      industry: t`行业`,
    },
    summary: { sealed: t`涨停`, highest: t`最高板`, promoteRate: t`晋级率` },
    list: t`连板梯队`,
    empty: t`没有涨停股`,
  }
  return (
    <LimitLadder
      levels={levels}
      labels={labels}
      onSelect={onPick ? (item) => onPick(item.code) : undefined}
      rowActions={
        onPick
          ? (item) => symbolMenu({ openChart: { label: t`联动到这一行`, onSelect: () => onPick(item.code) } })
          : undefined
      }
    />
  )
}
