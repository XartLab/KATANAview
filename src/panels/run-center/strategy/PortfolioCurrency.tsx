import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { type AccountSummary, type Ledger, type BookLeaf, type Cashflow, type Dec } from '@katanaview/ledger'
import type { AccountEquity, UsdRates } from '../../ledger-tables/book-overview'
import { useLedgerRead } from '../../ledger-tables/use-ledger'
import { ListTable } from '../../kit/table/ListTable'
import { Select } from '../../../ui/Select'
import { consolidatedPnl } from './portfolio-currency'

const readFlows = (ledger: Ledger) => ledger.queryAll({ kind: 'cashflows' }) as Cashflow[]

export function PortfolioCurrency({
  accounts,
  summaries,
  leaves,
  ratesOf,
  amount,
}: {
  accounts: readonly AccountEquity[]
  summaries: ReadonlyMap<string, AccountSummary>
  leaves: readonly BookLeaf[]
  ratesOf: (currencies: readonly string[]) => UsdRates
  amount: (value: Dec | null, unit: string) => string
}) {
  const { t } = useLingui()
  const [unit, setUnit] = useState('USD')
  const names = new Map(accounts.map((account) => [account.id, account.name]))
  const flows = useLedgerRead(readFlows)
  const { rows, total, unknown, units, rates } = consolidatedPnl(
    [...names.keys()],
    summaries,
    leaves,
    flows,
    unit,
    ratesOf,
  )
  return (
    <>
      <div className="kc-cost-chips">
        <Select
          label={t`损益展示币`}
          width={105}
          value={unit}
          options={units.map((k) => [k, k] as const)}
          onValue={setUnit}
        />
        <strong>
          {t`台账累计净损益`} {amount(total, unit)} {unit}
        </strong>
        {unknown > 0 && (
          <span>
            {t`缺估值、汇率或账户汇总，暂停合计`} · {unknown}
          </span>
        )}
      </div>
      <ListTable
        label={t`跨币种损益明细`}
        rows={rows}
        rowId={(r) => JSON.stringify([r.id, r.currency])}
        columns={[
          { id: 'account', label: t`账户`, width: 146, cell: (r) => names.get(r.id) },
          { id: 'ccy', label: t`原币`, width: 75, cell: (r) => r.currency || '—' },
          { id: 'closed', label: t`已平盈亏`, width: 105, cell: (r) => amount(r.closed, r.currency) },
          { id: 'open', label: t`持仓浮盈`, width: 105, cell: (r) => amount(r.open, r.currency) },
          { id: 'fees', label: t`手续费`, width: 95, cell: (r) => amount(r.fees, r.currency) },
          { id: 'income', label: t`其他收支`, width: 100, cell: (r) => amount(r.income, r.currency) },
          { id: 'net', label: t`原币净损益`, width: 110, cell: (r) => amount(r.net, r.currency) },
          { id: 'route', label: t`折算路径`, width: 150, cell: (r) => r.path.join(' → ') },
          {
            id: 'fx',
            label: t`折算汇率`,
            width: 104,
            cell: (r) => <span title={r.fx?.toFixed()}>{r.fx?.precision(8).toFixed() ?? '—'}</span>,
          },
          {
            id: 'converted-closed',
            label: t`已平盈亏` + ' · ' + unit,
            width: 136,
            cell: (r) => amount(r.converted.closed, unit),
          },
          {
            id: 'converted-open',
            label: t`持仓浮盈` + ' · ' + unit,
            width: 136,
            cell: (r) => amount(r.converted.open, unit),
          },
          {
            id: 'converted-fees',
            label: t`手续费` + ' · ' + unit,
            width: 121,
            cell: (r) => amount(r.converted.fees, unit),
          },
          {
            id: 'converted-income',
            label: t`其他收支` + ' · ' + unit,
            width: 136,
            cell: (r) => amount(r.converted.income, unit),
          },
          { id: 'converted', label: unit, width: 112, cell: (r) => amount(r.value, unit) },
        ]}
      />
      <div className="kc-cost-note">{t`按当前汇率折算台账累计值，不含入出金。其他收支包含资金费、利息、分红与调整。`}</div>
      {[...rates].map(([ccy, rate]) => (
        <div className="kc-cost-note" key={ccy}>
          {ccy} / USD · {rate.usd.precision(8).toFixed()} ·{' '}
          {rate.ref ?? (rate.from === 'ecb' ? t`欧洲央行` : rate.from === 'venue' ? t`账户回报` : t`现货`)} {rate.date}
        </div>
      ))}
    </>
  )
}
