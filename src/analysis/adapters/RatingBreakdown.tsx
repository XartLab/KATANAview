// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { Tooltip } from '../../ui/Tooltip'
import { LEVELS, TREND_LENGTH, type RatingGroupKey, type RatingItem, type RuleKind } from '../technical-rating'

// 技术评级每一项的明细（#2665，复盘吧 Z69「每个因子读数加可展开贡献」）：均线、震荡两组各一节，点组头展开。
// 一行：指标、读数、判定、贡献（判定 ÷ 组内参与项数 ÷ 参与组数，全部加起来就是综合分）；悬停指标名出这一项的判定规则。
// 组内按贡献从偏多到偏空排，数据不够的放最后、写要几根 K 线。TradingView 技术页的明细表只有读数与判定，没有贡献与规则（2026-12-05 读）；
// KatanaUI 的 TechnicalRating 明细表也只有三列，这一块先在应用适配层做，PR 里列为应搬到 KatanaUI 的件。

type Props = {
  items: readonly RatingItem[]
  /** 展开着的组（受控，状态在 RatingDial 里）。 */
  open: ReadonlySet<RatingGroupKey>
  onOpenChange: (open: ReadonlySet<RatingGroupKey>) => void
}

const ORDER: readonly RatingGroupKey[] = ['ma', 'osc']

/** 读数：两位小数；绝对值不到 1 的（加密的 MACD、动量）多给两位，免得全是 0.00。 */
function reading(value: number, locale: string): string {
  const digits = Math.abs(value) < 1 && value !== 0 ? 4 : 2
  return value.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

/** 贡献：带正负号三位小数（26 项里一项最小约 1/30 ≈ 0.033，两位分不开）。 */
const contributionText = (value: number) =>
  value === 0 ? '0' : `${value > 0 ? '+' : '−'}${Math.abs(value).toFixed(3)}`

/** 分数：带正负号两位小数（组头的平均分、盘名后的分数）。 */
export const scoreText = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(2)}`

function sorted(items: readonly RatingItem[]): RatingItem[] {
  return [...items].sort((a, b) => (b.contribution ?? -Infinity) - (a.contribution ?? -Infinity))
}

export function RatingBreakdown({ items, open, onOpenChange }: Props) {
  const { t, i18n } = useLingui()
  const toggle = (key: RatingGroupKey) => {
    const next = new Set(open)
    if (!next.delete(key)) next.add(key)
    onOpenChange(next)
  }
  const groupName: Record<RatingGroupKey, string> = { ma: t`均线`, osc: t`震荡指标` }
  const trend = t`趋势按收盘价在 SMA ${TREND_LENGTH} 之上或之下算`
  const rule: Record<RuleKind, string> = {
    ma: t`均线在价格之下偏多，在价格之上偏空，相等中性`,
    ichimoku: t`先行 A 在先行 B 上，基准线、转换线、价格都高于前一条线时偏多，四条反过来偏空`,
    rsi: t`低于 ${LEVELS.rsi.low} 且回升偏多，高于 ${LEVELS.rsi.high} 且回落偏空，其余中性`,
    stoch: t`%K、%D 都低于 ${LEVELS.stoch.low} 且 %K 在 %D 上偏多，都高于 ${LEVELS.stoch.high} 且 %K 在 %D 下偏空；读数是 %K`,
    cci: t`低于 ${LEVELS.cci.low} 且回升偏多，高于 ${LEVELS.cci.high} 且回落偏空，其余中性`,
    adx: t`+DI 在−DI 上、ADX 高于 ${LEVELS.adx} 且升偏多；在−DI 下、ADX 高于 ${LEVELS.adx} 且降偏空`,
    ao: t`上穿 0，或在上方连着两根后拐头向上时偏多；下穿 0，或在下方连着两根后拐头向下时偏空`,
    momentum: t`比上一根高偏多，比上一根低偏空`,
    macd: t`MACD 线在信号线上偏多，在信号线下偏空`,
    stochRsi: t`下降趋势 K、D 低于 ${LEVELS.stoch.low} 且 K 在 D 上偏多，上升趋势高于 ${LEVELS.stoch.high} 且 K 在 D 下偏空；${trend}`,
    williamsR: t`低于 ${LEVELS.williamsR.low} 且回升偏多，高于 ${LEVELS.williamsR.high} 且回落偏空，其余中性`,
    bbp: t`上升趋势里空头力量为负且回升时偏多，下降趋势里多头力量为正且回落时偏空；读数是两者之和，${trend}`,
    uo: t`高于 ${LEVELS.uo.high} 偏多，低于 ${LEVELS.uo.low} 偏空，其余中性`,
  }
  const verdictText = { 1: t`偏多`, 0: t`中性`, '-1': t`偏空` } as const

  return (
    <div className="kc-an-rating-detail" data-slot="rating-detail">
      {ORDER.map((key) => {
        const rows = items.filter((item) => item.group === key)
        if (rows.length === 0) return null
        const used = rows.filter((item) => item.verdict !== null)
        const missing = rows.length - used.length
        const average = used.length > 0 ? used.reduce((sum, item) => sum + item.verdict!, 0) / used.length : null
        const expanded = open.has(key)
        const id = `rating-${key}`
        return (
          <section key={key} className="kc-an-rating-group" data-group={key}>
            <Button
              variant="ghost"
              className="kc-an-rating-head"
              aria-expanded={expanded}
              aria-controls={expanded ? id : undefined}
              onClick={() => toggle(key)}
            >
              <span className="kc-an-group-chevron" aria-hidden="true" />
              <span className="kc-an-rating-title">{groupName[key]}</span>
              <span className="kc-an-rating-meta">
                {t`${used.length} / ${rows.length} 项参与`}
                {missing > 0 ? <span className="kc-an-rating-missing"> · {t`${missing} 项数据不够`}</span> : null}
              </span>
              {average !== null ? (
                <span
                  className="kc-an-rating-avg"
                  data-sign={average > 0 ? 'up' : average < 0 ? 'down' : 'flat'}
                  title={t`组内平均分，−1 到 +1`}
                >
                  {scoreText(average)}
                </span>
              ) : null}
            </Button>
            {expanded ? (
              <table id={id} className="kc-an-rating-table" aria-label={groupName[key]}>
                <thead>
                  <tr>
                    <th scope="col">{t`指标`}</th>
                    <th scope="col" className="is-num">{t`读数`}</th>
                    <th scope="col" className="is-end">{t`判定`}</th>
                    <th scope="col" className="is-num">{t`贡献`}</th>
                  </tr>
                </thead>
                <tbody>
                  {sorted(rows).map((item) => {
                    const note =
                      item.verdict === null ? t`${rule[item.rule]}。数据不够：要 ${item.need} 根 K 线` : rule[item.rule]
                    return (
                      <tr key={item.key} data-verdict={item.verdict ?? 'none'}>
                        <th scope="row">
                          <Tooltip label={note} side="top">
                            <span className="kc-an-rating-name" tabIndex={0} aria-description={note}>
                              {item.name}
                            </span>
                          </Tooltip>
                        </th>
                        <td className="is-num">
                          {item.value !== null
                            ? reading(item.value, i18n.locale)
                            : item.verdict === null
                              ? t`要 ${item.need} 根`
                              : '—'}
                        </td>
                        <td className="is-end">
                          <span className="kc-an-rating-verdict" data-verdict={item.verdict ?? 'none'}>
                            {item.verdict === null ? t`数据不够` : verdictText[item.verdict]}
                          </span>
                        </td>
                        <td
                          className="is-num kc-an-rating-contrib"
                          data-sign={item.contribution ? (item.contribution > 0 ? 'up' : 'down') : 'flat'}
                        >
                          {item.contribution === null ? '—' : contributionText(item.contribution)}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            ) : null}
          </section>
        )
      })}
    </div>
  )
}
