// SPDX-License-Identifier: AGPL-3.0-only
import { cnFormulaById } from '@katanaview/market/cn-formulas'
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { NumberInput } from '../../ui/NumberInput'
import { formulaTexts, PARAM_UNITS } from '../formula-texts'

// 一条公式的口径与阈值（#2733「每条公式的口径在界面里看得到」，参考 tick-stock-panel 的策略参数）：上面是默认口径一句话与要满足的条件，
// 下面是可调的阈值（数字框，范围与步长来自市场包的公式定义，依据写在 cn-formulas.ts）。点「应用」才写回（改了只影响本机，服务按新阈值重算），
// 「恢复默认」清掉这条的改动。没有可调阈值的公式只看口径。

export function FormulaSettingsDialog({
  id,
  values,
  onClose,
  onApply,
}: {
  /** 哪条公式；null 是关着。 */
  id: string | null
  /** 现在实际用的阈值。 */
  values: Readonly<Record<string, number>>
  onClose: () => void
  onApply: (id: string, values: Record<string, number>) => void
}) {
  const { t } = useLingui()
  const formula = id ? cnFormulaById(id) : undefined
  const texts = id ? formulaTexts(id) : null
  // 打开时拿当前值当草稿；换一条公式（id 变了）重新拿：由 props 推导的状态在渲染时调整（React 文档「props 变了重置状态」）。
  const [draft, setDraft] = useState<{ id: string | null; values: Record<string, number> }>({
    id,
    values: { ...values },
  })
  if (draft.id !== id) setDraft({ id, values: { ...values } })
  const unitText = (key: string) => {
    const unit = PARAM_UNITS[key]
    return unit === '%' ? '%' : unit === 'x' ? t`倍` : unit === 'days' ? t`天` : unit === 'times' ? t`次` : undefined
  }
  return (
    <ConsoleDialog
      open={formula !== undefined}
      onOpenChange={(open) => !open && onClose()}
      title={texts?.name ?? ''}
      meta={t`口径与阈值`}
      plain
      description={t`这条选股公式的口径与可调的阈值；改了只影响本机`}
      width={520}
      footer={
        formula && formula.params.length > 0 ? (
          <>
            <Button
              size="sm"
              onClick={() =>
                setDraft({ id, values: Object.fromEntries(formula.params.map((item) => [item.key, item.default])) })
              }
            >
              {t`恢复默认`}
            </Button>
            <Button size="sm" onClick={onClose}>{t`取消`}</Button>
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                onApply(formula.id, draft.values)
                onClose()
              }}
            >
              {t`应用`}
            </Button>
          </>
        ) : (
          <Button size="sm" variant="primary" onClick={onClose}>
            {t`知道了`}
          </Button>
        )
      }
    >
      {formula && texts && (
        <div className="kc-fs-settings">
          <p className="kc-fs-settings-basis">
            <span className="kc-fs-settings-label">{t`默认口径`}</span>
            {texts.basis}
          </p>
          <ol className="kc-fs-settings-conditions" aria-label={t`要同时满足的条件`}>
            {formula.conditions.map((condition) => (
              <li key={condition}>{texts.conditions[condition] ?? condition}</li>
            ))}
          </ol>
          {formula.params.length > 0 ? (
            <div className="kc-fs-settings-params">
              {formula.params.map((item) => (
                <label key={item.key} className="kc-fs-settings-param">
                  <span>
                    {texts.params[item.key] ?? item.key}
                    <small>{t`默认 ${item.default}`}</small>
                  </span>
                  <NumberInput
                    value={draft.values[item.key] ?? item.default}
                    min={item.min}
                    max={item.max}
                    step={item.step}
                    size="sm"
                    width={110}
                    unit={unitText(item.key)}
                    label={texts.params[item.key] ?? item.key}
                    onValue={(value) => setDraft({ id, values: { ...draft.values, [item.key]: value } })}
                  />
                </label>
              ))}
            </div>
          ) : (
            <p className="kc-fs-settings-none">{t`这条公式没有可调的阈值。`}</p>
          )}
        </div>
      )}
    </ConsoleDialog>
  )
}
