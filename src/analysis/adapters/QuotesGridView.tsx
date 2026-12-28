// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { Segmented } from '../../ui/Segmented'
import type { SymbolRowActions } from '../functions'
import { clockMinute, countText, quoteSort, withAmplitude } from '../intraday-model'
import type { TableColumn, TableData } from '../table-rows'
import { DataTable } from './DataTable'
import '../../styles/intraday.css'

// 行情明细（#2483、#2689，对齐表复盘吧 Z37）：全市场快照一只票一行，全部列出、只画看得见的行，点表头排序。
// 列照 TradingView 股票筛选器「概览」（2026-11-30 读），加 A 股常看的板块、成交额、换手、振幅、流通市值。
// 没有行业、地域：接着的快照（腾讯）不给，cn.boardMembers 只能一个板块一个板块地取（新浪，5 秒一页），拼不出全市场。

const VENUES = ['all', 'XSHG', 'XSHE', 'BJSE'] as const

export function QuotesGridView({
  data,
  venue,
  sort,
  order,
  asOf,
  onVenue,
  onSort,
  onOrder,
  onLink,
  actions,
}: {
  data: TableData
  venue: string
  sort: unknown
  order: unknown
  asOf: number | null
  onVenue?: (venue: string) => void
  onSort?: (sort: string) => void
  onOrder?: (order: string) => void
  onLink: (symbol: string) => void
  actions?: SymbolRowActions
}) {
  const { t } = useLingui()
  const place = (VENUES as readonly string[]).includes(venue) ? venue : 'all'
  const all = useMemo(() => withAmplitude(data.rows), [data.rows])
  const rows = useMemo(
    () => (place === 'all' ? all : all.filter((row) => String(row.symbol).endsWith(`.${place}`))),
    [all, place],
  )
  const current = quoteSort(sort, order)
  const columns: TableColumn[] = [
    { key: 'name', label: t`名称`, item: 'symbol', maxWidth: 150 },
    { key: 'last', label: t`最新`, format: 'price', digits: 2, signed: false },
    { key: 'changePercent', label: t`涨跌幅`, format: 'percent', lead: true },
    { key: 'amount', label: t`成交额`, format: 'cnAmount', signed: false },
    { key: 'turnoverRate', label: t`换手`, format: 'percent', signed: false },
    { key: 'volumeRatio', label: t`量比`, format: 'number', digits: 2, signed: false },
    { key: 'amplitude', label: t`振幅`, format: 'percent', signed: false },
    { key: 'volume', label: t`成交量`, format: 'compact', signed: false },
    { key: 'open', label: t`今开`, format: 'price', digits: 2, signed: false },
    { key: 'high', label: t`最高`, format: 'price', digits: 2, signed: false },
    { key: 'low', label: t`最低`, format: 'price', digits: 2, signed: false },
    { key: 'prevClose', label: t`昨收`, format: 'price', digits: 2, signed: false },
    { key: 'marketCap', label: t`总市值`, format: 'cnAmount', signed: false },
    { key: 'floatMarketCap', label: t`流通市值`, format: 'cnAmount', signed: false },
    { key: 'symbol', label: t`板块`, item: 'board', nameKey: 'name' },
  ]
  return (
    <div className="kc-im" data-testid="quotes-grid">
      <div className="kc-im-head">
        <Segmented
          size="sm"
          label={t`交易所`}
          value={place}
          options={[
            ['all', t`沪深京`],
            ['XSHG', t`沪`],
            ['XSHE', t`深`],
            ['BJSE', t`京`],
          ]}
          onValue={(next) => onVenue?.(next)}
        />
        <span className="kc-im-count" role="status">
          {t`${countText(rows.length)} 只`}
        </span>
        {asOf !== null && <span className="kc-im-asof">{t`${clockMinute(asOf)} 更新`}</span>}
      </div>
      <DataTable
        fill
        columns={columns}
        sections={[{ key: 'all', rows }]}
        reason={data.reason}
        stale={data.stale}
        exchangeZone={data.exchangeZone}
        cn
        empty={t`这个范围里没有票`}
        sort={current}
        onSortChange={(next) => {
          // 换一列先从高到低，同一列再点换方向；不能取消排序。
          const desc = next && next.id !== current.id ? true : (next?.desc ?? !current.desc)
          onSort?.(next?.id ?? current.id)
          onOrder?.(desc ? 'desc' : 'asc')
        }}
        onRow={(row) => onLink(String(row.symbol))}
        rowLabel={(row) => t`联动到 ${String(row.name)}`}
        symbolOf={(row) => (typeof row.symbol === 'string' ? row.symbol : undefined)}
        actions={actions}
      />
    </div>
  )
}
