// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { triggerName } from '../kit/alerts/trigger-names'
import { PROTECTION_WATCH_MODES, type ProtectionWatchMode, type TriggerPxType } from '@katanaview/ledger'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { Select } from '../../ui/Select'
import type { ExitStrategyTemplate } from '../ledger-tables/exit-templates'
import { StepField } from './StepField'

// 开仓页的「止盈止损」（照 OKX 网页下单区与 ATAS Exit Strategy #844）：
// 支持按触发价、跳数或百分比（%）输入，支持复用预设模板与选择监控价模式（最新价 / 标记价 / 买卖一价）。

/** Configuration for a single exit leg input (takeProfit or stopLoss). */
export interface ExitField {
  readonly value: string
  readonly onValue: (value: string) => void
  readonly step: string
  readonly base: string | null
  readonly ticks: boolean
  readonly readout: string | null
  readonly onFlip: () => void
  /** 到了这一价赚 / 亏多少（两边一样时一行，不一样时写哪一边）；算不出是 null。 */
  readonly amount: string | null
  /** 触发价类型：能选的、现在选的；只有一种就不画。 */
  readonly trigger: {
    readonly options: readonly TriggerPxType[]
    readonly value: TriggerPxType
    readonly onValue: (type: TriggerPxType) => void
  }
}

/** Props for ExitFields. */
export interface ExitFieldsProps {
  readonly automation?: React.ReactNode
  readonly on: boolean
  readonly onToggle: (on: boolean) => void
  /** 计划委托不带止盈止损（触发后再从图上仓位线拖），勾选灰着并写原因。 */
  readonly disabled: string | null
  readonly takeProfit: ExitField
  readonly stopLoss: ExitField
  /** 是否按百分比（%）填止盈止损偏移（ATAS #844）。 */
  readonly percentMode?: boolean
  readonly onTogglePercentMode?: () => void
  /** 保护单触发监控价模式（ATAS #843）。 */
  readonly watchMode?: ProtectionWatchMode
  readonly onWatchMode?: (mode: ProtectionWatchMode) => void
  /** 可复用的出场策略模板列表（ATAS #844）。 */
  readonly templates?: readonly ExitStrategyTemplate[]
  readonly onApplyTemplate?: (template: ExitStrategyTemplate) => void
  readonly onSaveTemplate?: () => void
}

/**
 * Renders the take-profit / stop-loss section with price/tick/percent offset
 * modes, reusable exit strategy templates, and watch-price selector.
 */
export function ExitFields({
  on,
  onToggle,
  disabled,
  takeProfit,
  stopLoss,
  automation,
  percentMode = false,
  onTogglePercentMode,
  watchMode = 'last',
  onWatchMode,
  templates,
  onApplyTemplate,
  onSaveTemplate,
}: ExitFieldsProps) {
  const { t } = useLingui()
  const watchModeLabel = (mode: ProtectionWatchMode): string =>
    mode === 'mark' ? t`标记价` : mode === 'bid_ask' ? t`买卖一价` : t`最新价`

  const row = (label: string, field: ExitField) => (
    <div className="kc-ot-block">
      <span className="kc-ot-label">
        {percentMode ? t`${label} · 百分比 (%)` : field.ticks ? t`${label} · 跳数` : t`${label}触发价`}
      </span>
      <StepField
        label={label}
        value={field.value}
        onValue={field.onValue}
        step={percentMode ? '0.1' : field.step}
        base={percentMode ? '0' : field.base}
        placeholder={percentMode ? t`百分比 %` : field.ticks ? t`跳数` : t`空着不设`}
        readout={field.readout}
        onFlip={field.onFlip}
      />
      {field.trigger.options.length > 1 && (
        <Select
          label={t`${label}触发价类型`}
          value={field.trigger.value}
          options={field.trigger.options.map((type) => [type, triggerName(type)] as const)}
          onValue={(next) => {
            const type = field.trigger.options.find((item) => item === next)
            if (type) field.trigger.onValue(type)
          }}
        />
      )}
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
          {(onTogglePercentMode || (templates && templates.length > 0 && onApplyTemplate)) && (
            <div className="kc-ot-exit-tools">
              {onTogglePercentMode && (
                <Button size="sm" variant={percentMode ? 'primary' : 'ghost'} onClick={onTogglePercentMode}>
                  {percentMode ? t`百分比模式` : t`按 % 设止盈止损`}
                </Button>
              )}
              {templates && templates.length > 0 && onApplyTemplate && (
                <Select
                  label={t`出场策略模板`}
                  value=""
                  options={[['', t`套用模板…`] as const, ...templates.map((tpl) => [tpl.id, tpl.name] as const)]}
                  onValue={(id) => {
                    const found = templates.find((tpl) => tpl.id === id)
                    if (found) onApplyTemplate(found)
                  }}
                />
              )}
              {onSaveTemplate && (
                <Button size="sm" variant="ghost" onClick={onSaveTemplate}>
                  {t`存为模板`}
                </Button>
              )}
            </div>
          )}
          {row(t`止盈`, takeProfit)}
          {row(t`止损`, stopLoss)}
          {automation}
          {onWatchMode && (
            <div className="kc-ot-block">
              <span className="kc-ot-label">{t`监控价基准`}</span>
              <Select
                label={t`监控价基准`}
                value={watchMode}
                options={PROTECTION_WATCH_MODES.map((mode) => [mode, watchModeLabel(mode)] as const)}
                onValue={(next) => {
                  const found = PROTECTION_WATCH_MODES.find((mode) => mode === next)
                  if (found) onWatchMode(found)
                }}
              />
            </div>
          )}
          <p className="kc-ot-hint">
            {takeProfit.trigger.options.length > 1
              ? t`按所选价触发；成交后止盈止损只减仓`
              : t`按最新价触发；成交后止盈止损只减仓`}
          </p>
        </>
      )}
    </section>
  )
}
