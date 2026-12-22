// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useCloseControls } from './close-context'
import type { BookRow } from '../ledger-tables/position-book'

// 仓位簿代码旁的「除权」（#2984）：这一行底下有公司行为时出现——有方案写「除权」（最近一次的除权日在悬停与读屏名里），只有没核对上写「未核对」，
// 只有红利税写「红利税」；代码一列窄，字只写两三个。点开列出明细。
// 点它不换图、不冒泡到整行（同盈亏数字的按钮）。

export function CorpBadge({ row }: { row: BookRow }) {
  const { t } = useLingui()
  const controls = useCloseControls()
  const corp = controls?.corp(row) ?? null
  if (!controls || !corp) return null
  const label = corp.kind === 'plan' ? t`除权` : corp.kind === 'unchecked' ? t`未核对` : t`红利税`
  const name = corp.exDate
    ? t`公司行为：${label}（最近一次除权日 ${corp.exDate}），共 ${corp.count} 条`
    : t`公司行为：${label}，共 ${corp.count} 条`
  return (
    <button
      type="button"
      className={`kc-pb-tag kc-pb-corp${corp.kind === 'unchecked' ? ' is-warn' : ''}`}
      title={t({
        message: '这条仓位有除权除息记录：送转、红利、红利税与不享有的批次，点开看明细与方案原文',
        context: 'tooltip',
      })}
      aria-label={name}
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
