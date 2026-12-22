// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useCloseControls } from './close-context'
import type { BookRow } from '../ledger-tables/position-book'

// 仓位簿代码旁的「除权」（#2984）：这一行底下有公司行为（送转、红利、红利税、没核对上）时出现，写最近一次的除权日；点开列出明细。
// 点它不换图、不冒泡到整行（同盈亏数字的按钮）。

export function CorpBadge({ row }: { row: BookRow }) {
  const { t } = useLingui()
  const controls = useCloseControls()
  const corp = controls?.corp(row) ?? null
  if (!controls || !corp) return null
  const label = corp.exDate ? t`除权 ${corp.exDate.slice(5)}` : t`公司行为`
  return (
    <button
      type="button"
      className="kc-pb-tag kc-pb-corp"
      title={t({
        message: '这条仓位有除权除息记录：送转、红利、红利税与不享有的批次，点开看明细与方案原文',
        context: 'tooltip',
      })}
      aria-label={t`公司行为：${label}，共 ${corp.count} 条`}
      onClick={(event) => {
        event.stopPropagation()
        controls.corpActions(row)
      }}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      {label}
    </button>
  )
}
