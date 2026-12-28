// SPDX-License-Identifier: AGPL-3.0-only
import {
  ruleExpression,
  type AuctionFactor,
  type AuctionMissing,
  type AuctionPart,
  type AuctionRules,
  type AuctionScored,
} from '@katanaview/market/cn-auction-score'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef } from 'react'
import { cnAmountText, formatValue } from '../format'

// 竞价评分的一行展开（#2762）：为什么是这个分。四项各一行「原始量（怎么算的）→ 归一 → × 权重 → 贡献」，缺的项写原因；
// 下面是两条规则徽记的原文与这一行判没判中。数字等宽、右对齐；颜色只有归一条（档位色）与涨跌（红涨绿跌跟设置走）。

const fixed = (value: number, digits = 2) => value.toFixed(digits)

export function AuctionBreakdown({ row, rules, id }: { row: AuctionScored; rules: AuctionRules; id: string }) {
  const { t } = useLingui()
  const names: Record<AuctionFactor, string> = { gap: t`高开`, ratio: t`额比`, late: t`抢筹`, relay: t`接力` }
  const missingText: Record<AuctionMissing, string> = {
    noLimit: t`不设涨跌幅（新股上市初期），高开占不了档位`,
    noChange: t`没有竞价涨幅`,
    noBase: t`基准里没有这只（新股，或基准没取到）`,
    shortHistory: t`前 5 个交易日凑不齐成交额（新股、停过牌或存档缺日）`,
    noLate: t`判断不了：09:20 的成交额拿不到（没存到那份快照，或还是 0：09:25 撮合前上游不给），分不出之后新增多少`,
    noStreak: t`判不了昨日是否涨停`,
  }
  const pct = (value: number | null, signed = true) =>
    value === null ? '—' : formatValue(value, 'percent', { digits: 2, signed }).text
  const how = (part: AuctionPart): string => {
    switch (part.factor) {
      case 'gap':
        return row.limitPercent === null
          ? '—'
          : t`${pct(row.changePercent)} ÷ 涨跌幅 ${pct(row.limitPercent, false)} = ${fixed(part.raw ?? 0)}`
      case 'ratio':
        return part.raw === null ? '—' : t`${cnAmountText(row.amount)} × 240 ÷ 5 日均额 = ${fixed(part.raw, 1)} 倍`
      case 'late':
        return part.raw === null || row.lateAmount === null
          ? '—'
          : t`09:20 后 ${cnAmountText(row.lateAmount)} ÷ ${cnAmountText(row.amount)} = ${pct(part.raw, false)}`
      case 'relay':
        return part.raw === null ? '—' : part.raw === 0 ? t`昨日没涨停` : t`昨日 ${part.raw} 连板`
    }
  }
  const coverage = Math.round(row.coverage * 100)
  // 点的是表底下的一行时，展开的分项落在可视区外，看着像没反应（走查第三轮，400 宽的格子）：挂上时滚进视野，已在视野里就不动。
  const region = useRef<HTMLDivElement>(null)
  // 块语句、不回值：新版 Chromium 的 scrollIntoView 返回 Promise，直接返回会被 React 当成清理函数报错。
  useEffect(() => {
    region.current?.scrollIntoView?.({ block: 'nearest' })
  }, [])
  return (
    <div className="kc-as-why" id={id} role="region" aria-label={t`${row.name} 的分项构成`} ref={region}>
      <div className="kc-as-why-head">
        <span>{t`分项构成`}</span>
        {/* 窄格里行上的长简称会被省略，这里写全名（宽格里行上已完整，不再写）。 */}
        <span className="kc-as-why-name">{row.name}</span>
        <span className="kc-as-why-note">
          {coverage < 100
            ? t`有数的项占权重 ${coverage}%，按在的项重新归一`
            : t`贡献 = 100 × 归一 × 权重 ÷ 有数的项的权重和`}
        </span>
      </div>
      <table className="kc-as-why-table">
        <thead>
          <tr>
            <th scope="col">{t`项`}</th>
            <th scope="col">{t`怎么算`}</th>
            <th scope="col" className="is-num">
              {t`归一`}
            </th>
            <th scope="col" className="is-num">
              {t`权重`}
            </th>
            <th scope="col" className="is-num">
              {t`贡献`}
            </th>
          </tr>
        </thead>
        <tbody>
          {row.parts.map((part) => (
            <tr key={part.factor} className={part.norm === null ? 'is-missing' : undefined}>
              <th scope="row">{names[part.factor]}</th>
              <td className="kc-as-why-how">{part.missing ? missingText[part.missing] : how(part)}</td>
              <td className="is-num">
                {part.norm === null ? (
                  '—'
                ) : (
                  <span className="kc-as-why-norm">
                    <span className="kc-as-why-meter" aria-hidden>
                      <span style={{ inlineSize: `${part.norm * 100}%` }} />
                    </span>
                    {fixed(part.norm)}
                  </span>
                )}
              </td>
              <td className="is-num">{part.weight}</td>
              <td className="is-num">{part.points === null ? '—' : fixed(part.points)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="kc-as-why-rules">
        {(['highOpen', 'surge'] as const).map((flag) => (
          <li key={flag} data-hit={row.flags[flag] || undefined}>
            <span>{flag === 'highOpen' ? t`高开波动` : t`放量高开`}</span>
            <span className="kc-as-why-rule-state">
              {!rules.flags[flag].enabled ? t`已关` : row.flags[flag] ? t`命中` : t`不中`}
            </span>
            <code title={ruleExpression(rules.flags[flag])}>{ruleExpression(rules.flags[flag])}</code>
          </li>
        ))}
      </ul>
    </div>
  )
}
