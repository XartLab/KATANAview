// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { useCloseControls } from './close-context'
import type { BookRow } from '../ledger-tables/position-book'

// 仓位簿的盈亏数字（浮盈、已平盈亏）做成可点的：点开列出构成这个数的成交，每笔都能「追踪这笔单」（#1992）。
// 点它不换图，不冒泡到整行；没有对应成交可列（分组里什么都没有）时只显示数字。

export function PnlFillsButton({ row, children }: { row: BookRow; children: ReactNode }) {
  const { t } = useLingui()
  const controls = useCloseControls()
  if (!controls || row.sources.length === 0) return <>{children}</>
  return (
    <button
      type="button"
      className="kc-pb-pnl"
      title={t({ message: '列出构成这个盈亏的成交，每笔可追踪', context: 'tooltip' })}
      onClick={(event) => {
        event.stopPropagation()
        controls.pnlFills(row)
      }}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      {children}
    </button>
  )
}
