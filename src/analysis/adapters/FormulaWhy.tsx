// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Check, X } from 'lucide-react'
import { formatValue } from '../format'
import { pairRanges, type FormulaCondition, type FormulaHitRow } from '../formula-model'
import { CONDITION_UNITS, formulaTexts, type ConditionUnit } from '../formula-texts'

// 合并表一行展开后的「为什么命中」（#2733）：命中的每条公式一节，逐条写条件、实际值、比较符、阈值（或比的那个读数）与过没过。
// 读数口径在市场包 cn-formulas.ts：价格类是当天的价位（不复权），百分比是百分数、量比是倍数、天数与次数是整数。

export const OPS: Readonly<Record<FormulaCondition['op'], string>> = { '>': '>', '>=': '≥', '<': '<', '<=': '≤' }
/** 条件名里自带比较符的是两个读数相比的整句（「收盘 ≥ MA20」），不跟别的条件合成区间。 */
export const HAS_OP = /[<>≤≥]/
/** 同一个量的上下限合成一行用的键：条件名本身；整句的条件没有键。 */
export const rangeKey = (label: string): string | null => (HAS_OP.test(label) ? null : label)

const passOf = (a: boolean | null, b: boolean | null) => (a === false || b === false ? false : a && b ? true : null)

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
                  {pairRanges(
                    conditions,
                    (condition) => rangeKey(texts.conditions[condition.id] ?? condition.id),
                    (condition) => condition.op,
                  ).map((entry) => {
                    // 同一个量的下限与上限（断板天数 ≥ 1、≤ 2）读成一行「1 ≤ 断板天数 ≤ 2」，实际值写一次。
                    const first = entry.kind === 'one' ? entry.item : entry.lower
                    const unit = units[first.id] ?? 'price'
                    const label = texts.conditions[first.id] ?? first.id
                    const pass = entry.kind === 'one' ? first.pass : passOf(entry.lower.pass, entry.upper.pass)
                    const flip = (op: FormulaCondition['op']) => OPS[op === '>' ? '<' : op === '>=' ? '<=' : op]
                    return (
                      <tr key={first.id} data-pass={String(pass)} data-range={entry.kind === 'range' ? '' : undefined}>
                        <th scope="row">
                          {entry.kind === 'one'
                            ? label
                            : `${conditionText(entry.lower.right, unit)} ${flip(entry.lower.op)} ${label} ${OPS[entry.upper.op]} ${conditionText(entry.upper.right, unit)}`}
                        </th>
                        <td className="kc-fs-why-num">{conditionText(first.left, unit)}</td>
                        {entry.kind === 'one' ? (
                          <>
                            <td className="kc-fs-why-op">{OPS[first.op]}</td>
                            <td className="kc-fs-why-num">{conditionText(first.right, unit)}</td>
                          </>
                        ) : (
                          <td colSpan={2} />
                        )}
                        <td className="kc-fs-why-mark">
                          {pass === true ? (
                            <Check aria-label={t`满足`} />
                          ) : pass === false ? (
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
