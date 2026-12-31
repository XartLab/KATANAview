// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import type { Account } from '@katanaview/ledger'
import { type AccountRiskView, limitName, LIMIT_KINDS } from '../../../execution/risk'
import { ACTION_NAMES } from '../../ledger-tables/loss-limits-model'
import { ListTable } from '../../kit/table/ListTable'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'

type Observation = { at: number; signature: string; limits: AccountRiskView['limits'] }
const prefix = 'katana.risk.observed.v1.'
function load(id: string): Observation[] {
  const values = JSON.parse(localStorage.getItem(prefix + id) ?? '[]')
  if (!Array.isArray(values)) throw Error()
  return values.filter(
    (v) =>
      Number.isSafeInteger(v?.at) &&
      Array.isArray(v.limits) &&
      v.limits.every(
        (l: AccountRiskView['limits'][number]) =>
          l?.accountId === id &&
          LIMIT_KINDS.includes(l.kind) &&
          Object.hasOwn(ACTION_NAMES, l.action) &&
          typeof l.value === 'string',
      ),
  )
}

export function LimitObservations({
  accounts,
  views,
  from,
  to,
}: {
  accounts: Account[]
  views: ReadonlyMap<string, AccountRiskView>
  from: number
  to: number
}) {
  const { t, i18n } = useLingui()
  const zone = useDisplayZone()
  const [failed, setFailed] = useState(false)
  const [saved, setSaved] = useState<Map<string, Observation[]>>(new Map())
  const signature = JSON.stringify(
    accounts.map((a) => {
      const view = views.get(a.id)
      return [a.id, view?.status === 'ok' ? view.limits.slice().sort((a, b) => a.kind.localeCompare(b.kind)) : null]
    }),
  )
  useEffect(() => {
    try {
      const result = new Map<string, Observation[]>()
      for (const [id, limits] of JSON.parse(signature) as [string, AccountRiskView['limits'] | null][]) {
        const history = load(id)
        const value = JSON.stringify(limits)
        if (limits && history.at(-1)?.signature !== value) {
          history.push({ at: Date.now(), signature: value, limits })
          if (history.length > 500) history.splice(0, history.length - 500)
          localStorage.setItem(prefix + id, JSON.stringify(history))
        }
        result.set(id, history)
      }
      setSaved(result)
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [signature])
  const rows = accounts
    .flatMap((account) => {
      const history = (saved.get(account.id) ?? []).filter((s) => s.at <= to)
      const base = history.filter((s) => s.at < from).at(-1)
      return history
        .filter((s) => s === base || s.at >= from)
        .flatMap((s) => {
          const limits: (AccountRiskView['limits'][number] | null)[] = s.limits.length ? s.limits : [null]
          return limits.map((limit) => ({ account, at: s.at, limit }))
        })
    })
    .sort((a, b) => b.at - a.at)
  return (
    <>
      {failed && <div role="alert">{t`本机限额快照读写失败`}</div>}
      <div className="kc-cost-note">{t`按本机观察时间记录配置变更，含选区前最后一版，每户保留最近 500 版。`}</div>
      <ListTable
        label={t`历史限额快照`}
        rows={rows}
        rowId={(r) => JSON.stringify([r.account.id, r.at, r.limit?.kind])}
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
