// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { Sparkline } from '@katana-ui/react'
import { dec, parseDec, type Account } from '@katanaview/ledger'
import { formatDate, formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { deepestDrawdown } from './returns-curve'
import { NumberInput } from '../../../ui/NumberInput'
import { Segmented } from '../../../ui/Segmented'
import { Select } from '../../../ui/Select'
import { Button } from '../../../ui/Button'
import { EquityCurve } from '../../kit/table/EquityCurve'
import { ListTable } from '../../kit/table/ListTable'
import {
  bookedPeriods,
  performancePeriods,
  strategyCorrelations,
  strategyHistory,
  strategyNames,
} from './portfolio-history'
import { PortfolioRolling, type StatementRange } from './PortfolioStatement'
import { PortfolioReconstruction } from './PortfolioReconstruction'
import type { AttributionInputs, readAttribution } from './portfolio-performance'

type Range = StatementRange
const amount = (v: string | null) => parseDec(v)?.toFormat(2) ?? '—'
const pct = (v: string | null) => (v === null ? '—' : (Number(v) * 100).toFixed(2) + '%')
const corr = (v: number | null) => (v === null ? '—' : v.toFixed(3))

function curveData(
  periods: ReturnType<typeof performancePeriods>,
  history: ReturnType<typeof strategyHistory> | undefined,
  capital: number,
) {
  let net = history ? dec(String(capital)) : dec('0')
  let peak = net
  const points = [{ time: periods[0].from, value: net, drawdown: net.minus(peak) }]
  for (const [i, period] of periods.entries()) {
    const value = history ? history[i].total : period.pnl && net.plus(period.pnl)
    if (!value) break
    net = value
    if (value.gt(peak)) peak = value
    points.push({ time: period.to, value, drawdown: value.minus(peak) })
  }
  return points
}

export function PortfolioHistory({
  current,
  identity,
  since,
  now,
  range,
  onRange,
}: {
  current: ReturnType<typeof readAttribution>
  identity: Account
  since: number
  now: number
  range: Range | null
  onRange: (v: Range | null) => void
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const account = identity.id
  const [mode, setMode] = useState('day')
  const [owner, setOwner] = useState('')
  const [bases, setBases] = useState(new Map<string, number>())
  const periods =
    mode === 'nav'
      ? []
      : performancePeriods(current, account, since, now, (time) =>
          formatDate(time, zone).slice(0, mode === 'month' ? 7 : 10),
        )
  const first = periods[0],
    unit = first?.currency
  const consistent = unit && periods.every((p) => p.currency === unit)
  const names = consistent ? strategyNames(periods) : []
  const strategy = names.includes(owner) ? owner : ''
  const capital = bases.get(strategy) ?? 0
  const history = strategy ? strategyHistory(periods, strategy, capital) : []
  const rows = periods.map((p, i) => ({ ...p, strategy: history[i] }))
  const controls = (
    <div className="kc-cost-chips">
      <Segmented
        label={t`收益分期`}
        size="sm"
        value={mode}
        options={[
          ['day', t`按日`],
          ['month', t`按月`],
          ['corr', t`策略相关`],
          ['rolling', t`滚动核对`],
          ['nav', t`收盘重建`],
        ]}
        onValue={(v) => {
          if (v) {
            setMode(v)
            onRange(null)
          }
        }}
      />
      {mode !== 'corr' && mode !== 'rolling' && names.length > 0 && (
        <Select
          width={176}
          label={t`收益曲线来源`}
          value={strategy ? 'strategy:' + strategy : 'account'}
          options={[['account', t`账户净损益`], ...names.map((n) => ['strategy:' + n, n] as const)]}
          onValue={(n) => setOwner(n === 'account' ? '' : n.slice(9))}
        />
      )}
      {mode !== 'corr' && mode !== 'rolling' && strategy && (
        <>
          {t`假设期初本金`}{' '}
          <NumberInput
            size="sm"
            width={124}
            label={t`假设期初本金`}
            value={capital}
            min={0}
            step={100}
            unit={unit ?? ''}
            onValue={(n) => setBases(new Map(bases).set(strategy, n))}
          />
        </>
      )}
      {range && <Button size="sm" onClick={() => onRange(null)}>{t`取消分期筛选`}</Button>}
    </div>
  )
  if (mode === 'rolling')
    return (
      <>
        {controls}
        <PortfolioRolling
          current={current}
          account={identity}
          since={since}
          now={now}
          periods={periods}
          onRange={onRange}
        />
      </>
    )
  if (mode === 'nav')
    return (
      <>
        {controls}
        <PortfolioReconstruction
          account={identity}
          current={current}
          since={since}
          now={now}
          range={range}
          onRange={onRange}
        />
      </>
    )
  if (!first)
    return (
      <>
        {controls}
        {mode === 'corr' ? (
          <div className="kc-cost-note">{t`至少需要两个不同时刻的权益快照`}</div>
        ) : (
          <BookedPeriods
            current={current}
            account={account}
            since={since}
            now={now}
            month={mode === 'month'}
            onRange={onRange}
          />
        )}
      </>
    )
  if (mode === 'corr')
    return (
      <>
        {controls}
        <ContributionPairs periods={consistent ? periods : []} onRange={onRange} />
      </>
    )
  const title = strategy ? (capital ? t`策略资金情景` : t`累计已记账贡献`) : t`扣除出入金后累计净损益`
  const points = curveData(periods, strategy ? history : undefined, capital).map(({ time, value, drawdown }) => ({
    time,
    equity: value.toNumber(),
    drawdown: drawdown.toNumber(),
    title: formatDateTime(time, zone),
    equityText: value.toFormat(2),
    drawdownText: drawdown.toFormat(2),
  }))
  const drawdown = new Map(points.map((p) => [p.time, p.drawdownText]))
  const deepest = deepestDrawdown(points)
  const pick = (from: number, to: number) => {
    const selected = periods.filter((p) => p.to >= from && p.to <= to)
    if (selected.length) onRange({ from: selected[0].from, to: selected[selected.length - 1].to })
  }
  return (
    <>
      {controls}
      <div className="kc-cost-chips">
        {t`区间起点`}
        <Select
          width={166}
          label={t`分期起点`}
          value={String(range?.from ?? first.from)}
          options={periods.map((p) => [String(p.from), formatDateTime(p.from, zone)] as const)}
          onValue={(v) =>
            onRange({ from: Number(v), to: range && range.to > Number(v) ? range.to : periods[periods.length - 1].to })
          }
        />
        {t`区间终点`}
        <Select
          width={166}
          label={t`分期终点`}
          value={String(range?.to ?? periods[periods.length - 1].to)}
          options={periods.map((p) => [String(p.to), formatDateTime(p.to, zone)] as const)}
          onValue={(v) => onRange({ from: range && range.from < Number(v) ? range.from : first.from, to: Number(v) })}
        />
      </div>
      {consistent && points.length === periods.length + 1 ? (
        <div className="kc-run-curve">
          <EquityCurve
            title={title + ' · ' + unit}
            name={title}
            label={title}
            axis={(n) => n.toFixed(2)}
            zone={zone}
            points={points}
            actions={
              <Button
                size="sm"
                disabled={!deepest}
                onClick={() => deepest && pick(deepest.from, deepest.to)}
              >{t`最深一段回撤`}</Button>
            }
            select={{
              range,
              label: t`拖选分期查看收支`,
              onPick: (i) => {
                const p = periods[Math.max(0, i - 1)]
                onRange({ from: p.from, to: p.to })
              },
              onBrush: pick,
              onClear: () => onRange(null),
            }}
          />
        </div>
      ) : (
        <div className="kc-cost-note">{t`有缺失金额、估算平仓或异币，停止拼接曲线`}</div>
      )}
      {strategy && (
        <div className="kc-cost-note">{t`只累计本策略平仓和成交费用。填入假设本金可看情景收益率，未分摊账户出入金、浮盈和未归属损益。`}</div>
      )}
      <ListTable
        label={t`分期收益与差额`}
        rows={rows}
        maxHeight={240}
        rowId={(p) => String(p.to)}
        columns={[
          {
            id: 'end',
            label: t`期末日期`,
            width: 121,
            cell: (p) => (
              <Button
                size="sm"
                title={formatDateTime(p.from, zone) + ' – ' + formatDateTime(p.to, zone)}
                onClick={() => onRange({ from: p.from, to: p.to })}
              >
                {p.name}
              </Button>
            ),
          },
          { id: 'unit', label: t`币种`, width: 69, cell: (p) => p.currency ?? '—' },
          { id: 'open', label: t`期初权益`, width: 105, align: 'end', cell: (p) => amount(p.start) },
          { id: 'equity', label: t`期末权益`, width: 105, align: 'end', cell: (p) => amount(p.end) },
          { id: 'external', label: t`净出入金`, width: 95, align: 'end', cell: (p) => amount(p.external) },
          {
            id: 'booked',
            label: t`已记账`,
            width: 95,
            align: 'end',
            cell: (p) => (p.complete ? amount(p.booked) : '—'),
          },
          { id: 'floating', label: t`浮盈变动`, width: 95, align: 'end', cell: (p) => p.floating?.toFormat(2) ?? '—' },
          { id: 'gap', label: t`未解释差额`, width: 95, align: 'end', cell: (p) => p.residual?.toFormat(2) ?? '—' },
          { id: 'pnl', label: t`净损益`, width: 95, align: 'end', cell: (p) => p.pnl?.toFormat(2) ?? '—' },
          { id: 'return', label: t`时间加权收益`, width: 115, align: 'end', cell: (p) => pct(p.twr) },
          { id: 'drawdown', label: t`回撤金额`, width: 110, align: 'end', cell: (p) => drawdown.get(p.to) ?? '—' },
          ...(strategy
            ? [
                {
                  id: 'contribution',
                  label: t`策略贡献`,
                  width: 105,
                  cell: (p: (typeof rows)[number]) => p.strategy.net?.toFormat(2) ?? '—',
                },
                {
                  id: 'rate',
                  label: t`情景收益率`,
                  width: 108,
                  cell: (p: (typeof rows)[number]) => pct(p.strategy.rate?.toString() ?? null),
                },
              ]
            : []),
        ]}
      />
    </>
  )
}

function ContributionPairs({
  periods,
  onRange,
}: {
  periods: ReturnType<typeof performancePeriods>
  onRange: (v: Range) => void
}) {
  const { t } = useLingui()
  const [span, setSpan] = useState(20)
  const [key, setKey] = useState('')
  const zone = useDisplayZone()
  const { count, pairs } = strategyCorrelations(periods, span)
  const current = pairs.find((p) => JSON.stringify([p.a, p.b]) === key)
  return (
    <>
      <div className="kc-cost-chips">
        {t`滚动窗口`}
        <NumberInput
          size="sm"
          width={86}
          label={t`滚动样本数`}
          min={2}
          step={1}
          value={span}
          onValue={(n) => setSpan(Math.trunc(n))}
        />
        {t`按同期日贡献除以账户期初权益计算，仅纳入相隔 24 小时、收支完整的样本`} · {count}
      </div>
      {!pairs.length ? (
        <div className="kc-cost-note">{t`需要同一币种下至少两条有入账记录的策略`}</div>
      ) : (
        <ListTable
          label={t`策略日贡献相关`}
          rows={pairs}
          maxHeight={240}
          rowId={(p) => JSON.stringify([p.a, p.b])}
          columns={[
            {
              id: 'pair',
              label: t`策略组合`,
              width: 250,
              cell: (p) => (
                <Button size="sm" onClick={() => setKey(JSON.stringify([p.a, p.b]))}>
                  {p.a} / {p.b}
                </Button>
              ),
            },
            { id: 'all', label: t`全期相关`, width: 94, cell: (p) => corr(p.overall) },
            { id: 'last', label: t`最近窗口`, width: 94, cell: (p) => corr(p.last) },
            {
              id: 'chart',
              label: t`滚动相关`,
              width: 137,
              cell: (p) =>
                p.curves.length > 1 && p.curves.every((c) => c.value !== null) ? (
                  <Sparkline label={p.a + ' / ' + p.b} className="kc-an-spark" values={p.curves.map((c) => c.value!)} />
                ) : (
                  '—'
                ),
            },
            {
              id: 'note',
              label: t`提示`,
              width: 166,
              cell: (p) =>
                p.overall === null
                  ? t`样本不足或没有波动`
                  : Math.abs(p.last ?? p.overall) > 1 - 1e-10
                    ? t`完全相关`
                    : '',
            },
          ]}
        />
      )}
      {current && current.curves.length > 0 && (
        <ListTable
          label={t`滚动相关明细`}
          rows={current.curves}
          maxHeight={240}
          rowId={(r) => String(r.time)}
          columns={[
            {
              id: 'day',
              label: t`截至`,
              width: 135,
              cell: (r) => (
                <Button size="sm" onClick={() => onRange({ from: r.from, to: r.time })}>
                  {formatDate(r.time, zone)}
                </Button>
              ),
            },
            { id: 'value', label: current.a + ' / ' + current.b, width: 260, cell: (r) => corr(r.value) },
          ]}
        />
      )}
    </>
  )
}

function BookedPeriods({
  current,
  account,
  since,
  now,
  month,
  onRange,
}: {
  current: AttributionInputs
  account: string
  since: number
  now: number
  month: boolean
  onRange: (v: Range) => void
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const rows = bookedPeriods(current, account, since, now, (time) => formatDate(time, zone).slice(0, month ? 7 : 10))
  return (
    <>
      <div className="kc-cost-note">{t`不足两个权益快照，仅按实际入账时间分期，出入金不计入已记账贡献。`}</div>
      {rows.length > 0 && (
        <ListTable
          label={t`分期收益与差额`}
          maxHeight={240}
          rows={rows}
          rowId={(r) => JSON.stringify([r.name, r.currency])}
          columns={[
            {
              id: 'date',
              label: t`入账日期`,
              width: 126,
              cell: (r) => (
                <Button size="sm" onClick={() => onRange({ from: r.from, to: r.to })}>
                  {r.name}
                </Button>
              ),
            },
            { id: 'currency', label: t`币种`, width: 91, cell: (r) => r.currency },
            { id: 'external', label: t`净出入金`, width: 97, cell: (r) => amount(r.external) },
            { id: 'gross', label: t`平仓毛盈亏`, width: 111, cell: (r) => amount(r.gross) },
            { id: 'fees', label: t`成交费用`, width: 101, cell: (r) => amount(r.fees) },
            { id: 'other', label: t`其余收支`, width: 104, cell: (r) => amount(r.other) },
            { id: 'booked', label: t`已记账`, width: 108, cell: (r) => amount(r.booked) },
            { id: 'strategy', label: t`策略`, width: 196, cell: (r) => r.byStrategy.join(' / ') || '—' },
          ]}
        />
      )}
    </>
  )
}
