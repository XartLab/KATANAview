// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { SortableTable, type SortableTableColumn } from '@katana-ui/react/blocks'
import { GaugeBar } from '@katana-ui/react/quotes'
import { canon, dec } from '@katanaview/ledger'
import { Button } from '../../../ui/Button'
import { statsOf, type PricedFill } from './execution-cost'
import { venueOf, type venueQuality } from './execution-monitor'
import { byKey, turnover, venueLabel } from './market-breakdown'
import './venue-results.css'

type Quality = ReturnType<typeof venueQuality>[number]
const pct = (n: number) => n.toFixed(1) + '%'

export function VenueResults({
  quality,
  prices,
  measured,
  venue,
  onSelect,
}: {
  quality: readonly Quality[]
  prices: readonly PricedFill[]
  measured: boolean
  venue?: string
  onSelect: (venue: string | null) => void
}) {
  const { t } = useLingui()
  const deals = new Map(byKey(prices, (row) => venueOf(row.fill.instrument)))
  const rows = quality.map((q) => {
    const group = deals.get(q.venue)
    const amount = group ? turnover(group) : null
    return {
      ...q,
      label: venueLabel(q.venue, t`未知场所`),
      // 使用台账十进制原值排序，最后在单元格里舍入并补单位。
      amount: amount == null ? null : canon(amount),
      bps: group && measured ? statsOf(group).bps : null,
    }
  })
  const columns: SortableTableColumn<(typeof rows)[number]>[] = [
    {
      key: 'label',
      label: t`场所`,
      render: (row) => (
        <Button size="sm" onClick={() => onSelect(row.venue === venue ? null : row.venue)}>
          {row.label}
        </Button>
      ),
    },
    { key: 'orders', label: t`单数` },
    {
      key: 'amount',
      label: t`成交额`,
      numeric: true,
      render: (row) => (row.amount === null ? '—' : dec(row.amount).toFormat(2)),
    },
    {
      key: 'bps',
      label: t`滑点`,
      numeric: true,
      render: (row) => (row.bps === null ? '—' : dec(row.bps).toFormat(2) + ' bp'),
    },
    { key: 'fillRate', label: t`有成交`, render: (row) => pct(row.fillRate) },
    { key: 'fullRate', label: t`全成`, render: (row) => pct(row.fullRate) },
    { key: 'cancelRate', label: t`撤单率`, render: (row) => pct(row.cancelRate) },
    { key: 'rejectRate', label: t`拒单率`, render: (row) => pct(row.rejectRate) },
    { key: 'p95', label: 'P95', numeric: true, render: (row) => (row.p95 === null ? '—' : row.p95 + ' ms') },
    {
      key: 'result',
      label: t`结果`,
      sortable: false,
      className: 'kc-outcome',
      render: (row) => (
        <GaugeBar
          label={t`结果`}
          value={row.orders}
          segments={[
            { tone: 'up', value: row.filled },
            { tone: 'muted', value: row.canceled },
            { tone: 'down', value: row.rejected },
            { tone: 'accent', value: row.open },
          ]}
        />
      ),
    },
  ]
  return (
    <div className="kc-exec-scroll kc-venue-results">
      <SortableTable
        rows={rows}
        rowKey="venue"
        caption={t`子单与独立单结果`}
        columns={columns}
        sorting={{
          defaultSort: { key: 'orders', direction: 'desc' },
          sortLabel: (name, direction) =>
            direction === 'asc'
              ? t`按${name}排序，当前升序`
              : direction === 'desc'
                ? t`按${name}排序，当前降序`
                : t`按${name}排序`,
        }}
        selection={{
          mode: 'single',
          selectedKeys: venue === undefined ? [] : [venue],
          onSelectionChange: (keys) => onSelect(keys[0] ?? null),
        }}
        presentation={{ variant: 'compact', emptyMessage: t`暂无订单` }}
      />
    </div>
  )
}
