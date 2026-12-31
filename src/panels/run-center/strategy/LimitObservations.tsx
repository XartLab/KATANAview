// SPDX-License-Identifier: AGPL-3.0-only
import type { PortfolioAudit } from './use-portfolio-history'
import { useLingui } from '@lingui/react/macro'
import type { Account } from '@katanaview/ledger'
import { type AccountRiskView, limitName } from '../../../execution/risk'
import { ACTION_NAMES } from '../../ledger-tables/loss-limits-model'
import { ListTable } from '../../kit/table/ListTable'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'

export function LimitObservations({
  audit,
  accounts,

  from,
  to,
}: {
  accounts: Account[]

  audit: PortfolioAudit
  from: number
  to: number
}) {
  const { t, i18n } = useLingui()
  const zone = useDisplayZone()
  const rows = accounts
    .flatMap((account) => {
      const history = (audit.limits?.get(account.id) ?? []).filter((s) => s.at <= to)
      const base = history.filter((s) => s.at < from).at(-1)
      return history
        .filter((s) => s === base || s.at >= from)
        .flatMap((s) => {
          const limits: (AccountRiskView['limits'][number] | null)[] = s.limits.length ? s.limits : [null]
          return limits.map((limit) => ({ account, at: s.at, version: s.version, limit }))
        })
    })
    .sort((a, b) => b.at - a.at)
  return (
    <>
      {audit.failed && <div role="alert">{t`服务端限额历史读取失败`}</div>}
      <div className="kc-cost-note">{t`服务端记录限额变更，含选区前最后一版。`}</div>
      <ListTable
        label={t`历史限额快照`}
        rows={rows}
        rowId={(r) => JSON.stringify([r.account.id, r.version, r.limit?.kind])}
        columns={[
          { id: 'account', label: t`账户`, width: 148, cell: (r) => r.account.name },
          { id: 'at', label: t`观察时间`, width: 175, cell: (r) => formatDateTime(r.at, zone) },
          {
            id: 'kind',
            label: t`限额`,
            width: 135,
            cell: (r) => (r.limit ? limitName(r.limit.kind) : t`未设置账户限额`),
          },
          { id: 'value', label: t`当时阈值`, width: 108, cell: (r) => r.limit?.value ?? '—' },
          {
            id: 'action',
            label: t`动作`,
            width: 112,
            cell: (r) => (r.limit ? i18n._(ACTION_NAMES[r.limit.action]) : '—'),
          },
        ]}
      />
    </>
  )
}
