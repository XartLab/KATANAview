// SPDX-License-Identifier: AGPL-3.0-only
import { AttributionBars, DataGrid } from '@katana-ui/react/blocks'
import { PnlText } from '@katana-ui/react/quotes'
import { useLingui } from '@lingui/react/macro'
import { dec, formatSignedMoney, type Dec, type Trip } from '@katanaview/ledger'
import { useMemo, useState } from 'react'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { Button } from '../../../ui/Button'
import { Select } from '../../../ui/Select'
import { localZoneName } from '../../../time/zone'
import type { ListColumn } from '../../kit/table/ListTable'
import type { ActionResult } from '../../kit/types'
import { instrumentCode } from '../../ledger-tables/ledger-view'
import { averageText, quantityText } from './activity'
import { closedReturns } from './closed-returns'
import type { StrategyView } from './types'

export type InstanceReview = {
  trips: readonly Trip[]
  locate?: (trip: Trip, closeTime: number) => ActionResult
}

const signed = (n: Dec) => (n.gt(0) ? '+' : '') + n.toFormat()

// OpenMarket 的 Performance / Trades（2026-12-24 读 https://openmarket.xyz/wrun/strategies/reading-the-tester）。
// 这里是实例已平仓结果，没有资金基数，不推算收益率或权益。
export function InstanceReturns({ view, review }: { view: StrategyView; review: InstanceReview }) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const timeZone = zone === 'local' ? localZoneName() : zone === 'utc' ? 'UTC' : zone
  const { selected, symbol } = view
  const { trips, locate } = review
  const groups = useMemo(() => closedReturns(trips), [trips])
  const symbols = [...new Set([...(selected?.symbols ?? []), ...(selected?.fills.map((f) => f.instrumentId) ?? [])])]
  return (
    <div className="kc-run-returns">
      {symbols.length > 1 && (
        <Select
          label={t`复盘品种`}
          value={symbol}
          options={symbols.map((s) => [s, s] as const)}
          onValue={view.pickSymbol}
        />
      )}
      {!groups.length && (
        <p className="kc-run-empty" role="status">
          {symbol && `${instrumentCode(symbol)} · `}
          {trips.some((r) => r.status === 'open') ? t`尚未平仓` : t`暂无可核对的已平仓交易`}
        </p>
      )}
      {groups.map(({ currency, trades, gross, fees, net, otherFees }) => {
        const count = trades.length
        const shareLabel = gross.lt(0) ? t`占毛亏` : t`占毛利`
        // 组件传各项绝对值占比。将分母换成毛盈亏的绝对值，零毛盈亏不显示比率。
        const grossShare = gross.isZero() ? null : gross.abs().div(gross.abs().plus(fees.abs())).toNumber()
        const feeImpact = fees.negated()
        const items = [
          { key: 'gross', label: t`毛盈亏`, value: gross.toNumber() },
          {
            key: 'fees',
            label: fees.lt(0) ? t`手续费返还` : t`手续费`,
            value: feeImpact.toNumber(),
            kind: 'fee' as const,
          },
        ]
        const scope = view.orderId ? t`所选委托涉及的完整交易` : t`已平仓`
        return (
          <section key={currency}>
            <AttributionBars
              title={t`盈亏构成`}
              label={t`已平仓盈亏构成`}
              items={items}
              meta={() => `${instrumentCode(trades[0].trip.instrument)} · ${scope} · ${timeZone}`}
              readouts={[
                {
                  key: 'net',
                  label: t`净盈亏`,
                  text: `${formatSignedMoney(net, currency)} ${currency}`,
                  value: net.toNumber(),
                },
              ]}
              formatValue={(value) => signed(dec(String(value)))}
              formatShare={(share) => (grossShare ? `${((share / grossShare) * 100).toFixed(1)}%` : '—')}
              labels={{ share: shareLabel, other: (n) => t`其他 ${n} 项` }}
              heads={{
                index: t`序`,
                item: t`项目`,
                value: currency,
                share: shareLabel,
                shareTitle: t`该项金额与毛盈亏的绝对值之比`,
              }}
              actionLabels={{ group: t`操作`, table: t`看表`, exportCsv: t`导出 CSV`, fullscreen: t`全屏` }}
              footer={{ count: t`${count} 笔已平仓`, source: t`交易台账`, note: t`净盈亏已扣同币种手续费` }}
            />
            {otherFees.length > 0 && (
              <p className="kc-run-partial">
                {t`其他币种费用未折算`} · {otherFees.map((f) => `${f.amount} ${f.currency}`).join(' · ')}
              </p>
            )}
            <ClosedTrades view={view} rows={trades} locate={locate} />
          </section>
        )
      })}
    </div>
  )
}

type Result = ReturnType<typeof closedReturns>[number]['trades'][number]

function ClosedTrades({
  view,
  rows,
  locate,
}: {
  view: StrategyView
  rows: Result[]
  locate: InstanceReview['locate']
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const [error, setError] = useState('')
  const priceTime = (r: Result, at: number, price: string | null) => (
    <span className="kc-run-pair">
      <span>{averageText(view.selected, r.trip.instrument, price)}</span>
      <span>{formatDateTime(at, zone)}</span>
    </span>
  )
  const columns: ListColumn<Result>[] = [
    {
      id: 'side',
      label: t`最大持仓`,
      width: 94,
      cell: ({ trip }) => (
        <span className="kc-run-pair">
          <span>{trip.direction === 'long' ? t`多` : t`空`}</span>
          <span>{quantityText(view.selected, trip.instrument, trip.maxQty, true)}</span>
        </span>
      ),
    },
    { id: 'entry', label: t`开仓均价`, width: 144, cell: (r) => priceTime(r, r.trip.openTime, r.trip.avgEntry) },
    { id: 'exit', label: t`平仓均价`, width: 144, cell: (r) => priceTime(r, r.closeTime, r.trip.avgExit) },
    {
      id: 'net',
      label: t`净盈亏`,
      width: 120,
      align: 'end',
      text: (r) => signed(r.net),
      cell: (r) => <PnlText value={r.net.toNumber()}>{signed(r.net)}</PnlText>,
    },
    {
      id: 'chart',
      label: t`图表`,
      width: 82,
      align: 'end',
      cell: (r) =>
        locate ? (
          <Button
            size="sm"
            onClick={() => {
              const result = locate(r.trip, r.closeTime)
              if (!result.ok) setError(result.message)
            }}
          >{t`图上查看`}</Button>
        ) : (
          <span>{t`未联动`}</span>
        ),
    },
  ]
  return (
    <>
      <DataGrid
        label={t`已平仓交易`}
        rows={rows}
        rowId={(r) => r.trip.id}
        columns={columns}
        layout={columns.map(({ id, width, label, align }) => ({ id, width, label, align, visible: true }))}
        timeZone={zone}
        interactive={false}
        fit
        // 同运行中心的四行明细高度。在 640 × 610 和 1280 × 720 下量得表头 25、双行单元格 49。
        maxHeight={25 + 4 * 49}
        stretch
        autoRowHeight
        collapseColumns={false}
        ruled
      />
      {error && <p role="alert">{error}</p>}
    </>
  )
}
