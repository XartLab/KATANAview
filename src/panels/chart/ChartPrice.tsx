import type { PanelContext } from '../kit/types'
import { headerPrice } from './header-quote'
import { useHeaderQuote } from './use-header-quote'

// 工具条上的最新价与 24 小时涨跌（照 OpenMarket 图表头：大字价格，旁边带颜色的涨跌幅）。没有行情时什么都不画，不占宽度。

export function ChartPrice({ ctx }: { ctx: PanelContext }) {
  const { quote, precision } = useHeaderQuote(ctx)
  const price = headerPrice(quote, precision)
  if (!price) return null
  return (
    <span className="kc-quote" title="最新价与 24 小时涨跌">
      <span className="kc-quote-last">{price.last}</span>
      <span className={`kc-quote-change${price.tone ? ` is-${price.tone}` : ''}`}>{price.change}</span>
    </span>
  )
}
