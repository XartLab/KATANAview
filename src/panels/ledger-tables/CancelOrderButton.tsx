// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Button } from '../../ui/Button'
import type { OrderTableRow } from './ledger-view'
import { useOrderControls } from './order-controls'

export function CancelOrderButton({ row }: { row: OrderTableRow }) {
  const { t } = useLingui()
  const controls = useOrderControls()
  const ok = controls?.canCancel(row) === true
  return (
    <Button
      size="sm"
      variant="link"
      className={`kc-dt-link${ok ? '' : ' is-off'}`}
      aria-disabled={!ok}
      title={
        ok
          ? row.slice
            ? t`停止执行并撤销父单`
            : t({ message: '撤掉这张委托', context: 'tooltip' })
          : t({
              message: '这个账户现在不能下单（回放已经结束，或交易所账户没连上），撤不了',
              context: 'tooltip',
            })
      }
      onClick={(event) => {
        event.stopPropagation()
        if (ok) controls?.cancel(row)
      }}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      {row.slice ? t`停止` : t`撤单`}
    </Button>
  )
}
