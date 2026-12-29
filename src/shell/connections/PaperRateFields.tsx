// SPDX-License-Identifier: AGPL-3.0-only
import { Input } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useId } from 'react'
import { dec, OKX_REGULAR_FEES } from '@katanaview/ledger'
import type { PaperMarket } from './use-paper-accounts'
import { boundsOf, FEE_FIELDS, fieldsOf, type FormField, type RateForm } from './paper-rates-form'

/** 开户时四档空着用的数（OKX 普通用户），写成表单的单位。 */
const DEFAULT_TIERS: Partial<Record<FormField, string>> = Object.fromEntries(
  FEE_FIELDS.map((field) => {
    const kind = field.startsWith('spot') ? 'spot' : 'perp'
    const role = field.endsWith('Maker') ? 'maker' : 'taker'
    return [field, dec(OKX_REGULAR_FEES[kind][role]).times(10000).toFixed()]
  }),
)

/** 一排数字框：A 股五个，加密是四档佣金加其余四个。框内左边是名字、右边是单位，框下写上限；越界的那一项标红并写原因。 */
export function PaperRateFields({
  market,
  form,
  currency,
  bad,
  placeholder,
  onForm,
}: {
  market: PaperMarket
  form: Partial<RateForm>
  currency: string
  bad: FormField | null
  placeholder?: string
  onForm: (form: Partial<RateForm> & RateForm) => void
}) {
  const { t } = useLingui()
  const id = useId()
  const names: Record<FormField, { label: string; unit: string }> = {
    spotMaker: { label: t`现货挂单`, unit: t`万分之` },
    spotTaker: { label: t`现货吃单`, unit: t`万分之` },
    perpMaker: { label: t`永续挂单`, unit: t`万分之` },
    perpTaker: { label: t`永续吃单`, unit: t`万分之` },
    commissionRate: { label: t`佣金率`, unit: t`万分之` },
    commissionMin: { label: t`每笔最低佣金`, unit: currency },
    stampRate: { label: t`印花税（卖出）`, unit: t`万分之` },
    transferRate: { label: t`过户费`, unit: t`万分之` },
    slippageBps: { label: t`比例滑点`, unit: 'bp' },
  }
  return (
    <div className="kc-paper-rate-grid">
      {fieldsOf(market).map((field) => {
        const { min, max } = boundsOf(field)
        const wrong = bad === field
        return (
          <div className="kc-paper-rate" key={field}>
            <Input
              id={`${id}-${field}`}
              caption={names[field].label}
              unit={names[field].unit}
              align="end"
              inputMode="decimal"
              autoComplete="off"
              placeholder={
                placeholder && (DEFAULT_TIERS[field] ? `${placeholder} ${DEFAULT_TIERS[field]}` : placeholder)
              }
              aria-invalid={wrong || undefined}
              aria-describedby={`${id}-${field}-hint`}
              value={form[field] ?? ''}
              onChange={(event) => onForm({ ...(form as RateForm), [field]: event.target.value })}
              wrapperClassName="kc-paper-rate-box"
            />
            <small id={`${id}-${field}-hint`} className={wrong ? 'is-error' : undefined}>
              {wrong ? t`要在 ${min} 到 ${max} 之间` : t`${min}–${max}`}
            </small>
          </div>
        )
      })}
    </div>
  )
}
