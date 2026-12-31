// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { SortableTable, type SortableTableColumn, type SortableTableSort } from '@katana-ui/react/blocks'
import { GaugeBar } from '@katana-ui/react/quotes'
import { dec } from '@katanaview/ledger'
import { Button } from '../../../ui/Button'
import { Segmented } from '../../../ui/Segmented'
import type { CostSection, PricedFill } from './execution-cost'
import type { ExecutionRow } from './execution-monitor'
import { venueLabel } from './market-breakdown'
import { venueComparison } from './venue-comparison'
import './venue-results.css'

type Lens = 'summary' | 'cost' | 'fill' | 'ack'
const pct = (n: number | null) => (n === null ? '—' : n.toFixed(1) + '%')
const ms = (n: number | null) => (n === null ? '—' : n + ' ms')
const money = (n: string | null) => (n === null ? '—' : dec(n).toFormat(2))
const bp = (n: string | null) => (n === null ? '—' : money(n) + ' bp')

export function VenueResults({
  orders,
  prices,
  section,
  venue,
  onSelect,
}: {
  orders: readonly ExecutionRow[]
  prices: readonly PricedFill[]
  section?: Pick<CostSection, 'basis' | 'currency'> & { label: string }
  venue?: string
  onSelect: (venue: string | null) => void
}) {
  const { t } = useLingui()
  const [lens, setLens] = useState<Lens>('summary')
  const [sort, setSort] = useState<SortableTableSort | null>(null)
  const feeOnly = section?.basis === 'none'
  const rows = venueComparison(orders, prices, section).map((row) => ({
    ...row,
    label: venueLabel(row.venue, t`未知场所`),
  }))
  // 金额及基点按台账十进制原值排序，最后在单元格里舍入并补单位。
  const col = {
    venue: {
      key: 'label',
      label: t`场所`,
      render: (row) => (
        <Button
          size="sm"
          aria-pressed={row.venue === venue}
          onClick={() => onSelect(row.venue === venue ? null : row.venue)}
        >
          {row.label}
        </Button>
      ),
    },
    orders: { key: 'orders', label: t`单数` },
    fills: { key: 'fills', label: t`成交笔数` },
    amount: { key: 'amount', label: t`成交额`, numeric: true, render: (row) => money(row.amount) },
    fee: { key: 'fee', label: t`手续费`, numeric: true, render: (row) => money(row.fee) },
    gaps: {
      key: 'gaps',
      label: t`费用缺口`,
      numeric: true,
      value: (row) => (row.fills ? row.gaps : null),
      render: (row) => <span title={t`未报费或有未折算异币费用的成交笔数`}>{row.fills ? row.gaps : '—'}</span>,
    },
    bps: { key: 'bps', label: t`滑点`, numeric: true, render: (row) => bp(row.bps) },
    cost: { key: 'cost', label: t`含费损耗`, numeric: true, render: (row) => money(row.cost) },
    costBps: { key: 'costBps', label: t`损耗率`, numeric: true, render: (row) => bp(row.costBps) },
    feeBps: { key: 'feeBps', label: t`费率`, numeric: true, render: (row) => bp(row.feeBps) },
    fillRate: { key: 'fillRate', label: t`有成交`, numeric: true, render: (row) => pct(row.fillRate) },
    withFill: {
      key: 'withFill',
      label: t`成交 / 有效单`,
      numeric: true,
      value: (row) => (row.eligible ? row.withFill : null),
      render: (row) => (
        <span title={t`有成交的订单数 / 可核实累计量的订单数`}>
          {row.eligible ? row.withFill + ' / ' + row.eligible : '—'}
        </span>
      ),
    },
    fullRate: { key: 'fullRate', label: t`全成`, numeric: true, render: (row) => pct(row.fullRate) },
    cancelRate: { key: 'cancelRate', label: t`撤单率`, numeric: true, render: (row) => pct(row.cancelRate) },
    rejectRate: { key: 'rejectRate', label: t`拒单率`, numeric: true, render: (row) => pct(row.rejectRate) },
    open: { key: 'open', label: t`在途` },
    ackCount: { key: 'ackCount', label: t`确认样本` },
    median: { key: 'median', label: t`中位数`, numeric: true, render: (row) => ms(row.median) },
    p95: { key: 'p95', label: 'P95', numeric: true, render: (row) => ms(row.p95) },
    max: { key: 'max', label: t`最慢确认`, numeric: true, render: (row) => ms(row.max) },
    rejectSamples: { key: 'rejectSamples', label: t`拒单样本` },
    rejectP95: { key: 'rejectP95', label: t`拒单 P95`, numeric: true, render: (row) => ms(row.rejectP95) },
    result: {
      key: 'result',
      label: t`结果`,
      sortable: false,
      className: 'kc-outcome',
      render: (row) =>
        row.orders ? (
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
        ) : (
          '—'
        ),
    },
  } satisfies Record<string, SortableTableColumn<(typeof rows)[number]>>
  const columns = {
    summary: [
      col.venue,
      col.orders,
      col.amount,
      col.bps,
      col.fillRate,
      col.fullRate,
      col.cancelRate,
      col.rejectRate,
      col.p95,
      col.result,
    ],
    cost: [
      col.venue,
      col.fills,
      col.amount,
      col.fee,
      col.gaps,
      ...(feeOnly ? [col.feeBps] : [col.bps, col.cost, col.costBps]),
    ],
    fill: [
      col.venue,
      col.orders,
      col.withFill,
      col.fillRate,
      col.fullRate,
      col.cancelRate,
      col.rejectRate,
      col.open,
      col.result,
    ],
    ack: [col.venue, col.orders, col.ackCount, col.median, col.p95, col.max, col.rejectSamples, col.rejectP95],
  }
  const preset = {
    summary: { key: 'orders', direction: 'desc' },
    cost: { key: feeOnly ? 'feeBps' : 'costBps', direction: 'desc' },
    fill: { key: 'fillRate', direction: 'asc' },
    ack: { key: 'p95', direction: 'desc' },
  } satisfies Record<Lens, SortableTableSort>
  const scope =
    lens === 'ack'
      ? t`提交至确认 / 拒单`
      : lens === 'fill'
        ? t`末级单 · 按单数`
        : section
          ? [section.currency, section.label].filter(Boolean).join(' · ')
          : t`暂无可计价成交`
  return (
    <div className="kc-venue-results">
      <div className="kc-venue-tools">
        <Segmented
          size="sm"
          label={t`场所对比`}
          value={lens}
          options={[
            ['summary', t`概览`],
            ['cost', feeOnly ? t`高费率` : t`高成本`],
            ['fill', t`低成交率`],
            ['ack', t`慢确认`],
          ]}
          onValue={(id) => {
            if (!id) return setSort(null)
            if (id !== 'summary' && id !== 'cost' && id !== 'fill' && id !== 'ack') return
            setLens(id)
            setSort(null)
          }}
        />
        <span className="kc-cost-note" title={scope}>
          {scope}
        </span>
      </div>
      <div className="kc-exec-scroll">
        <SortableTable
          rows={rows}
          rowKey="venue"
          caption={t`子单与独立单结果`}
          columns={columns[lens]}
          sorting={{
            sort: sort && columns[lens].some((column) => column.key === sort.key) ? sort : preset[lens],
            onSortChange: setSort,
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
          presentation={{ variant: 'compact', emptyMessage: t`暂无订单或成交` }}
        />
      </div>
    </div>
  )
}
