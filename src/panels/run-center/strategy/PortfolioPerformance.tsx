// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { AttributionBars } from '@katana-ui/react/blocks'
import { dec, type Account, type Ledger } from '@katanaview/ledger'
import { PortfolioStatement, type StatementRange } from './PortfolioStatement'
import { PortfolioLedger, ledgerWindow, type LedgerBook } from './PortfolioLedger'
import { PortfolioHistory } from './PortfolioHistory'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { Button } from '../../../ui/Button'
import { Select } from '../../../ui/Select'
import { Segmented } from '../../../ui/Segmented'
import { StatStrip } from '../../../ui/StatStrip'
import { useLedgerRead } from '../../ledger-tables/use-ledger'
import { ownerText } from '../../ledger-tables/attribution'
import { FEE_KIND_NAMES } from '../../ledger-tables/ledger-view'
import { scopeOf } from '../../ledger-tables/book-overview'
import {
  summarizeEntries,
  contributionGroups,
  pairedPerformance,
  periodAttribution,
  readAttribution,
  readHistory,
  type PeriodEntry,
} from './portfolio-performance'

const money = (value: string | null) => (value === null ? '—' : dec(value).toFormat(2))
const pct = (value: number | string | null) => (value === null ? '—' : (Number(value) * 100).toFixed(2) + '%')

export function PortfolioPerformance({
  account,
  accounts,
  now,
  leaves,
  specs,
}: LedgerBook & {
  account: Account
  accounts: Account[]
  now: number
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const [days, setDays] = useState('30')
  const [history, setHistory] = useState(false)
  const [range, setRange] = useState<StatementRange | null>(null)
  const [ref, setRef] = useState('')
  const [dimension, setDimension] = useState('strategy')
  const candidates = accounts.filter(
    (a) => a.id !== account.id && a.currency === account.currency && scopeOf(a) === scopeOf(account),
  )
  const compare = candidates.some((a) => a.id === ref) ? ref : ''
  const current = useLedgerRead(useCallback((ledger: Ledger) => readAttribution(ledger, account.id), [account.id]))
  const benchmark = useLedgerRead(
    useCallback((ledger: Ledger) => (compare ? readHistory(ledger, compare) : null), [compare]),
  )
  const since = days === 'all' ? 0 : now - Number(days) * 86400000
  const result = periodAttribution(current, account.id, range?.from ?? since, range?.to ?? now)
  const { from, to, currency, performance, sections } = result
  const [selection, setSelection] = useState<{ unit: string; symbol?: string }>()
  const windowData = ledgerWindow({ current, result, leaves, specs })
  const { units } = windowData
  const unit = [selection?.unit, account.currency].find((u) => u && units.includes(u)) ?? units[0] ?? account.currency
  const focus = history || unit !== selection?.unit ? undefined : selection?.symbol
  const metrics = benchmark
    ? pairedPerformance(current, benchmark, range?.from ?? since, range?.to ?? now, account.currency)
    : null
  return (
    <section className="kc-asset-group" aria-label={t`区间归因`}>
      <div className="kc-cost-chips">
        <Segmented
          size="sm"
          label={t`归因区间`}
          value={days}
          options={[
            ['7', t`7 天`],
            ['30', t`30 天`],
            ['90', t`90 天`],
            ['all', t`全部`],
          ]}
          onValue={(v) => {
            if (v) {
              setDays(v)
              setSelection(undefined)
              setRange(null)
            }
          }}
        />
        <Segmented
          size="sm"
          label={t`贡献维度`}
          value={dimension}
          options={[
            ['strategy', t`按策略`],
            ['instrument', t`按品种`],
            ['item', t`按收支项`],
          ]}
          onValue={(v) => v && setDimension(v)}
        />
        <Button
          size="sm"
          onClick={() => {
            setHistory(!history)
            setSelection(undefined)
            setRange(null)
          }}
        >
          {history ? t`收起分期` : t`收益分期`}
        </Button>
        {!!candidates.length && (
          <Select
            label={t`对照账户`}
            width={200}
            value={compare || 'none'}
            options={[['none', t`不设对照`], ...candidates.map((a) => [a.id, a.name] as const)]}
            onValue={(v) => setRef(v === 'none' ? '' : v)}
          />
        )}
        <span>
          {result.bounded
            ? formatDateTime(from, zone) + ' – ' + formatDateTime(to, zone)
            : t`不足两个权益快照，仅列窗口内已记账的收支`}
        </span>
      </div>
      {!history && (
        <PortfolioLedger
          key={JSON.stringify([unit, days])}
          {...windowData}
          unit={unit}
          pick={focus}
          select={(unit, symbol) => setSelection({ unit, symbol })}
        />
      )}
      {history && (
        <PortfolioHistory
          current={current}
          identity={account}
          since={since}
          now={now}
          range={range}
          onRange={(next) => {
            setRange(next)
            if (next?.source) setDimension('strategy')
          }}
        />
      )}
      {currency && (
        <StatStrip
          label={t`权益核对` + ' · ' + currency}
          items={[
            { id: 'change', label: t`权益变动` + ' · ' + currency, value: result.change?.toFormat(2) ?? '—' },
            { id: 'period-pnl', label: t`扣除出入金后`, value: result.pnl?.toFormat(2) ?? '—' },
            { id: 'floating', label: t`浮盈变动`, value: result.floating?.toFormat(2) ?? '—' },
            { id: 'twr', label: t`时间加权收益`, value: pct(performance.twr) },
            { id: 'assigned', label: t`策略已记账贡献`, value: result.assigned?.toFormat(2) ?? '—' },
            { id: 'unassigned', label: t`非策略及未归属收支`, value: result.unassigned?.toFormat(2) ?? '—' },
            { id: 'reconstructed', label: t`收支与浮盈重建`, value: result.reconstructed?.toFormat(2) ?? '—' },
            { id: 'residual', label: t`未解释差额`, value: result.residual?.toFormat(2) ?? '—' },
          ]}
        />
      )}
      {history && range && <PortfolioStatement current={current} account={account.id} result={result} range={range} />}
      {metrics && (
        <StatStrip
          label={t`同步日收益对比`}
          items={[
            { id: 'paired-days', label: t`同刻日收益样本`, value: metrics.pairs.length },
            { id: 'alpha', label: t`日回归截距`, value: pct(metrics.alpha) },
            { id: 'beta', label: t`对照敏感度`, value: metrics.beta?.toFixed(3) ?? '—' },
            { id: 'residual-vol', label: t`残差日波动`, value: pct(metrics.residual) },
            { id: 'unmatched', label: t`单边样本`, value: metrics.unmatched },
            {
              id: 'tracking-error',
              label: t`日跟踪误差`,
              value: pct(metrics.trackingError),
              hint: t`日收益差的样本标准差`,
            },
            {
              id: 'correlation',
              label: t`日收益相关`,
              value: metrics.correlation?.toFixed(3) ?? '—',
              hint: t`同币种、同起止时刻`,
            },
          ]}
        />
      )}
      <div className="kc-cost-chips">
        {result.bounded && !currency && <span>{t`区间内计价币变化，暂停核对权益`}</span>}
        {result.estimates > 0 && (
          <span>
            {t`未计估算平仓`} · {result.estimates}
          </span>
        )}
        {result.foreign && <span>{t`含异币收支，分币种列示`}</span>}
        {currency && performance.noCashflows && <span>{t`未记出入金，按零出入金计算`}</span>}
        {performance.gaps.length > 0 && (
          <span>
            {t`快照断档`} · {performance.gaps.length}
          </span>
        )}
        {!sections.length && <span>{t`所选时段没有收支记录`}</span>}
      </div>
      {sections
        .filter((s) => (history ? !range?.unit || range.unit === s.unit : s.unit === unit))
        .map((s) =>
          focus === undefined
            ? s
            : summarizeEntries(
                s.unit,
                s.rows.filter((r) => (r.instrument ?? '') === focus && r.kind !== 'deposit' && r.kind !== 'withdraw'),
              ),
        )
        .map((section) => (
          <Contribution
            key={
              JSON.stringify([focus]) +
              section.unit +
              '-' +
              dimension +
              '-' +
              days +
              '-' +
              (range?.from ?? '') +
              '-' +
              (range?.to ?? '')
            }
            initial={dimension === 'strategy' ? range?.source : undefined}
            section={section}
            dimension={dimension}
          />
        ))}
    </section>
  )
}

function Contribution({
  initial,
  section,
  dimension,
}: {
  initial?: string
  section: ReturnType<typeof periodAttribution>['sections'][number]
  dimension: string
}) {
  const { t, i18n } = useLingui()
  const zone = useDisplayZone()
  const [pick, setPick] = useState<string | undefined>(initial)
  const { unit, rows } = section
  const kinds = {
    deposit: t`入金`,
    withdraw: t`出金`,
    funding: t`资金费`,
    interest: t`利息`,
    dividend: t`股息`,
    fee_adjust: t`费用调整`,
    platform_cover: t`平台补偿`,
    other: t`其他`,
    fee: t`手续费`,
    close: t`平仓毛盈亏`,
  }
  const item = (entry: PeriodEntry) => (entry.fee ? i18n._(FEE_KIND_NAMES[entry.fee]) : kinds[entry.kind])
  const owner = (entry: PeriodEntry) => (entry.owner.kind === 'unknown' ? t`未归属` : ownerText(entry.owner))
  const grouped = contributionGroups(rows, dimension).map((g) => {
    const first = g.items[0]
    return {
      ...g,
      label:
        dimension === 'instrument'
          ? (first.instrument ?? t`账户级`)
          : dimension === 'item'
            ? item(first)
            : owner(first),
    }
  })
  const selected = grouped.find((g) => g.key === pick)
  const items = grouped.flatMap((g) =>
    g.net === null
      ? []
      : [
          {
            key: g.key,
            label: g.label,
            value: Number(g.net),
            detail: [{ label: t`记录数`, value: String(g.items.length) }],
          },
        ],
  )
  const label = t`已记账贡献` + ' · ' + unit
  const detail = (selected?.items ?? (pick && initial === pick ? [] : rows)).slice().sort((a, b) => b.time - a.time)
  return (
    <>
      <StatStrip
        label={t`收支拆分` + ' · ' + unit}
        items={[
          { id: 'external', label: t`净出入金` + ' · ' + unit, value: money(section.external) },
          { id: 'realized', label: kinds.close, value: money(section.gross) },
          { id: 'paid-fees', label: t`成交费用`, value: money(section.fees) },
          { id: 'trading', label: t`交易净额`, value: money(section.trading) },
          { id: 'other', label: t`其余收支`, value: money(section.other) },
        ]}
      />
      {items.length > 0 && (
        <AttributionBars
          title={label}
          label={label}
          items={items}
          maxItems={items.length}
          formatValue={(v) => money(String(v))}
          formatShare={pct}
          labels={{ other: (n) => t`其他` + ' ×' + n, share: t`占总绝对值` }}
          heads={{ index: '#', item: t`来源`, value: t`净额`, share: t`占比`, shareTitle: t`占总绝对值` }}
          footer={{ count: String(items.length), source: t`不含出入金和浮盈变动` }}
          actionLabels={{ group: t`视图`, table: t`表格`, exportCsv: t`导出`, fullscreen: t`全屏` }}
          onSelect={(key) => setPick(key === pick ? undefined : key)}
        />
      )}
      {items.length < grouped.length && <div className="kc-cost-chips">{t`缺少平仓成本的分组仅列明细`}</div>}
      {selected && (
        <div className="kc-cost-chips">
          {selected.label} · {money(selected.net)} {unit}
          <Button size="sm" onClick={() => setPick(undefined)}>{t`全部收支`}</Button>
        </div>
      )}
      {pick && pick === initial && !selected && (
        <div className="kc-cost-chips">
          {t`该来源在此期间没有入账`}
          <Button size="sm" onClick={() => setPick(undefined)}>{t`全部收支`}</Button>
        </div>
      )}
      {!!detail.length && (
        <div className="kc-exec-scroll">
          <table aria-label={t`收支明细` + ' · ' + unit}>
            <thead>
              <tr>
                <th>{t`时间`}</th>
                <th>{t`来源`}</th>
                <th>{t`品种`}</th>
                <th>{t`收支项`}</th>
                <th>
                  {t`金额`} · {unit}
                </th>
                <th>{t`记录编号`}</th>
              </tr>
            </thead>
            <tbody>
              {detail.map((entry, index) => (
                <tr key={entry.id + '-' + index}>
                  <td>{formatDateTime(entry.time, zone)}</td>
                  <td>{owner(entry)}</td>
                  <td>{entry.instrument ?? '—'}</td>
                  <td>{item(entry)}</td>
                  <td title={entry.amount ?? undefined}>{money(entry.amount)}</td>
                  <td>{entry.id}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
