// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { openSourceIds } from '../../connections/connection'
import { useDirectory, useLiveQuotes } from '../../connections/data-sources'
import { sourceFor } from '../../connections/sources'
import { useSelector } from '@tanstack/react-store'
import { CATEGORIES, PRODUCTS, tradesRoundTheClock, VENUES } from '@katanaview/market'
import { NotebookPen } from 'lucide-react'
import { translateText } from '../../i18n/translate-message'
import { AssetIcon } from '../../ui/AssetIcon'
import { IconButton } from '../../ui/IconButton'
import { usePanelHost } from '../kit/host'
import { formatCompact } from '../kit/quantity-format'
import type { PanelContext } from '../kit/types'
import { Led } from '../../ui/Led'
import { MARKET_STATUS_LED, marketStatusName, marketStatusTitle } from '../kit/market-status'
import { PanelState } from '../kit/PanelState'
import { useMarketStatus } from '../kit/use-market-status'
import { changeAmount, formatPrice, watchRow } from '../kit/watchlist-model'

// 品种详情：单独的一个面板，不在自选里面（用户 2026-11-11：TradingView 里上面的列表和下面的详情是两个分开的组件）。
// 它自己不挑品种，跟着联动组走：自选里点一行、图上换品种，它就换。照 TradingView 自选面板下面的 Symbol details（tradingview.com/chart，2026-11-11 实操；帮助页
// https://www.tradingview.com/support/solutions/43000745825-mastering-the-tradingview-watchlists/ 同日读）：品种与名称、交易所与类型、大字现价带计价货币、涨跌额与涨跌幅，下面是关键数据，再下面是这个品种的私人笔记。
// 版式照 OpenTrader 的 WatchlistDetail.layout.md（MIT，eee20f8，2026-11-11 读）的块次序：头 · 名称与交易所 · 类型 · 现价与计价货币 · 涨跌 · 市场状态 · 关键数据 · 笔记；
// 没有数据的块不放（行业、当日与 52 周区间、各期表现、公司简介、更新时间、新闻、基本面要等数据，对齐表 #700）；只放数据源真给了的关键数据
// （24 小时成交额、持仓量、资金费率、标记价、昨收）。市场状态按交易所的交易时段算（marketStatusOf），连着数据源、不在回放里才有。

const percent = (value: number, digits: number) => `${value > 0 ? '+' : ''}${value.toFixed(digits)}%`

export function SymbolDetailsBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const ref = ctx.instance.symbol
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const directory = useDirectory(connections)
  const live = useLiveQuotes(ref === null ? [] : [ref], connections)
  const note = useSelector(host.store, (state) => (ref === null ? '' : (state.prefs.symbolNotes[ref] ?? '')))
  // 市场状态按数据源的时钟算，回放里不算（回放走的是历史）；品种的交易所没有规则又不是 7×24 时不知道，那一行不放。
  const source = ref === null ? null : sourceFor(ref, connections)
  const instrument = ref === null ? null : (directory?.byRef.get(ref) ?? null)
  const marketStatus = useMarketStatus(instrument, source && source.replay !== true ? source.now : null)
  if (ref === null)
    return (
      <PanelState title={t`还没有品种`}>
        <p>{t`在自选里点一行，或者在图上选一个品种，这里就显示它。`}</p>
      </PanelState>
    )
  // 数据源断开了，留着的旧价不算。
  const connected = source !== null
  const row = watchRow(
    ref,
    directory?.byRef.get(ref),
    connected ? (live.get(ref) ?? directory?.quotes.get(ref) ?? null) : null,
  )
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
    <section className="kc-sd" aria-label={t`品种详情`}>
      <header className="kc-sd-head">
        {row.base && <AssetIcon base={row.base} size={22} />}
        <strong>{row.code}</strong>
        <IconButton label={note ? t`改笔记` : t`写笔记`} onClick={editNote}>
          <NotebookPen />
        </IconButton>
      </header>
      <p className="kc-sd-name">
        {[
          instrument?.name ?? (row.base && row.quote ? `${row.base} / ${row.quote}` : null),
          venue ? translateText(venue.name) : row.venue,
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
      <p className="kc-sd-meta">
        {[product ? translateText(product[1]) : null, category ? translateText(category[1]) : null]
          .filter(Boolean)
          .join(' · ')}
      </p>
      <p className="kc-sd-price">
        <span className="kc-sd-last">{data ? formatPrice(data.last, row.precision) : '—'}</span>
        {row.quote && <small>{row.quote}</small>}
      </p>
      {data && (
        <p className={`kc-sd-change${tone}`}>
          {amount !== null && (
            <span>
              {amount > 0 ? '+' : ''}
              {formatPrice(amount, row.precision)}
            </span>
          )}
          <span>{percent(data.changePercent, 2)}</span>
        </p>
      )}
      {marketStatus && instrument && (
        <p
          className={`kc-sd-state is-${marketStatus}`}
          title={marketStatusTitle(marketStatus, tradesRoundTheClock(instrument))}
          data-market-status={marketStatus}
        >
          <Led state={MARKET_STATUS_LED[marketStatus]} label={marketStatusName(marketStatus)} />
          {marketStatusName(marketStatus)}
        </p>
      )}
      {stats.length > 0 && (
        <section className="kc-sd-block" aria-label={t`关键数据`}>
          <h3>{t`关键数据`}</h3>
          <dl className="kc-sd-stats">
            {stats.map(([name, value]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {note && (
        <button type="button" className="kc-sd-note" onClick={editNote} title={t`改笔记`}>
          {note}
        </button>
      )}
    </section>
  )
}
