// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import type { PortfolioAudit } from './use-portfolio-history'
import { useLingui } from '@lingui/react/macro'
import { type Account, parseDec } from '@katanaview/ledger'
import { Select } from '../../../ui/Select'
import { TextInput } from '../../../ui/TextInput'
import { ListTable } from '../../kit/table/ListTable'
import { ACTION_NAMES } from '../../ledger-tables/loss-limits-model'
import { limitName, type AccountRiskView } from '../../../execution/risk'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { LimitAt, LimitObservations } from './LimitObservations'
import { PaperTransferLedger } from './PaperTransferLedger'
import type { AccountHistory } from './portfolio-performance'

export function PortfolioSettlement({
  audit,
  accounts,
  histories,
  views,
  from,
  to,
}: {
  accounts: Account[]
  histories: readonly (readonly [string, AccountHistory])[]
  views: ReadonlyMap<string, AccountRiskView>
  audit: PortfolioAudit
  from: number
  to: number
}) {
  const { t, i18n } = useLingui()
  const zone = useDisplayZone()
  const [sender, setSender] = useState('')
  const [receiver, setReceiver] = useState('')
  const [amount, setAmount] = useState('')
  const paper = accounts.filter((a) => a.source === 'paper' && a.paper && a.archivedAt === null)
  const senders = paper.filter((a) => paper.some((b) => b.id !== a.id && b.currency === a.currency))
  const source = senders.find((a) => a.id === sender) ?? senders[0]
  const destinations = paper.filter((a) => a.id !== source?.id && a.currency === source?.currency)
  const target = destinations.find((a) => a.id === receiver) ?? destinations[0]
  const history = accounts
    .flatMap((account) =>
      (views.get(account.id)?.history ?? [])
        .filter(
          (h) =>
            h.accountId === account.id &&
            h.time <= to &&
            (h.time >= from || (h.releasedAt !== null && h.releasedAt >= from)),
        )
        .map((h) => ({ account, h })),
    )
    .sort((a, b) => b.h.time - a.h.time)
  const entries = histories
    .flatMap(([id, h]) =>
      h.cashflows.filter((f) => f.accountId === id && f.deletedAt === null && f.time >= from && f.time <= to),
    )
    .sort((a, b) => b.time - a.time)
  const options = (items: Account[]) => items.map((a) => [a.id, a.name + ' · ' + a.currency] as const)
  return (
    <>
      <details>
        <summary>
          {t`历史风险限额`} · {history.length}
        </summary>
        <LimitObservations accounts={accounts} audit={audit} from={from} to={to} />
        <ListTable
          label={t`限额触发与解除`}
          rows={history}
          rowId={(r) => JSON.stringify([r.account.id, r.h.id])}
          columns={[
            { id: 'account', label: t`账户`, width: 140, cell: (r) => r.account.name },
            { id: 'time', label: t`触发时间`, width: 165, cell: (r) => formatDateTime(r.h.time, zone) },
            {
              id: 'asof',
              label: t`当时生效限额`,
              width: 235,
              cell: (r) => <LimitAt audit={audit} account={r.account.id} time={r.h.time} />,
            },
            { id: 'limit', label: t`限额`, width: 130, cell: (r) => limitName(r.h.kind) },
            { id: 'value', label: t`当时阈值`, width: 95, cell: (r) => r.h.limit },
            { id: 'current', label: t`触发读数`, width: 104, cell: (r) => r.h.current },
            { id: 'action', label: t`动作`, width: 98, cell: (r) => i18n._(ACTION_NAMES[r.h.action]) },
            {
              id: 'release',
              label: t`解除时间`,
              width: 165,
              cell: (r) =>
                r.h.releasedAt !== null && r.h.releasedAt <= to ? formatDateTime(r.h.releasedAt, zone) : '—',
            },
          ]}
        />
      </details>
      <details>
        <summary>
          {t`资金结算`} · {entries.length}
        </summary>
        {source && target && (
          <>
            <div className="kc-cost-chips">
              <Select
                label={t`结算转出户`}
                value={source.id}
                options={options(senders)}
                onValue={(id) => {
                  setSender(id)
                  setReceiver('')
                  setAmount('')
                }}
              />
              <Select
                label={t`结算转入户`}
                value={target.id}
                options={options(destinations)}
                onValue={(id) => {
                  setReceiver(id)
                  setAmount('')
                }}
              />
              <TextInput
                size="sm"
                aria-label={t`结算金额`}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
              {source.currency}
            </div>
            <PaperTransferLedger
              audit={audit}
              entries={histories.flatMap(([, h]) => h.cashflows)}
              key={JSON.stringify([source.id, target.id, source.paper?.resets, target.paper?.resets])}
              from={source.id}
              to={target.id}
              currency={source.currency}
              amount={amount}
            />
          </>
        )}
        {!source && <div className="kc-cost-note">{t`调拨需要两个同币种本机模拟账户`}</div>}
        <ListTable
          label={t`选区资金流水`}
          rows={entries}
          rowId={(r) => JSON.stringify([r.accountId, r.id])}
          columns={[
            { id: 'time', label: t`时间`, width: 160, cell: (r) => formatDateTime(r.time, zone) },
            {
              id: 'account',
              label: t`账户`,
              width: 140,
              cell: (r) => accounts.find((a) => a.id === r.accountId)?.name ?? r.accountId,
            },
            {
              id: 'asof',
              label: t`当时生效限额`,
              width: 235,
              cell: (r) => <LimitAt audit={audit} account={r.accountId} time={r.time} />,
            },
            { id: 'kind', label: t`类别`, width: 100, cell: (r) => r.kind },
            { id: 'value', label: t`结算金额`, width: 120, cell: (r) => parseDec(r.amount)?.toFixed() ?? '—' },
            { id: 'currency', label: t`币种`, width: 75, cell: (r) => r.currency },
            { id: 'note', label: t`流水号`, width: 280, cell: (r) => r.note || r.id },
          ]}
        />
      </details>
    </>
  )
}
