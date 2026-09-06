'use client'

// TradingView 面板家族共用的"品种未覆盖"兜底展示（CERE-357）。
// 铁律：品种映射查不到就必须显式告知，绝不能悄悄换成别的标的或留空白。

import type { Quote } from '@/lib/market-data'

export function TvUnsupportedSymbol({ quote }: { quote: Pick<Quote, 'symbol' | 'market'> }) {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        height: '100%',
        padding: 16,
        textAlign: 'center',
      }}
    >
      <md-icon aria-hidden="true">block</md-icon>
      <span className="md-typescale-body-small">
        当前品种（{quote.market}:{quote.symbol}）没有已知的 TradingView 交易所映射，无法显示外部数据。
      </span>
    </div>
  )
}
