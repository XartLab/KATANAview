// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { type Account, type Ledger } from '@katanaview/ledger'
import { PortfolioStatement, type StatementRange } from './PortfolioStatement'
import { PortfolioLedger, ledgerWindow, type LedgerBook } from './PortfolioLedger'
import { PortfolioControls, PortfolioCostLink } from './PortfolioControls'
import type { StrategyView } from './types'
import type { MarginViews } from '../../ledger-tables/use-margin-account'
import { PortfolioEquity } from './PortfolioEquity'
import { PortfolioContribution } from './PortfolioContribution'
import { PortfolioHistory } from './PortfolioHistory'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { Button } from '../../../ui/Button'
import { Select } from '../../../ui/Select'
import { Segmented } from '../../../ui/Segmented'
import { StatStrip } from '../../../ui/StatStrip'
import { useLedgerRead } from '../../ledger-tables/use-ledger'
import { scopeOf } from '../../ledger-tables/book-overview'
import {
  summarizeEntries,
  pairedPerformance,
  periodAttribution,
  readAttribution,
  readHistory,
} from './portfolio-performance'

const pct = (value: number | string | null) => (value === null ? '—' : (Number(value) * 100).toFixed(2) + '%')

export function PortfolioPerformance({
  account,
  accounts,
  now,
  leaves,
  specs,
  view,
  margins,
  inspectAccount,
}: LedgerBook & {
  account: Account
  accounts: Account[]
  now: number
  margins: MarginViews
  view: StrategyView
  inspectAccount: (id: string) => void
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const [days, setDays] = useState('30')
  const [replay, setReplay] = useState(false)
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
  const combined = replay && units.includes('CNY') && units.includes('USDT') && account.source === 'sim'
  const choices = combined ? [...units, 'combined'] : units
  const unit = [selection?.unit, account.currency].find((u) => u && choices.includes(u)) ?? units[0] ?? account.currency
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
        {(scopeOf(account) === 'sim' || scopeOf(account) === 'replay') && (
          <Button
            aria-pressed={replay}
            size="sm"
            onClick={() => {
              setReplay(!replay)
              setRange(null)
              setSelection(undefined)
              setHistory(false)
            }}
          >
            {replay ? t`返回台账` : t`历史行情回放`}
          </Button>
        )}
        {replay ? (
          units.length > 1 && (
            <Segmented
              label={t`归因币种`}
              size="sm"
              options={choices.map((u) => [u, u === 'combined' ? t`合并 · CNY` : u])}
              value={unit}
              onValue={(v) => v && setSelection({ unit: v })}
            />
          )
        ) : (
          <>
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
          </>
        )}{' '}
      </div>
      {replay ? (
        <PortfolioEquity
          key={JSON.stringify([days, unit])}
          account={account}
          current={current}
          unit={unit}
          specs={specs}
          since={since}
          now={now}
          tools={(from, to, strategy) => (
            <>
              <PortfolioControls
                margins={margins}
                instances={view.instances}
                frame={view.positionAccount}
                now={now}
                account={account}
                accounts={accounts}
                from={from}
                to={to}
                inspect={inspectAccount}
              />
              <PortfolioCostLink
                view={view}
                account={account.id}
                from={from}
                to={to}
                strategy={strategy}
                currency={unit === 'combined' ? undefined : unit}
              />
            </>
          )}
        />
      ) : (
        <>
          <PortfolioControls
            margins={margins}
            instances={view.instances}
            frame={view.positionAccount}
            now={now}
            account={account}
            accounts={accounts}
            from={range?.from ?? since}
            to={range?.to ?? now}
            inspect={inspectAccount}
          />
          <PortfolioCostLink
            view={view}
            account={account.id}
            from={range?.from ?? since}
            to={range?.to ?? now}
            symbol={focus}
            strategy={range?.source}
            currency={unit}
          />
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
          {history && range && (
            <PortfolioStatement current={current} account={account.id} result={result} range={range} />
          )}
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
                    s.rows.filter(
                      (r) => (r.instrument ?? '') === focus && r.kind !== 'deposit' && r.kind !== 'withdraw',
                    ),
                  ),
            )
            .map((section) => (
              <PortfolioContribution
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
        </>
      )}{' '}
    </section>
  )
}
