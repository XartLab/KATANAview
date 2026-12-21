// SPDX-License-Identifier: AGPL-3.0-only
import { symbolMenu } from '@katana-ui/react'
import { LimitLadder, type LadderLevel, type LimitLadderLabels } from '@katana-ui/react/quant'
import { useLingui } from '@lingui/react/macro'
import { useRef } from 'react'
import { useRowSequence } from './row-sequence'

/** 天梯从上到下的品种：板位从高到低，层里照给的次序（跟 LimitLadder 自己的画法同一个排法）。 */
export const ladderOrder = (levels: readonly LadderLevel[]): string[] =>
  [...levels].sort((a, b) => b.board - a.board).flatMap((level) => level.items.map((item) => item.code))

/**
 * Ladder 件的画法：KatanaUI 的 LimitLadder（连板天梯）。点一行走 onPick（联动），行快捷操作只有「联动到这一行」。
 * 能联动时把屏幕上从上到下的顺序（按板位分层）报给品种详情的上一只 / 下一只（#2843），联动组当前的票是选中行。
 */
export function LadderBoard({ levels, onPick }: { levels: readonly LadderLevel[]; onPick?: (code: string) => void }) {
  const { t } = useLingui()
  const scope = useRef<HTMLDivElement>(null)
  const { current, touch } = useRowSequence(onPick ? ladderOrder(levels) : null, scope, '.k-ladder-row.is-selected')
  const pick = onPick
    ? (code: string) => {
        touch()
        onPick(code)
      }
    : undefined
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
    // 只为找当前那一行滚进视野包一层，不占版面（display: contents）。
    <div ref={scope} className="kc-an-ladder-scope">
      <LimitLadder
        levels={levels}
        labels={labels}
        selected={current}
        onSelect={pick ? (item) => pick(item.code) : undefined}
        rowActions={
          pick
            ? (item) => symbolMenu({ openChart: { label: t`联动到这一行`, onSelect: () => pick(item.code) } })
            : undefined
        }
      />
    </div>
  )
}
