// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { PanelContext } from '../kit/types'
import { headerPrice } from './header-quote'
import { useHeaderQuote } from './use-header-quote'

// 工具条上的最新价与 24 小时涨跌（照 OpenMarket 图表头：大字价格，旁边带颜色的涨跌幅）。
// 价是图上最后一根的收盘，跟价格轴、图例一致；没有数据时什么都不画，不占宽度。

export function ChartPrice({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const { quote, close, rescaled } = useHeaderQuote(ctx)
  const price = headerPrice(close, quote, rescaled)
  if (!price) return null
  return (
    <span className="kc-quote" title={t({ message: '最新价（图上最后一根的收盘）与 24 小时涨跌', context: 'tooltip' })}>
      <span className="kc-quote-last">{price.last}</span>
      {price.change !== null && (
        <span className={`kc-quote-change${price.tone ? ` is-${price.tone}` : ''}`}>{price.change}</span>
      )}
    </span>
  )
}
