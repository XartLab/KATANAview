// SPDX-License-Identifier: AGPL-3.0-only
import type { PortfolioAudit } from './use-portfolio-history'
import { useLingui } from '@lingui/react/macro'
import type { Account } from '@katanaview/ledger'
import { type AccountRiskView, limitName } from '../../../execution/risk'
import { ACTION_NAMES } from '../../ledger-tables/loss-limits-model'
import { ListTable } from '../../kit/table/ListTable'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'

export function LimitAt({
  audit,
  account,
  time,
  version,
}: {
  audit: PortfolioAudit
  account: string
  time: number
  version?: number
}) {
  const { t, i18n } = useLingui()
  const current = audit.limits
    ?.get(account)
    ?.findLast((r) => r.at <= time && (version === undefined || r.version === version))
  if (!current) return <>{t`无当时版本`}</>
  return (
    <>
      v{current.version} ·{' '}
      {current.limits
        .map((l) => limitName(l.kind) + ' ' + l.value + ' ' + i18n._(ACTION_NAMES[l.action]))
        .join(' / ') || t`未设置账户限额`}
    </>
  )
}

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
        label={t`选区结束时的生效限额`}
        rows={accounts}
        rowId={(a) => a.id}
        columns={[
          { id: 'account', label: t`账户`, width: 148, cell: (a) => a.name },
          { id: 'asof', label: t`回放时刻`, width: 175, cell: () => formatDateTime(to, zone) },
          {
            id: 'active',
            label: t`生效版本与限额`,
            width: 350,
            cell: (a) => <LimitAt audit={audit} account={a.id} time={to} />,
          },
        ]}
      />
      <ListTable
        label={t`历史限额快照`}
        rows={rows}
        rowId={(r) => JSON.stringify([r.account.id, r.version, r.limit?.kind])}
        columns={[
          { id: 'account', label: t`账户`, width: 148, cell: (r) => r.account.name },
          { id: 'version', label: t`版本`, width: 65, cell: (r) => 'v' + r.version },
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
