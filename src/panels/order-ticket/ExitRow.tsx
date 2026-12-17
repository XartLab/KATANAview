// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Toggle } from '../../ui/Toggle'
import { StepField } from './StepField'

// 出场的一行（止盈或止损，#387 第三版对齐稿）：标签 + 开关（TradingView 实看用的是开关，不是勾选框，2026-10-18），
// 开着才有价格框和「到了赚 / 亏多少」一行。框里右边写离入场价几跳，⇄ 换成按跳数填（照 TradingView 新版下单面板，2026-12-17）。

export function ExitRow({
  kind,
  on,
  onToggle,
  value,
  onValue,
  step,
  base,
  amount,
  disabled,
  ticks,
  readout,
  onFlip,
}: {
  kind: 'takeProfit' | 'stopLoss'
  on: boolean
  onToggle: (on: boolean) => void
  value: string
  onValue: (value: string) => void
  step: string
  base: string | null
  /** 到了这一价的盈亏（格式化好、带正负号与币种）和它是赚还是亏；算不出是 null。 */
  amount: { text: string; up: boolean } | null
  disabled?: boolean
  /** 框里填的是跳数（不是价）。 */
  ticks: boolean
  readout: string | null
  onFlip: () => void
}) {
  const { t } = useLingui()
  const label = kind === 'takeProfit' ? t`止盈` : t`止损`
  return (
    <div className="kc-ot-exit">
      <div className="kc-ot-head-row">
        <span className="kc-ot-label">{ticks ? t`${label} · 跳数` : t`${label} · 价格`}</span>
        <Toggle checked={on} onChange={onToggle} disabled={disabled} label={t`设${label}`} />
      </div>
      {on && !disabled && (
        <>
          <StepField
            label={label}
            value={value}
            onValue={onValue}
            step={step}
            base={base}
            placeholder={ticks ? t`跳数` : (base ?? '')}
            readout={readout}
            onFlip={onFlip}
          />
          {amount && <p className={`kc-ot-amount ${amount.up ? 'is-up' : 'is-down'}`}>{amount.text}</p>}
        </>
      )}
    </div>
  )
}
