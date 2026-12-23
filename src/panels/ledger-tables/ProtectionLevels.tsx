// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { DecimalField } from '@katana-ui/react/quant'
import { dec, type InstrumentSpec } from '@katanaview/ledger'
import { Button } from '../../ui/Button'
import { fromPercent, MAX_LEVELS, percentage, projectedExit, type LevelDraft, type planLevels } from './position-levels'

export function ProtectionLevels({
  rows,
  onChange,
  spec,
  last,
  average,
  rate,
  plan,
  disabled,
}: {
  rows: LevelDraft[]
  onChange: (next: LevelDraft[]) => void
  spec: InstrumentSpec
  last: string | null
  average: string | null
  rate: string
  plan: ReturnType<typeof planLevels>
  disabled: boolean
}) {
  const { t } = useLingui()
  const [percent, setPercent] = useState(false)
  const held = plan.change.positionQty
  const patch = (index: number, change: Partial<LevelDraft>) =>
    onChange(rows.map((r, i) => (i === index ? { ...r, ...change } : r)))
  const add = () =>
    onChange([
      ...rows,
      { qty: dec(plan.remaining).gt(0) ? plan.remaining : '', takeProfit: '', stopLoss: rows.at(-1)?.stopLoss ?? '' },
    ])
  return (
    <>
      <div className="kc-lt-row">
        <span className="kc-pb-plan-sub">
          {t`最新价`} {last ?? '—'} · {t`合计`} {plan.used} ({percentage(plan.used, held)}%) · {t`剩余`}{' '}
          {plan.remaining}
        </span>
        <Button size="sm" disabled={disabled} onClick={() => setPercent(!percent)}>
          {percent ? t`按数量` : t`按比例`}
        </Button>
      </div>
      {rows.map((row, index) => {
        const n = index + 1
        const label = t`第${n}档`
        const pnl = (price: string) => projectedExit(row, price, held, average, spec, rate)
        const priceField = (key: 'takeProfit' | 'stopLoss', name: string) => (
          <div className="kc-pb-plan-item" style={{ flex: 1, minWidth: 0 }}>
            <span className="kc-pb-plan-sub">{name}</span>
            <DecimalField
              label={label + name}
              disabled={disabled}
              step={spec.tickSize}
              base={last}
              value={row[key]}
              onValueChange={(value) => patch(index, { [key]: value })}
            />
            <span className="kc-pb-plan-sub">{pnl(row[key])}</span>
          </div>
        )
        return (
          <div key={index} role="group" aria-label={label} className="kc-lt-row">
            <div className="kc-pb-plan-item" style={{ flex: 1, minWidth: 0 }}>
              <span className="kc-pb-plan-sub">
                {label} · {percent ? t`比例` : t`数量`}
              </span>
              <DecimalField
                label={percent ? t`第${n}档比例` : t`第${n}档数量`}
                disabled={disabled}
                step={percent ? '1' : spec.qtyStep}
                unit={percent ? '%' : undefined}
                value={percent ? (row.percent ?? percentage(row.qty, held)) : row.qty}
                onValueChange={(value) =>
                  patch(
                    index,
                    percent
                      ? { percent: value, qty: fromPercent(value, held, spec.qtyStep) }
                      : { qty: value, percent: undefined },
                  )
                }
              />
              <span className="kc-pb-plan-sub">
                {percent ? t`数量 ${row.qty || '—'}` : `${percentage(row.qty, held) || '—'}%`}
              </span>
            </div>
            {priceField('takeProfit', t`止盈价`)}
            {priceField('stopLoss', t`止损价`)}
            <Button
              size="sm"
              aria-label={t`删除第${n}档`}
              disabled={disabled || rows.length === 1}
              onClick={() => onChange(rows.filter((_, i) => i !== index))}
            >{t`删除`}</Button>
          </div>
        )
      })}
      <div className="kc-lt-row">
        <Button size="sm" disabled={disabled || rows.length >= MAX_LEVELS} onClick={add}>{t`添加档位`}</Button>
        <span className="kc-pb-plan-sub">{t`最多 4 档，同档止盈止损二选一成交。预估盈亏含开平手续费。`}</span>
      </div>
      {!plan.error && dec(plan.remaining).gt(0) && (
        <p role="status" className="kc-pb-plan-sub">{t`确认后，剩余 ${plan.remaining} 不受止盈止损保护。`}</p>
      )}
      {plan.error && (
        <p role="status" className="kc-pb-plan-sub">
          {plan.error}
        </p>
      )}
    </>
  )
}
