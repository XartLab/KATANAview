// SPDX-License-Identifier: AGPL-3.0-only
import { CN_FORMULAS, cnFormulaById, cnFormulaRules } from '@katanaview/market/cn-formulas'
import { useLingui } from '@lingui/react/macro'
import { ChevronRight, Eye, EyeOff } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Button } from '../../ui/Button'
import { NumberInput } from '../../ui/NumberInput'
import { CONDITION_UNITS, formulaTexts, groupName, PARAM_UNITS } from '../formula-texts'
import { pairRanges } from '../formula-model'
import { conditionText, HAS_OP, OPS, rangeKey } from './FormulaWhy'

// 选中公式的头（#2733）：照复盘吧公式选股的顶部（公式名 + 标签 + 一句话口径 + 可展开的「口径说明」，84x.cn/xg 2026-12-06 看），口径常驻眼前，不藏在对话框里。
// 口径的出处不上界面（普通用户不需要知道参考了谁），记在 formula-texts.ts 与 cn-formulas.ts 的注释。
// 展开后是要同时满足的条件与可调的阈值（数字框就地改，点「应用」才写回，因为每改一次服务要对全市场重算）；「盯着」也在这里。
// 选「全部」时只写一句合并结果是什么。阈值的范围与依据在市场包 cn-formulas.ts。
// 条件清单写成能读的整句：跟阈值比的补上比较符与现在用的值（「当天涨幅 > 3%」，比较符与阈值名从 cnFormulaRules 读，不另抄一份）；
// 两个读数相比、又带阈值的（「收盘 ≥ 箱顶 ×（1 − 贴近）」）在后面括注那个阈值现在是几。
// 窄格（左栏收起时）把选公式的下拉放在标题的位置（title），不在下拉下面再写一遍公式名。

export function FormulaHeader({
  focus,
  pooled,
  values,
  tuned,
  watched,
  onApply,
  onWatch,
  title,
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
  /** 换掉标题（窄格里是选公式的下拉）。 */
  title?: ReactNode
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
          {title ?? <h3 className="kc-fs-head-name">{t`全部公式`}</h3>}
          <span className="kc-fs-tag">{t`${pooled} / ${CN_FORMULAS.length} 条`}</span>
        </div>
        <p className="kc-fs-head-basis">{t`策略池里的公式合并成一票一行，同时命中条数多的在前。`}</p>
      </header>
    )
  const formula = cnFormulaById(focus)
  const texts = formulaTexts(focus)
  const unitText = (key: string) => {
    const unit = PARAM_UNITS[key]
    return unit === '%' ? '%' : unit === 'x' ? t`倍` : unit === 'days' ? t`天` : unit === 'times' ? t`次` : undefined
  }
  const units = CONDITION_UNITS[focus] ?? {}
  /** bare：区间的下限那头只写数（「3 ≤ 距涨停 ≤ 10 天」），单位写在上限后面一次。 */
  const paramText = (key: string, value: number, bare = false) => {
    const unit = PARAM_UNITS[key]
    if (bare && unit !== '%') return String(value)
    return unit === '%'
      ? `${value}%`
      : unit === 'days'
        ? t`${value} 天`
        : unit === 'times'
          ? t`${value} 次`
          : String(value)
  }
  const line = (id: string) => {
    const label = texts.conditions[id] ?? id
    const rule = formula ? cnFormulaRules(formula).find((item) => item.id === id) : undefined
    if (!rule) return label
    if (HAS_OP.test(label)) {
      if (!rule.param) return label
      const name = texts.params[rule.param] ?? rule.param
      const value = paramText(rule.param, values[rule.param])
      return t`${label}（${name} ${value}）`
    }
    const right = rightOf(id)
    return right === null ? label : `${label} ${OPS[rule.op]} ${right}`
  }
  const rightOf = (id: string, bare = false) => {
    const rule = formula ? cnFormulaRules(formula).find((item) => item.id === id) : undefined
    if (!rule) return null
    return rule.param
      ? paramText(rule.param, values[rule.param], bare)
      : rule.fixed !== undefined
        ? conditionText(rule.fixed, units[id] ?? 'price')
        : null
  }
  // 同一个量的下限与上限（断板天数 ≥ 1、≤ 2 天）读成一条「1 ≤ 断板天数 ≤ 2 天」，同「为什么命中」。
  const rules = formula ? cnFormulaRules(formula) : []
  const lines = pairRanges(
    rules,
    (rule) => rangeKey(texts.conditions[rule.id] ?? rule.id),
    (rule) => rule.op,
  ).map((entry) => {
    if (entry.kind === 'one') return { id: entry.item.id, text: line(entry.item.id) }
    const label = texts.conditions[entry.lower.id] ?? entry.lower.id
    const low = rightOf(entry.lower.id, true)
    const high = rightOf(entry.upper.id)
    const lowOp = OPS[entry.lower.op === '>' ? '<' : '<=']
    return {
      id: entry.lower.id,
      text:
        low === null || high === null
          ? t`${line(entry.lower.id)}；${line(entry.upper.id)}`
          : `${low} ${lowOp} ${label} ${OPS[entry.upper.op]} ${high}`,
    }
  })
  const changed = formula?.params.some((item) => draft.values[item.key] !== values[item.key]) ?? false
  return (
    <header className="kc-fs-head">
      <div className="kc-fs-head-line">
        {title ?? <h3 className="kc-fs-head-name">{texts.name}</h3>}
        {formula && <span className="kc-fs-tag">{groupName(formula.group)}</span>}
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
        <span>{t`${formula?.conditions.length ?? 0} 个条件，${formula?.params.length ?? 0} 个阈值可改`}</span>
      </button>
      {open && formula && (
        <div className="kc-fs-head-detail">
          <ol className="kc-fs-head-conditions" aria-label={t`要同时满足的条件`}>
            {lines.map((item) => (
              <li key={item.id}>{item.text}</li>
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
                  title={t`只改这台电脑上的阈值`}
                  onClick={() => onApply?.(formula.id, draft.values)}
                >
                  {t`应用`}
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
