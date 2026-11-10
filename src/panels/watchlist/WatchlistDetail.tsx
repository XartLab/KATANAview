// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { CATEGORIES, PRODUCTS, VENUES } from '@katanaview/market'
import { NotebookPen } from 'lucide-react'
import { translateText } from '../../i18n/translate-message'
import { AssetIcon } from '../../ui/AssetIcon'
import { IconButton } from '../../ui/IconButton'
import { usePanelHost } from '../kit/host'
import { formatCompact } from '../kit/quantity-format'
import type { PanelContext } from '../kit/types'
import { changeAmount, formatPrice, type WatchRow } from '../kit/watchlist-model'

// 自选下面的品种详情区。照 TradingView 自选面板的 Symbol details（tradingview.com/chart，2026-11-11 实操；帮助页
// https://www.tradingview.com/support/solutions/43000745825-mastering-the-tradingview-watchlists/ 同日读）：列表下面一块，
// 跟着当前品种走——品种与名称、交易所与类型、大字现价带计价货币、涨跌额与涨跌幅，下面是关键数据，再下面是这个品种的私人笔记。
// 只放数据源真给了的项（24 小时成交额、持仓量、资金费率、标记价、昨收），没有的不占位；新闻、基本面、技术统计要等数据（对齐表 #700）。

const percent = (value: number, digits: number) => `${value > 0 ? '+' : ''}${value.toFixed(digits)}%`

export function WatchlistDetail({ ctx, row }: { ctx: PanelContext; row: WatchRow }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const note = useSelector(host.store, (state) => state.prefs.symbolNotes[row.ref] ?? '')
  const data = row.data
  const venue = VENUES.find((item) => item.id === row.venue)
  const product = PRODUCTS.find(([id]) => id === row.product)
  const category = CATEGORIES.find(([id]) => id === row.category)
  const amount = data ? changeAmount(data) : null
  const tone = data === null || data.changePercent === 0 ? '' : data.changePercent > 0 ? ' is-up' : ' is-down'
  const stats: [string, string][] = []
  if (data) {
    stats.push([t`24 小时成交额`, formatCompact(data.quoteVolume)])
    if (data.openInterest !== undefined) stats.push([t`持仓量`, formatCompact(data.openInterest)])
    if (data.fundingRate !== undefined) stats.push([t`资金费率`, percent(data.fundingRate * 100, 4)])
    if (data.markPrice !== undefined) stats.push([t`标记价`, formatPrice(data.markPrice, row.precision)])
    if (data.prevClose !== undefined) stats.push([t`昨收`, formatPrice(data.prevClose, row.precision)])
  }
  const editNote = () => ctx.openPanelDialog('symbolNote', { symbol: row.ref })
  return (
    <section className="kc-wl-detail" aria-label={t`品种详情`}>
      <header className="kc-wl-detail-head">
        {row.base && <AssetIcon base={row.base} size={22} />}
        <strong>{row.code}</strong>
        <IconButton label={note ? t`改笔记` : t`写笔记`} onClick={editNote}>
          <NotebookPen />
        </IconButton>
      </header>
      <p className="kc-wl-detail-meta">
        {[
          row.base && row.quote ? `${row.base} / ${row.quote}` : null,
          venue ? translateText(venue.name) : row.venue,
          product ? translateText(product[1]) : null,
          category ? translateText(category[1]) : null,
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
      <p className="kc-wl-detail-price">
        <span className="kc-wl-detail-last">{data ? formatPrice(data.last, row.precision) : '—'}</span>
        {row.quote && <small>{row.quote}</small>}
      </p>
      {data && (
        <p className={`kc-wl-detail-change${tone}`}>
          {amount !== null && (
            <span>
              {amount > 0 ? '+' : ''}
              {formatPrice(amount, row.precision)}
            </span>
          )}
          <span>{percent(data.changePercent, 2)}</span>
        </p>
      )}
      {stats.length > 0 && (
        <dl className="kc-wl-detail-stats">
          {stats.map(([name, value]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {note && (
        <button type="button" className="kc-wl-detail-note" onClick={editNote} title={t`改笔记`}>
          {note}
        </button>
      )}
    </section>
  )
}
