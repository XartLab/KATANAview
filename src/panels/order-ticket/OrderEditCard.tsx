// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { OrderEditLook } from '../kit/link-bus'
import { Button } from '../../ui/Button'

// 改单模式（照 TradingView 新版，用户 2026-12-18 截图 15：图上拖了挂单，下单面板换成「Buy Limit 471.2782 @ 1,442.89」与 Confirm / Discard）。
// 我们这里只写改了什么（名字、数量、原价 → 新价）与确认 / 放弃；数量、止盈止损在改单模式里改不了（网关的改单只改价），要改先放弃。

export function OrderEditCard({
  edit,
  code,
  format,
  onDecide,
}: {
  edit: OrderEditLook
  code: string
  format: (price: string) => string
  onDecide: (confirm: boolean) => void
}) {
  const { t } = useLingui()
  const heading = t({ message: '改单', context: '下单面板的改单模式' })
  return (
    <section className="kc-ot-edit" aria-label={heading}>
      <p className="kc-ot-edit-title">
        {heading} · {edit.title} {edit.qty} {code}
      </p>
      <p className="kc-ot-edit-move">
        <span>{format(edit.from)}</span>
        <span aria-hidden>→</span>
        <span className="kc-ot-edit-price">{format(edit.price)}</span>
      </p>
      <p className="kc-ot-go-note">{t`在图上拖到的价；确认后经执行网关改单，放弃把线放回原价。`}</p>
      <div className="kc-ot-edit-gos">
        <Button variant="primary" onClick={() => onDecide(true)}>
          {t`确认`}
        </Button>
        <Button onClick={() => onDecide(false)}>{t`放弃`}</Button>
      </div>
    </section>
  )
}
