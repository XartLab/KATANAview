// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { parseDec, type Account, type Dec } from '@katanaview/ledger'
import { formatDate, formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { Button } from '../../../ui/Button'
import { NumberInput } from '../../../ui/NumberInput'
import { Select } from '../../../ui/Select'
import { StatStrip } from '../../../ui/StatStrip'
import { ListTable } from '../../kit/table/ListTable'
import { ownerText } from '../../ledger-tables/attribution'
import type { performancePeriods } from './portfolio-history'
import type { periodAttribution, readAttribution } from './portfolio-performance'
import { rollingStatements, statementDays, statementSources, statementTrades } from './portfolio-statement'

const cash = (v: Dec | null) => v?.toFormat(2) ?? '—'
const pct = (v: Dec | null) => (v ? v.times(100).toFixed(2) + '%' : '—')
export type StatementRange = { from: number; to: number; source?: string; unit?: string }
type Input = ReturnType<typeof readAttribution>

export function PortfolioRolling({
  current,
  account,
  periods,
  since,
  now,
  onRange,
}: {
  current: Input
  account: Account
  periods: ReturnType<typeof performancePeriods>
  since: number
  now: number
  onRange: (range: StatementRange | null) => void
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const [wanted, setWanted] = useState(account.currency)
  const [owner, setOwner] = useState('')
  const [size, setSize] = useState(1)
  const days = statementDays(periods, current, account.id, since, now, (time) => formatDate(time, zone))
  const units = [
    ...new Set(days.flatMap((day) => [...(day.currency ? [day.currency] : []), ...day.entries.map((e) => e.currency)])),
  ]
  const unit = units.includes(wanted) ? wanted : units[0]
  if (!unit) return <div className="kc-cost-note">{t`没有可核对的收支和权益快照`}</div>
  const sources = statementSources(days, unit)
  const source = sources.some(([key]) => key === owner) ? owner : ''
  const rows = rollingStatements(days, unit, source, size)
  return (
    <>
      <div className="kc-cost-chips">
        {t`原币`}
        <Select
          width={90}
          label={t`核对原币`}
          value={unit}
          options={units.map((code) => [code, code] as const)}
          onValue={(v) => {
            setWanted(v)
            setOwner('')
            onRange(null)
          }}
        />
        {t`来源`}
        <Select
          width={170}
          label={t`滚动贡献来源`}
          value={source || 'all'}
          options={[
            ['all', t`全账户`],
            ...sources.map(([key, o]) => [key, o.kind === 'unknown' ? t`未归属` : ownerText(o)] as const),
          ]}
          onValue={(v) => {
            setOwner(v === 'all' ? '' : v)
            onRange(null)
          }}
        />
        {t`滚动期数`}
        <NumberInput
          label={t`滚动期数`}
          width={88}
          size="sm"
          value={size}
          min={1}
          step={1}
          onValue={(v) => {
            setSize(Math.max(1, Math.trunc(v)))
            onRange(null)
          }}
        />
        {periods.length
          ? t`按有权益快照的日期滚动，贡献占比以账户期初权益为分母`
          : t`仅按实际入账日期滚动，缺少权益时不计算收益率`}
      </div>
      {!rows.length ? (
        <div className="kc-cost-note">
          {t`观测期不足`} · {days.length} / {size}
        </div>
      ) : (
        <ListTable
          label={t`原币滚动收益`}
          rows={rows}
          maxHeight={230}
          rowId={(r) => String(r.to)}
          columns={[
            {
              id: 'end',
              label: t`截至`,
              width: 119,
              cell: (r) => (
                <Button
                  size="sm"
                  title={formatDateTime(r.from, zone) + ' – ' + formatDateTime(r.to, zone)}
                  onClick={() => onRange({ from: r.from, to: r.to, source, unit })}
                >
                  {r.name}
                </Button>
              ),
            },
            { id: 'start', label: t`起点`, width: 112, cell: (r) => formatDate(r.from, zone) },
            { id: 'currency', label: t`原币`, width: 66, cell: () => unit },
            { id: 'entries', label: t`收支笔数`, width: 80, cell: (r) => r.entries },
            { id: 'recorded', label: t`已记账贡献`, width: 106, cell: (r) => cash(r.recorded) },
            { id: 'fees', label: t`其中费用`, width: 93, cell: (r) => cash(r.fees) },
            { id: 'share', label: t`贡献占期初`, width: 96, cell: (r) => pct(r.contribution) },
            { id: 'open', label: t`账户期初`, width: 112, cell: (r) => cash(r.opening) },
            { id: 'close', label: t`账户期末`, width: 112, cell: (r) => cash(r.closing) },
            { id: 'cash', label: t`净出入金`, width: 106, cell: (r) => cash(r.external) },
            { id: 'pnl', label: t`账户净损益`, width: 103, cell: (r) => cash(r.amount) },
            { id: 'return', label: t`账户时间加权收益`, width: 142, cell: (r) => pct(r.twr) },
          ]}
        />
      )}
    </>
  )
}

export function PortfolioStatement({
  current,
  result,
  account,
  range,
}: {
  current: Input
  result: ReturnType<typeof periodAttribution>
  account: string
  range: StatementRange
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const { opening, closing, currency } = result
  const trades = statementTrades(current, account, result, range)
  const section = result.sections.find((s) => s.unit === currency)
  const checkpoints =
    opening && closing
      ? [opening, closing].map((s, i) => {
          const wallet = parseDec(s.wallet),
            floating = parseDec(s.unrealized),
            equity = parseDec(s.equity)
          return {
            id: s.id,
            title: i ? t`期末` : t`期初`,
            time: s.time,
            unit: s.currency,
            source: s.source,
            wallet,
            floating,
            equity,
            gap: wallet && floating && equity ? equity.minus(wallet).minus(floating) : null,
          }
        })
      : []
  return (
    <>
      {checkpoints.length > 0 && (
        <>
          <ListTable
            label={t`首末快照核对`}
            rows={checkpoints}
            rowId={(r) => r.id}
            columns={[
              { id: 'side', label: t`端点`, width: 66, cell: (r) => r.title },
              { id: 'time', label: t`快照时间`, width: 178, cell: (r) => formatDateTime(r.time, zone) },
              { id: 'source', label: t`快照来源`, width: 112, cell: (r) => r.source },
              { id: 'currency', label: t`原币`, width: 77, cell: (r) => r.unit },
              { id: 'balance', label: t`钱包余额`, width: 109, cell: (r) => cash(r.wallet) },
              { id: 'floating', label: t`浮动盈亏`, width: 98, cell: (r) => cash(r.floating) },
              { id: 'equity', label: t`账户权益`, width: 113, cell: (r) => cash(r.equity) },
              { id: 'gap', label: t`权益减余额与浮盈`, width: 143, cell: (r) => cash(r.gap) },
            ]}
          />
          <StatStrip
            label={t`差额归因`}
            items={[
              { id: 'wallet-change', label: t`余额变动`, value: cash(result.walletChange) },
              { id: 'flows', label: t`净出入金`, value: cash(parseDec(section?.external)) },
              { id: 'trading', label: t`交易净额`, value: cash(parseDec(section?.trading)) },
              { id: 'other', label: t`其余收支`, value: cash(parseDec(section?.other)) },
              {
                id: 'cash-gap',
                label: t`余额未解释差额`,
                value: cash(result.walletGap),
                hint: t`余额变动减去净出入金、交易净额与其余收支`,
              },
              {
                id: 'mark-gap',
                label: t`估值未解释差额`,
                value: cash(result.markGap),
                hint: t`权益变动减去余额变动和浮盈变动`,
              },
            ]}
          />
          {result.walletChange === null && (
            <div className="kc-cost-note">{t`首末快照未完整上报钱包余额，无法拆分余额与估值差额`}</div>
          )}
        </>
      )}
      {trades.length > 0 && (
        <ListTable
          label={t`区间成交与开仓依据`}
          rows={trades}
          rowId={(r) => r.trade.id}
          maxHeight={190}
          columns={[
            { id: 'range', label: t`归属期间`, width: 107, cell: (r) => (r.inside ? t`本期` : t`前期开仓`) },
            { id: 'time', label: t`成交时间`, width: 177, cell: (r) => formatDateTime(r.trade.time, zone) },
            {
              id: 'owner',
              label: t`来源`,
              width: 122,
              cell: (r) => (r.owner.kind === 'unknown' ? t`未归属` : ownerText(r.owner)),
            },
            { id: 'instrument', label: t`品种`, width: 144, cell: (r) => r.trade.instrument },
            { id: 'side', label: t`方向`, width: 66, cell: (r) => (r.trade.side === 'buy' ? t`买入` : t`卖出`) },
            { id: 'qty', label: t`数量`, width: 86, cell: (r) => r.trade.qty },
            { id: 'price', label: t`价格`, width: 102, cell: (r) => r.trade.price },
            { id: 'order', label: t`委托编号`, width: 170, cell: (r) => r.trade.orderId ?? '—' },
            { id: 'fill', label: t`成交编号`, width: 166, cell: (r) => r.trade.id },
          ]}
        />
      )}
    </>
  )
}
