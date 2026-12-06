// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Check, X } from 'lucide-react'
import { formatValue } from '../format'
import type { FormulaCondition, FormulaHitRow } from '../formula-model'
import { CONDITION_UNITS, formulaTexts, type ConditionUnit } from '../formula-texts'

// 合并表一行展开后的「为什么命中」（#2733）：命中的每条公式一节，逐条写条件、实际值、比较符、阈值（或比的那个读数）与过没过。
// 读数口径在市场包 cn-formulas.ts：价格类是当天的价位（不复权），百分比是百分数、量比是倍数、天数与次数是整数。

const OPS: Readonly<Record<FormulaCondition['op'], string>> = { '>': '>', '>=': '≥', '<': '<', '<=': '≤' }

/** 一个读数按它的单位写；没有写「—」（找不到，如近 10 日没有涨停）。 */
export function conditionText(value: number | null, unit: ConditionUnit): string {
  if (value === null) return '—'
  if (unit === 'count') return String(Math.round(value))
  if (unit === 'pct') return `${formatValue(value, 'number', { digits: 2, signed: false }).text}%`
  if (unit === 'ratio') return formatValue(value, 'number', { digits: 2, signed: false }).text
  if (unit === 'index') return formatValue(value, 'number', { digits: 2, signed: false }).text
  if (unit === 'diff') return formatValue(value, 'number', { digits: 3, signed: false }).text
  if (unit === 'volume') return formatValue(value, 'compact', { cn: true, signed: false }).text
  return formatValue(value, 'number', { digits: 2, signed: false }).text
}

export function FormulaWhy({ row, watched }: { row: FormulaHitRow; watched: readonly string[] }) {
  const { t } = useLingui()
  return (
    <div className="kc-fs-why" data-slot="formula-why">
      {row.hits.map((id) => {
        const texts = formulaTexts(id)
        const units = CONDITION_UNITS[id] ?? {}
        const conditions = row.detail[id] ?? []
        return (
          <section key={id} className="kc-fs-why-formula" aria-label={t`${texts.name} 为什么命中`}>
            <h5 className="kc-fs-why-title">
              {texts.name}
              {row.fresh.includes(id) && (
                <span className={`kc-fs-fresh${watched.includes(id) ? ' is-watched' : ''}`}>{t`新`}</span>
              )}
            </h5>
            {conditions.length === 0 ? (
              <p className="kc-fs-why-empty">{t`服务没给这条公式的条件读数`}</p>
            ) : (
              <table className="kc-fs-why-table">
                <tbody>
                  {conditions.map((condition) => {
                    const unit = units[condition.id] ?? 'price'
                    return (
                      <tr key={condition.id} data-pass={String(condition.pass)}>
                        <th scope="row">{texts.conditions[condition.id] ?? condition.id}</th>
                        <td className="kc-fs-why-num">{conditionText(condition.left, unit)}</td>
                        <td className="kc-fs-why-op">{OPS[condition.op]}</td>
                        <td className="kc-fs-why-num">{conditionText(condition.right, unit)}</td>
                        <td className="kc-fs-why-mark">
                          {condition.pass === true ? (
                            <Check aria-label={t`满足`} />
                          ) : condition.pass === false ? (
                            <X aria-label={t`不满足`} />
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </section>
        )
      })}
    </div>
  )
}
