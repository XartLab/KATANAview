// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { PanelContext } from '../../kit/types'
import { headerStats } from './header-quote'
import { useHeaderQuote } from './use-header-quote'

// 工具条上的行情统计块：小标签在上、读数在下（照 OpenMarket 图表头的 24H 成交量、未平仓合约、资金费率）。
// 数据源没给的块不画，一个都没有时整个工具不占宽度。

export function ChartStats({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const { quote, quoteCurrency, close } = useHeaderQuote(ctx)
  const stats = headerStats(quote, quoteCurrency, close?.volume24h ?? null)
  if (stats.length === 0) return null
  return (
    <span className="kc-stats-blocks" role="group" aria-label={t`市场统计`}>
      {stats.map((stat) => (
        <span key={stat.id} className="kc-stat">
          <span className="kc-stat-label">{stat.label}</span>
          <span className={`kc-stat-value${stat.tone ? ` is-${stat.tone}` : ''}`}>{stat.value}</span>
        </span>
      ))}
    </span>
  )
}
