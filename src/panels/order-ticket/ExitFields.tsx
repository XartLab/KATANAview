// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Checkbox } from '../../ui/Checkbox'
import { StepField } from './StepField'

// 开仓页的「止盈止损」（照 OKX 网页下单区：一个勾选，勾上展开止盈、止损两个触发价框，哪个空着就不带哪个）。
// 每个框 ⇄ 能换成按跳数填（照 TradingView 新版下单面板，2026-12-17）：按跳数时开多、开空两颗按钮各往自己赚钱 / 亏钱的方向算，两边都对；
// 按价填时只对一边，另一边的按钮置灰写原因。触发价类型：网关的止盈止损按最新价触发（OKX 还能按标记价，网关没接，不给选）。

export type ExitField = {
  value: string
  onValue: (value: string) => void
  step: string
  base: string | null
  ticks: boolean
  readout: string | null
  onFlip: () => void
  /** 到了这一价赚 / 亏多少（两边一样时一行，不一样时写哪一边）；算不出是 null。 */
  amount: string | null
}

export function ExitFields({
  on,
  onToggle,
  disabled,
  takeProfit,
  stopLoss,
}: {
  on: boolean
  onToggle: (on: boolean) => void
  /** 计划委托不带止盈止损（触发后再从图上仓位线拖），勾选灰着并写原因。 */
  disabled: string | null
  takeProfit: ExitField
  stopLoss: ExitField
}) {
  const { t } = useLingui()
  const row = (label: string, field: ExitField) => (
    <div className="kc-ot-block">
      <span className="kc-ot-label">{field.ticks ? t`${label} · 跳数` : t`${label}触发价`}</span>
      <StepField
        label={label}
        value={field.value}
        onValue={field.onValue}
        step={field.step}
        base={field.base}
        placeholder={field.ticks ? t`跳数` : t`空着不设`}
        readout={field.readout}
        onFlip={field.onFlip}
      />
      {field.amount && <p className="kc-ot-amount">{field.amount}</p>}
    </div>
  )
  return (
    <section className="kc-ot-exits" aria-label={t`止盈止损`}>
      <Checkbox checked={on && disabled === null} onChange={onToggle} disabled={disabled !== null}>
        {t`止盈止损`}
      </Checkbox>
      {disabled !== null && <p className="kc-ot-hint">{disabled}</p>}
      {on && disabled === null && (
        <>
          {row(t`止盈`, takeProfit)}
          {row(t`止损`, stopLoss)}
          <p className="kc-ot-hint">{t`按最新价触发；成交后止盈止损只减仓`}</p>
        </>
      )}
    </section>
  )
}
