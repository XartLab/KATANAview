// SPDX-License-Identifier: AGPL-3.0-only
import { QuoteCard } from '@katana-ui/react/quotes'
import type { Quote24h } from '@katanaview/market/instruments'
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { formatPrice, type WatchRow } from '../kit/symbol/watchlist-model'

// 沿用白板 JourneyWatch 的 60 点窗口（#3030，2026-12-22）。这里只收到报价，记录变价，不当作逐笔成交。
const MAX_POINTS = 60

export function WatchlistQuote({ row, quote }: { row: WatchRow; quote: Quote24h }) {
  const { t } = useLingui()
  const [prices, setPrices] = useState([quote.last])
  if (prices.at(-1) !== quote.last) setPrices([...prices, quote.last].slice(-MAX_POINTS))
  return (
    <QuoteCard
      className="kc-wl-quote"
      name={row.code}
      symbol={row.venue ?? ''}
      last={quote.last}
      changePct={Number.isFinite(quote.changePercent) ? quote.changePercent : undefined}
      formatPrice={(price) => formatPrice(price, row.precision)}
      spark={prices.length > 1 ? prices : undefined}
      labels={{ spark: row.code + ' · ' + t`最新价` }}
    />
  )
}
