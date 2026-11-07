// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useOrderControls } from './order-controls'
import type { OrderTableRow } from './ledger-view'

// 订单表行尾的撤单：经执行客户端把意图发给网关（锁、场所、账户都由网关判），账户现在不能下单时仍是按钮（aria-disabled），悬停说为什么。

export function CancelOrderButton({ row }: { row: OrderTableRow }) {
  const { t } = useLingui()
  const controls = useOrderControls()
  const ok = controls?.canCancel(row) === true
  return (
    <button
      type="button"
      className={`kc-dt-link${ok ? '' : ' is-off'}`}
      aria-disabled={!ok}
      title={
        ok
          ? t({ message: '撤掉这张委托', context: 'tooltip' })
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
      {t`撤单`}
    </button>
  )
}
