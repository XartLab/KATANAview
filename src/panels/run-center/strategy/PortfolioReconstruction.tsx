// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useMemo, useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { ZERO, pairFills, pnlCurrency, type Account, type Batch, type Dec, type Ledger } from '@katanaview/ledger'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { Button } from '../../../ui/Button'
import { Select } from '../../../ui/Select'
import { EquityCurve } from '../../kit/table/EquityCurve'
import { ListTable } from '../../kit/table/ListTable'
import { readSpecs } from '../../ledger-tables/ledger-view'
import {
  navFills,
  navPeriodOf,
  navSettled,
  settleKey,
  tradingDayOf,
  yearDaysOf,
  type NavModelInput,
} from '../../ledger-tables/nav-view'
import { useManyDayCloses } from '../../ledger-tables/use-day-closes'
import { useLedgerRead } from '../../ledger-tables/use-ledger'
import { byKey } from './market-breakdown'
import { observedSnapshots, type readAttribution } from './portfolio-performance'
import { ambiguousPairing, reconstructedPeriods, reconcileReconstruction } from './portfolio-reconstruction'
import { deepestDrawdown } from './returns-curve'

type Range = { from: number; to: number }
const amount = (n: Dec | null) => n?.toFormat(2) ?? '—'
export function PortfolioReconstruction({
  account,
  current,
  since,
  now,
  range,
  onRange,
}: {
  account: Account
  current: ReturnType<typeof readAttribution>
  since: number
  now: number
  range: Range | null
  onRange: (r: Range | null) => void
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const [picked, setPicked] = useState('')
  const specs = useLedgerRead(readSpecs)
  const batches = useLedgerRead(
    useCallback(
      (ledger: Ledger) =>
        new Map((ledger.queryAll({ kind: 'batches', account: account.id }) as Batch[]).map((b) => [b.id, b])),
      [account.id],
    ),
  )
  const until = account.replay?.lastTime ?? now
  const from = since === 0 ? 0 : Math.max(0, until - (now - since))
  const reset = account.paper?.lastResetAt ?? account.replay?.start ?? 0
  const fills = useMemo(
    () => current.trades.filter((f) => f.deletedAt === null && f.time >= reset),
    [current.trades, reset],
  )
  const names = [
    ...new Set(
      fills.flatMap((f) => {
        const owner = current.owner(f.id)
        return owner.kind === 'strategy' && owner.name ? [owner.name] : []
      }),
    ),
  ].sort()
  const selected = names.includes(picked) ? picked : ''
  const ambiguous = ambiguousPairing(current, selected, until)
  const trades = useMemo(
    () =>
      fills.filter((f) => {
        const owner = current.owner(f.id)
        return !selected || (owner.kind === 'strategy' && owner.name === selected)
      }),
    [fills, current, selected],
  )
  const groups = useMemo(
    () =>
      byKey(trades, (f) => f.instrument).flatMap(([symbol, rows]) => {
        const legs = account.positionMode === 'hedge' ? (['long', 'short'] as const) : (['net'] as const)
        return legs
          .map((leg) => ({ symbol, leg, rows: leg === 'net' ? rows : rows.filter((f) => f.positionSide === leg) }))
          .filter((g) => g.rows.length)
      }),
    [trades, account.positionMode],
  )
  const symbols = [...new Set(groups.map((g) => g.symbol))].sort()
  const missing = symbols.filter((s) => !specs.has(s))
  const first = trades.reduce((min, f) => Math.min(min, f.time), until)
  const opening = selected ? undefined : observedSnapshots(current, Math.max(reset, from), first - 1, account.id).at(-1)
  const start =
    opening?.currency === account.currency && opening.source === 'exchange' ? opening.time : Math.max(0, first - 1)
  const bounds = Math.max(0, Math.max(start, from) - 14 * 86400000)
  const days = symbols.map((s) => settleKey(until, s)).join(',')
  const closes = useManyDayCloses(
    ambiguous ? [] : symbols,
    bounds,
    until,
    days + '|' + Math.floor(bounds / 86400000) + '|' + trades.length,
  )
  const unavailable = symbols.filter((s) => closes.get(s)?.state !== 'ready')
  const unsupported =
    account.positionMode === 'hedge' && trades.some((f) => f.positionSide !== 'long' && f.positionSide !== 'short')
  const unmatched = useMemo(
    () =>
      groups.some(({ symbol, leg, rows }) => {
        const spec = specs.get(symbol)
        return (
          spec && pairFills(rows, spec, account.costMethod, leg).matches.some((m) => m.flags.includes('missingOpen'))
        )
      }),
    [specs, groups, account.costMethod],
  )
  const instrument = symbols[0]
  const input = useMemo((): NavModelInput | null => {
    if (!instrument || unsupported || unmatched || ambiguous || missing.length || unavailable.length) return null
    return {
      instruments: groups.map(({ symbol, leg, rows }) => {
        const state = closes.get(symbol)
        return {
          instrument: symbol,
          leg,
          costMethod: account.costMethod,
          spec: specs.get(symbol)!,
          fills: navFills(rows, batches, !!account.paper),
          last: null,
          closes: state?.state === 'ready' ? state.closes : [],
        }
      }),
      cash: null,
      start,
      currency: account.currency,
      asOf: until,
      benchmark: null,
      day: tradingDayOf(until, instrument),
      yearDays: yearDaysOf(instrument),
    }
    // 收盘重建只需在成交、补记或交易所收盘边界变化时更新。
    // oxlint-disable-next-line react/exhaustive-deps
  }, [
    instrument,
    unsupported,
    unmatched,
    account.costMethod,
    ambiguous,
    missing.length,
    unavailable.length,
    groups,
    closes,
    specs,
    batches,
    account.paper,
    account.currency,
    start,
    days,
  ])
  const series = useMemo(() => input && navSettled(input), [input])
  const rebuilt = series
    ? reconstructedPeriods(series, selected ? [] : current.cashflows, account.currency, start, from)
    : []
  const rows = reconcileReconstruction(rebuilt, selected ? null : current, account.id, account.currency)
  const controls = (
    <div className="kc-cost-chips">
      <Select
        label={t`重建来源`}
        width={184}
        value={selected ? 'strategy:' + selected : 'account'}
        options={[['account', t`账户全部成交`], ...names.map((n) => ['strategy:' + n, n] as const)]}
        onValue={(v) => {
          setPicked(v === 'account' ? '' : v.slice(9))
          onRange(null)
        }}
      />
      <span>
        {t`按成交与日线收盘重建，外部出入金不算损益`} · {account.currency}
      </span>
      {selected && <span>{t`账户级收支未分摊`}</span>}
    </div>
  )
  const foreign = symbols.filter((s) => specs.has(s) && pnlCurrency(specs.get(s)!) !== account.currency)
  if (!rows.length || !series || !input || foreign.length || series.otherFees.length)
    return (
      <>
        {controls}
        <div className="kc-cost-note">
          {unsupported
            ? t`双向持仓的部分成交没有方向，无法拆分`
            : unmatched
              ? t`存在缺少开仓记录的平仓，无法重建`
              : !symbols.length
                ? t`此账户没有成交`
                : ambiguous
                  ? t`存在跨策略或估算平仓，请查看账户合计`
                  : missing.length
                    ? t`缺少合约规格` + ' · ' + missing.join(' / ')
                    : foreign.length
                      ? t`结算币不同，无法按账户币重建` + ' · ' + foreign.join(' / ')
                      : series?.otherFees.length
                        ? t`缺少历史手续费汇率` + ' · ' + series.otherFees.map((f) => f.currency).join(' / ')
                        : unavailable.length
                          ? t`等待收盘行情` + ' · ' + unavailable.join(' / ')
                          : t`所选窗口没有已收盘日线`}
        </div>
      </>
    )
  const firstRow = rows[0]
  const base = firstRow.anchored ? firstRow.from : firstRow.to
  const points = [
    { time: base, total: ZERO, drawdown: ZERO },
    ...rows.filter((r) => r.anchored).map((r) => ({ time: r.to, total: r.total, drawdown: r.drawdown })),
  ]
  const curve = points.flatMap((r) =>
    r.total && r.drawdown
      ? [
          {
            time: r.time,
            title: formatDateTime(r.time, zone),
            equity: r.total.toNumber(),
            equityText: amount(r.total),
            drawdown: r.drawdown.toNumber(),
            drawdownText: amount(r.drawdown),
          },
        ]
      : [],
  )
  const choose = (a: number, b: number) => {
    const selectedRows = rows.filter((r) => r.anchored && r.to >= a && r.to <= b)
    if (selectedRows.length) onRange({ from: selectedRows[0].from, to: selectedRows[selectedRows.length - 1].to })
  }
  const last = rows.find((r) => r.to === range?.to)
  const period = last ? navPeriodOf(series, input, [last.index, last.index + 2]) : null
  const deepest = deepestDrawdown(curve)
  return (
    <>
      {controls}
      {curve.length === points.length && curve.length > 1 && (
        <div className="kc-run-curve">
          <EquityCurve
            label={t`重建损益与回撤`}
            title={t`重建损益与回撤`}
            name={t`累计净损益`}
            axis={(v) => v.toFixed(2)}
            points={curve}
            zone={zone}
            actions={
              <Button
                size="sm"
                disabled={!deepest}
                onClick={() => deepest && choose(deepest.from, deepest.to)}
              >{t`最深一段回撤`}</Button>
            }
            select={{
              range,
              label: t`拖选重建区间`,
              onPick: (i) => {
                const end = curve[Math.max(1, i)].time
                choose(end, end)
              },
              onBrush: choose,
              onClear: () => onRange(null),
            }}
          />
        </div>
      )}
      <ListTable
        label={t`收盘损益重建`}
        rows={rows}
        maxHeight={250}
        rowId={(r) => String(r.to)}
        columns={[
          {
            id: 'day',
            label: t`交易日`,
            width: 121,
            cell: (r) => (
              <Button size="sm" onClick={() => onRange({ from: r.from, to: r.to })}>
                {r.point.day}
              </Button>
            ),
          },
          { id: 'closed', label: t`平仓`, width: 90, cell: (r) => amount(r.realized) },
          { id: 'open', label: t`浮盈变动`, width: 101, cell: (r) => amount(r.floating) },
          { id: 'fees', label: t`成交费用`, width: 99, cell: (r) => amount(r.fees) },
          { id: 'cash', label: t`其余收支`, width: 97, cell: (r) => (selected ? '—' : amount(r.adjustments)) },
          { id: 'flow', label: t`净出入金`, width: 102, cell: (r) => (selected ? '—' : amount(r.deposits)) },
          { id: 'profit', label: t`当日净损益`, width: 108, cell: (r) => amount(r.profit) },
          { id: 'pnl', label: t`累计净损益`, width: 104, cell: (r) => amount(r.total) },
          {
            id: 'note',
            label: t`依据`,
            width: 166,
            cell: (r) =>
              !r.anchored
                ? t`区间基点`
                : r.foreign
                  ? t`含异币收支`
                  : r.point.missing.length
                    ? t`缺少收盘价` + ' ' + r.point.missing.join(' / ')
                    : r.point.stale.length
                      ? t`沿用旧价` + ' ' + r.point.stale.join(' / ')
                      : r.point.corrections.length
                        ? t`补记冲正` + ' × ' + r.point.corrections.length
                        : t`日线收盘`,
          },
          { id: 'drawdown', label: t`回撤金额`, width: 110, cell: (r) => amount(r.drawdown) },
          { id: 'measured', label: t`同刻实测损益`, width: 118, cell: (r) => amount(r.observed) },
          { id: 'difference', label: t`实测减重建`, width: 112, cell: (r) => amount(r.difference) },
        ]}
      />
      {period && (
        <ListTable
          label={t`重建期末持仓`}
          rows={period.holdings}
          rowId={(r, i) => JSON.stringify([r.instrument, i])}
          columns={[
            { id: 'instrument', label: t`品种`, width: 160, cell: (r) => r.instrument },
            { id: 'qty', label: t`数量`, width: 107, cell: (r) => r.qty },
            { id: 'price', label: t`成本价`, width: 120, cell: (r) => r.avgPrice ?? '—' },
            {
              id: 'close',
              label: t`收盘价`,
              width: 120,
              cell: (r) => (r.stale ? t`旧价` + ' ' + r.close : (r.close ?? '—')),
            },
            {
              id: 'floating',
              label: t`期末浮盈`,
              width: 127,
              cell: (r) => (r.unrealized && !r.stale ? r.unrealized.amount + ' ' + r.unrealized.currency : '—'),
            },
          ]}
        />
      )}
    </>
  )
}
