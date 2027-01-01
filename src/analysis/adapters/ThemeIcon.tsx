// SPDX-License-Identifier: AGPL-3.0-only
import { createElement } from 'react'
import { StockLogo } from './StockLogo'
import { themeIconOf, useSymbolTheme } from './theme-icon'

/** 题材的图标。装饰性的：名字才是读屏要读的。 */
export const ThemeIcon = ({ name, size = 14 }: { name: string; size?: number }) =>
  createElement(themeIconOf(name), { size, strokeWidth: 1.6, 'aria-hidden': true })

/** 股票名前的公司标；没有图时垫题材图标：给了 theme 用它，不然看板里按代码查。 */
export function StockMark({ symbol, size = 15, theme }: { symbol: string; size?: number; theme?: string | null }) {
  const topicOf = useSymbolTheme()
  const topic = theme || topicOf?.(symbol)
  return (
    <StockLogo symbol={symbol} size={size}>
      {topic ? <ThemeIcon name={topic} size={Math.min(16, size - 2)} /> : null}
    </StockLogo>
  )
}
