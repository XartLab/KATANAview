// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '../../ui/Button'
import { Select } from '../../ui/Select'
import type { AutoRule } from './auto-rule'
import { deleteExitTemplate, loadExitTemplates, saveExitTemplate, type ExitStrategyTemplate } from './exit-templates'

// 止盈止损模板的存、套、删：ATAS X 的 SL/TP 窗口里的 Save 与模板列表。多级和简单两种分开列，套用只改表单，确认才发。

type Preset = Pick<ExitStrategyTemplate, 'mode' | 'takeProfit' | 'stopLoss' | 'autoStop' | 'levels'>

export function ExitTemplates({
  multi,
  current,
  disabled,
  onApply,
}: {
  multi: boolean
  /** 现在填的内容换成模板；还没填全是 null。 */
  current: Preset | null
  disabled: boolean
  onApply: (template: ExitStrategyTemplate) => void
}) {
  const { t } = useLingui()
  const [templates, setTemplates] = useState(loadExitTemplates)
  const [picked, setPicked] = useState<string | null>(null)
  const own = templates.filter((x) => !!x.levels === multi && (multi || x.takeProfit !== '' || x.stopLoss !== ''))
  const chosen = own.find((x) => x.id === picked)
  return (
    <div className="kc-auto-tools">
      <Select
        label={t`止盈止损模板`}
        value={chosen?.id ?? null}
        placeholder={t`套用模板…`}
        options={own.map((x) => [x.id, x.name] as const)}
        disabled={disabled || own.length === 0}
        onValue={(id) => {
          const next = own.find((x) => x.id === id)
          if (!next) return
          setPicked(id)
          onApply(next)
        }}
      />
      <Button
        size="sm"
        disabled={disabled || !current}
        onClick={() => {
          if (!current) return
          const id = String(Date.now())
          setTemplates(saveExitTemplate({ ...current, id, name: nameOf(current), watchMode: 'last', autoCancel: true }))
          setPicked(id)
        }}
      >{t`存为模板`}</Button>
      {chosen && !chosen.builtIn && (
        <Button
          size="sm"
          disabled={disabled}
          onClick={() => {
            setTemplates(deleteExitTemplate(chosen.id))
            setPicked(null)
          }}
        >{t`删除模板`}</Button>
      )}
    </div>
  )

  function nameOf(preset: Preset): string {
    const unit = preset.mode === 'ticks' ? t`跳` : '%'
    const pair = (sl: string, tp: string) =>
      [sl && t`止损 ${sl}${unit}`, tp && t`止盈 ${tp}${unit}`].filter(Boolean).join(' / ')
    if (preset.levels) return preset.levels.map((x) => `${x.percent}%: ${pair(x.stopLoss, x.takeProfit)}`).join(' · ')
    return [pair(preset.stopLoss, preset.takeProfit), ruleName(preset.autoStop)].filter(Boolean).join(' · ')
  }

  function ruleName(rule: AutoRule | undefined): string {
    return [rule?.breakeven && t`自动保本`, rule?.trailing && t`移动止损`].filter(Boolean).join(' + ')
  }
}
