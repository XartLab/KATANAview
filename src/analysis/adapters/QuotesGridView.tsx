// SPDX-License-Identifier: AGPL-3.0-only
import { Cluster, Stack } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { Segmented } from '../../ui/Segmented'
import type { SymbolRowActions } from '../functions'
import { countText, quoteSort } from '../intraday-model'
import type { TableColumn, TableData, TableRow } from '../table-rows'
import { DataTable } from './DataTable'
import { RuleInfo } from './RuleInfo'
import { FILL } from './IntradaySignalsView'

// 行情明细（#2483 起，#2689 改成全表，对齐表复盘吧 Z37）：全市场快照一只票一行，全部列出（五千多行，DataTable 的 fill 只画看得见的行），
// 点表头排序（再点换方向，换一列先从高到低），排序与交易所记在工具参数里（换格子、重开还在）。列照 TradingView 股票筛选器「概览」列组
// （名称、价格、涨跌%、成交量、相对成交量、总市值，2026-11-30 读），加 A 股常看的成交额、换手、最高最低、流通市值。
// 行业、地域没有：快照来自腾讯，不带这两项；东方财富的全市场接口有，但实测机器连不上（#462），等有可用的源再加列。

const VENUES = ['all', 'XSHG', 'XSHE', 'BJSE'] as const

export function QuotesGridView({
  data,
  venue,
  sort,
  order,
  onVenue,
  onSort,
  onOrder,
  onLink,
  actions,
  footnote,
}: {
  data: TableData
  venue: string
  sort: unknown
  order: unknown
  onVenue?: (venue: string) => void
  onSort?: (sort: string) => void
  onOrder?: (order: string) => void
  onLink: (symbol: string) => void
  actions?: SymbolRowActions
  /** 口径与出处：收进右上角 ⓘ 的弹层，格里不写。 */
  footnote?: string
}) {
  const { t } = useLingui()
  const place = (VENUES as readonly string[]).includes(venue) ? venue : 'all'
  const rows = useMemo(
    () => (place === 'all' ? data.rows : data.rows.filter((row) => String(row.symbol).endsWith(`.${place}`))),
    [data.rows, place],
  )
  const current = quoteSort(sort, order)
  const columns: TableColumn[] = [
    { key: 'name', label: t`名称`, item: 'symbol', maxWidth: 150 },
    { key: 'changePercent', label: t`涨跌幅`, format: 'percent', item: 'centerBar' },
    { key: 'last', label: t`最新`, format: 'price', digits: 2 },
    { key: 'amount', label: t`成交额`, format: 'cnAmount', signed: false },
    { key: 'turnoverRate', label: t`换手`, format: 'percent', signed: false },
    { key: 'volumeRatio', label: t`量比`, format: 'number', digits: 2, signed: false },
    { key: 'volume', label: t`成交量`, format: 'compact', signed: false },
    { key: 'high', label: t`最高`, format: 'price', digits: 2 },
    { key: 'low', label: t`最低`, format: 'price', digits: 2 },
    { key: 'marketCap', label: t`总市值`, format: 'cnAmount', signed: false },
    { key: 'floatMarketCap', label: t`流通市值`, format: 'cnAmount', signed: false },
  ]
  return (
    <Stack gap="space-2" style={FILL}>
      <Cluster gap="space-2" justify="between" align="center">
        {onVenue && (
          <Segmented
            size="sm"
            label={t`交易所`}
            value={place}
            options={[
              ['all', t`沪深京`],
              ['XSHG', t`上交所`],
              ['XSHE', t`深交所`],
              ['BJSE', t`北交所`],
            ]}
            onValue={onVenue}
          />
        )}
        <Cluster gap="space-2" align="center">
          <span className="kc-an-text is-note" role="status" data-slot="intraday-summary">
            {t`${countText(rows.length)} 只 · 点表头排序`}
          </span>
          {footnote && <RuleInfo text={footnote} />}
        </Cluster>
      </Cluster>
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
          // 换一列先从高到低（看行情明细多半先看最大的）；同一列再点换方向。不许取消排序（表总有一个次序）。
          const desc = next && next.id !== current.id ? true : (next?.desc ?? !current.desc)
          onSort?.(next?.id ?? current.id)
          onOrder?.(desc ? 'desc' : 'asc')
        }}
        onRow={(row: TableRow) => onLink(String(row.symbol))}
        rowLabel={(row) => t`联动到 ${String(row.name)}`}
        symbolOf={(row) => (typeof row.symbol === 'string' ? row.symbol : undefined)}
        actions={actions}
      />
    </Stack>
  )
}
