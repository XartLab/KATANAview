// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useOrderControls } from './order-controls'
import type { OrderTableRow } from './ledger-view'

// 订单表行尾的「追踪」（#1992）：打开这笔单的追踪对话框（意图、网关判定、场所回报、成交、入账、图上标记）。

export function TraceOrderButton({ row }: { row: OrderTableRow }) {
  const { t } = useLingui()
  const controls = useOrderControls()
  return (
    <Button
      variant="link"
      className="kc-dt-link"
      title={t({ message: '看这笔单从发起到成交入账的全过程', context: 'tooltip' })}
      onClick={(event) => {
        event.stopPropagation()
        controls?.trace(row)
      }}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      {t`追踪`}
    </Button>
  )
}
