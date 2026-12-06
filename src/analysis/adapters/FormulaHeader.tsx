// SPDX-License-Identifier: AGPL-3.0-only
import { CN_FORMULAS, cnFormulaById } from '@katanaview/market/cn-formulas'
import { useLingui } from '@lingui/react/macro'
import { ChevronRight, Eye, EyeOff } from 'lucide-react'
import { useState } from 'react'
import { Button } from '../../ui/Button'
import { NumberInput } from '../../ui/NumberInput'
import { FORMULA_SOURCES, formulaTexts, groupName, PARAM_UNITS, sourceName } from '../formula-texts'

// 选中公式的头（#2733）：照复盘吧公式选股的顶部（公式名 + 标签 + 一句话口径 + 可展开的「口径说明」，84x.cn/xg 2026-12-06 看），口径常驻眼前，不藏在对话框里。
// 展开后是要同时满足的条件与可调的阈值（数字框就地改，点「应用」才写回，因为每改一次服务要对全市场重算）；「盯着」也在这里。
// 选「全部」时只写一句合并结果是什么。阈值的范围与依据在市场包 cn-formulas.ts。

export function FormulaHeader({
  focus,
  pooled,
  values,
  tuned,
  watched,
  onApply,
  onWatch,
}: {
  /** 选中的公式；null 是「全部」。 */
  focus: string | null
  /** 策略池里几条。 */
  pooled: number
  /** 现在实际用的阈值。 */
  values: Readonly<Record<string, number>>
  tuned: boolean
  watched: boolean
  onApply?: (id: string, values: Record<string, number>) => void
  onWatch?: (watched: boolean) => void
}) {
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  // 草稿跟着选的公式与当前值重置：由 props 推导的状态在渲染时调整（React 文档「props 变了重置状态」）。
  const key = `${focus}|${JSON.stringify(values)}`
  const [draft, setDraft] = useState<{ key: string; values: Record<string, number> }>({ key, values: { ...values } })
  if (draft.key !== key) setDraft({ key, values: { ...values } })
  if (focus === null)
    return (
      <header className="kc-fs-head">
        <div className="kc-fs-head-line">
          <h3 className="kc-fs-head-name">{t`全部公式`}</h3>
          <span className="kc-fs-tag">{t`${pooled} / ${CN_FORMULAS.length} 条`}</span>
        </div>
        <p className="kc-fs-head-basis">
          {t`策略池里的公式命中合并成一票一行，按命中条数排：几条公式同时命中的在上。点左栏的一条只看它，看口径、改阈值。`}
        </p>
      </header>
    )
  const formula = cnFormulaById(focus)
  const texts = formulaTexts(focus)
  const unitText = (key: string) => {
    const unit = PARAM_UNITS[key]
    return unit === '%' ? '%' : unit === 'x' ? t`倍` : unit === 'days' ? t`天` : unit === 'times' ? t`次` : undefined
  }
  const changed = formula?.params.some((item) => draft.values[item.key] !== values[item.key]) ?? false
  return (
    <header className="kc-fs-head">
      <div className="kc-fs-head-line">
        <h3 className="kc-fs-head-name">{texts.name}</h3>
        {formula && <span className="kc-fs-tag">{groupName(formula.group)}</span>}
        <span className="kc-fs-tag">{sourceName(FORMULA_SOURCES[focus])}</span>
        {tuned && <span className="kc-fs-tag is-tuned">{t`阈值改过`}</span>}
        <span className="kc-fs-head-spacer" />
        {onWatch && (
          <Button size="sm" aria-pressed={watched} className="kc-fs-head-watch" onClick={() => onWatch(!watched)}>
            {watched ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
            {watched ? t`盯着中` : t`盯着`}
          </Button>
        )}
      </div>
      <p className="kc-fs-head-basis">{texts.basis}</p>
      <button type="button" className="kc-fs-head-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronRight aria-hidden="true" />
        {t`条件与阈值`}
        <span>{t`${formula?.conditions.length ?? 0} 个条件 · ${formula?.params.length ?? 0} 个阈值`}</span>
      </button>
      {open && formula && (
        <div className="kc-fs-head-detail">
          <ol className="kc-fs-head-conditions" aria-label={t`要同时满足的条件`}>
            {formula.conditions.map((condition) => (
              <li key={condition}>{texts.conditions[condition] ?? condition}</li>
            ))}
          </ol>
          {formula.params.length > 0 ? (
            <div className="kc-fs-head-params">
              {formula.params.map((item) => (
                <label key={item.key} className="kc-fs-head-param">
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
                    width={96}
                    unit={unitText(item.key)}
                    label={texts.params[item.key] ?? item.key}
                    onValue={(value) => setDraft({ key, values: { ...draft.values, [item.key]: value } })}
                  />
                </label>
              ))}
              <span className="kc-fs-head-actions">
                <Button
                  size="sm"
                  onClick={() =>
                    setDraft({
                      key,
                      values: Object.fromEntries(formula.params.map((item) => [item.key, item.default])),
                    })
                  }
                >
                  {t`恢复默认`}
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={!changed || !onApply}
                  onClick={() => onApply?.(formula.id, draft.values)}
                >
                  {t`应用（只在本机）`}
                </Button>
              </span>
            </div>
          ) : (
            <p className="kc-fs-head-none">{t`这条公式没有可调的阈值。`}</p>
          )}
        </div>
      )}
    </header>
  )
}
