// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { OrderEditLook } from '../kit/link-bus'
import { Button } from '../../ui/Button'
import { NumberInput } from '../../ui/NumberInput'

// 改单模式（照 TradingView 新版，用户 2026-12-18 截图 15：图上拖了挂单，下单面板换成「Buy Limit 471.2782 @ 1,442.89」与 Confirm / Discard）。
// 写改了什么（名字、数量、原价 → 新价）与确认 / 放弃；改的是挂单时，下面是它挂着的止盈止损：能改价、⊖ 撤、没有的填上就挂，
// 确认时跟改价一起经执行网关（setBrackets）。数量改不了（网关的改单只改价），要改先放弃。

export type LegChange = { takeProfit?: string | null; stopLoss?: string | null }

export function OrderEditCard({
  edit,
  code,
  format,
  onDecide,
  onLegs,
}: {
  edit: OrderEditLook
  code: string
  format: (price: string) => string
  onDecide: (confirm: boolean) => void
  /** 确认时这张挂单的止盈止损改了哪些（给价是挂或改，null 是撤）。 */
  onLegs?: (order: string, change: LegChange) => void
}) {
  const { t } = useLingui()
  const heading = t({ message: '改单', context: '下单面板的改单模式' })
  const [legs, setLegs] = useState(edit.legs ?? null)
  const [origin, setOrigin] = useState(edit.legs ?? null)
  // 换了一颗药丸、或图上那条腿变了：从图上的样子重新起草
  const seen = `${edit.line}|${edit.legs?.takeProfit}|${edit.legs?.stopLoss}`
  const [heard, setHeard] = useState(seen)
  if (heard !== seen) {
    setHeard(seen)
    setLegs(edit.legs ?? null)
    setOrigin(edit.legs ?? null)
  }
  const entry = Number(edit.price)
  const sideOk = (leg: 'takeProfit' | 'stopLoss', value: string | null) => {
    if (value === null || !edit.side) return true
    const above = leg === 'takeProfit' ? edit.side === 'buy' : edit.side === 'sell'
    return above ? Number(value) > entry : Number(value) < entry
  }
  const change: LegChange = {}
  for (const leg of ['takeProfit', 'stopLoss'] as const)
    if (legs && origin && legs[leg] !== origin[leg]) change[leg] = legs[leg]
  const invalid = legs !== null && (!sideOk('takeProfit', legs.takeProfit) || !sideOk('stopLoss', legs.stopLoss))
  const confirm = () => {
    if (edit.order && Object.keys(change).length > 0) onLegs?.(edit.order, change)
    onDecide(true)
  }
  const names = { takeProfit: t`止盈`, stopLoss: t({ message: '止损', context: '止盈止损腿' }) }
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
      {legs && (
        <div className="kc-ot-edit-legs" role="group" aria-label={t`这张单的止盈止损`}>
          {(['takeProfit', 'stopLoss'] as const).map((leg) => (
            <div key={leg} className="kc-ot-edit-leg" data-leg={leg}>
              <span className="kc-ot-label">{names[leg]}</span>
              <NumberInput
                label={names[leg]}
                size="sm"
                value={legs[leg] === null ? 0 : Number(legs[leg])}
                min={0}
                autoValue={0}
                autoText={t`未设`}
                invalid={!sideOk(leg, legs[leg])}
                onValueChange={(next) => setLegs({ ...legs, [leg]: next > 0 ? String(next) : null })}
              />
              <Button
                aria-label={t`撤掉${names[leg]}`}
                disabled={legs[leg] === null}
                onClick={() => setLegs({ ...legs, [leg]: null })}
              >
                ⊖
              </Button>
            </div>
          ))}
        </div>
      )}
      <p className="kc-ot-go-note">
        {invalid
          ? t`止盈要在入场价盈利的一边、止损在亏损的一边。`
          : t`在图上拖到的价；确认后经执行网关改单，放弃把线放回原价。`}
      </p>
      <div className="kc-ot-edit-gos">
        <Button variant="primary" disabled={invalid} onClick={confirm}>
          {t`确认`}
        </Button>
        <Button onClick={() => onDecide(false)}>{t`放弃`}</Button>
      </div>
    </section>
  )
}
