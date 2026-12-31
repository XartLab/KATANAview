// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { type Account, type Ledger } from '@katanaview/ledger'
import { Button } from '../../../ui/Button'
import { Select } from '../../../ui/Select'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { usePanelHost } from '../../kit/host'
import { ListTable } from '../../kit/table/ListTable'
import { scopeOf } from '../../ledger-tables/book-overview'
import { useLedgerRead } from '../../ledger-tables/use-ledger'
import { useRiskViews } from '../../ledger-tables/use-risk-views'
import type { AccountRiskView } from '../../../execution/risk'
import { limitRows, type LimitRow } from '../../ledger-tables/loss-limits-model'
import { periodAttribution, readAttribution } from './portfolio-performance'
import { CostPane } from './CostPane'
import { ExecutionFillTable } from './ExecutionFills'
import { costReport } from './execution-cost'
import type { StrategyView } from './types'

type Scope = { from: number; to: number; symbol?: string; strategy?: string; currency?: string }

export function PortfolioControls({
  account,
  accounts,
  from,
  to,
  inspect,
}: Scope & {
  account: Account
  accounts: Account[]
  inspect: (id: string) => void
}) {
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  const host = usePanelHost()
  const zone = useDisplayZone()
  const ids = JSON.stringify(accounts.filter((a) => scopeOf(a) === scopeOf(account)).map((a) => a.id))
  const histories = useLedgerRead(
    useCallback(
      (ledger: Ledger) =>
        open ? (JSON.parse(ids) as string[]).map((id) => [id, readAttribution(ledger, id)] as const) : [],
      [ids, open],
    ),
  )
  const { views } = useRiskViews()
  const rows = histories.flatMap(([id, history]) => {
    const candidate = accounts.find((a) => a.id === id)
    return candidate ? [{ account: candidate, result: periodAttribution(history, id, from, to) }] : []
  })
  const limits = rows.flatMap<{ a: Account; row: LimitRow | null; view: AccountRiskView | undefined }>(
    ({ account: a }) => {
      const view = views.get(a.id)
      const values = view ? limitRows(view, a) : []
      return values.length ? values.map((row) => ({ a, row, view })) : [{ a, row: null, view }]
    },
  )
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{t`跨账户对账与限额`}</summary>
      {open && (
        <>
          <ListTable
            label={t`跨账户台账对账`}
            rows={rows}
            rowId={(r) => r.account.id}
            columns={[
              {
                id: 'account',
                label: t`账户`,
                width: 150,
                cell: (r) => (
                  <Button size="sm" onClick={() => inspect(r.account.id)}>
                    {r.account.name}
                  </Button>
                ),
              },
              { id: 'unit', label: t`币种`, width: 75, cell: (r) => r.result.currency ?? '—' },
              {
                id: 'start',
                label: t`期初快照`,
                width: 169,
                cell: (r) => (r.result.opening ? formatDateTime(r.result.from, zone) : '—'),
              },
              {
                id: 'end',
                label: t`期末快照`,
                width: 169,
                cell: (r) => (r.result.closing ? formatDateTime(r.result.to, zone) : '—'),
              },
              { id: 'wallet', label: t`钱包差额`, width: 113, cell: (r) => r.result.walletGap?.toFixed() ?? '—' },
              { id: 'mark', label: t`估值差额`, width: 113, cell: (r) => r.result.markGap?.toFixed() ?? '—' },
              { id: 'equity', label: t`权益差额`, width: 114, cell: (r) => r.result.residual?.toFixed() ?? '—' },
              {
                id: 'status',
                label: t`状态`,
                width: 135,
                cell: ({ result: r }) =>
                  r.walletGap === null || r.markGap === null || r.residual === null
                    ? t`资料不足`
                    : [r.walletGap, r.markGap, r.residual].every((v) => v.isZero())
                      ? t`已核平`
                      : t`有差额`,
              },
            ]}
          />
          <ListTable
            label={t`跨账户风险限额`}
            rows={limits}
            rowId={(r) => JSON.stringify([r.a.id, r.row?.key])}
            columns={[
              {
                id: 'account',
                label: t`账户`,
                width: 150,
                cell: (r) => (
                  <Button size="sm" onClick={() => inspect(r.a.id)}>
                    {r.a.name}
                  </Button>
                ),
              },
              { id: 'name', label: t`限额`, width: 150, cell: (r) => r.row?.name ?? '—' },
              { id: 'current', label: t`当前值`, width: 110, cell: (r) => r.row?.current ?? '—' },
              { id: 'limit', label: t`阈值`, width: 105, cell: (r) => r.row?.limitText ?? '—' },
              {
                id: 'status',
                label: t`当前风控状态`,
                width: 180,
                cell: (r) =>
                  !r.row
                    ? r.view
                      ? t`未设置账户限额`
                      : t`未收到此账户限额`
                    : r.row.current === null
                      ? t`缺读数`
                      : r.row.stateText,
              },
              {
                id: 'enforced',
                label: t`执行方式`,
                width: 124,
                cell: (r) => (r.view ? (r.view.enforced ? t`网关执行限额` : t`限额仅监测`) : '—'),
              },
            ]}
          />
          <Button size="sm" onClick={() => host.showPanel('riskManager')}>{t`风险管理`}</Button>
        </>
      )}
    </details>
  )
}

export function PortfolioCostLink({
  view,
  account,
  from,
  to,
  symbol,
  strategy,
  currency,
}: Scope & { view: StrategyView; account: string }) {
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  const [picked, setPicked] = useState('')
  const instances = (view.instances ?? (view.selected ? [view.selected] : [])).filter(
    (i) => i.ledgerAccountId === account,
  )
  const selected =
    instances.find((i) => i.id === picked) ??
    instances.find((i) => strategy && (i.id === strategy || i.name === strategy)) ??
    instances[0] ??
    null
  const raw =
    selected && (view.instanceCosts?.get(selected) ?? (selected === view.selected ? view.costFills : undefined))
  const costFills =
    open && raw
      ? raw.filter(
          (f) =>
            f.time !== null &&
            f.time > from &&
            f.time <= to &&
            (!symbol || f.instrument === symbol) &&
            (!currency || !f.spec || f.spec.quote === currency),
        )
      : []
  const scoped = {
    ...view,
    selected,
    costFills,
    pickOrder: (order: Parameters<StrategyView['pickOrder']>[0]) => {
      if (selected && order && view.focusIssue) view.focusIssue(selected, order)
      else if (selected === view.selected) view.pickOrder(order)
    },
  }
  const report = open ? costReport(costFills) : null
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{t`选区执行成本下钻`}</summary>
      {open && (
        <>
          {strategy && (
            <div className="kc-cost-note">
              {t`请选择对应执行实例`} · {strategy}
            </div>
          )}
          {instances.length > 1 && (
            <Select
              label={t`执行实例`}
              value={selected?.id ?? null}
              options={instances.map((i) => [i.id, i.name + ' · ' + i.id] as const)}
              onValue={setPicked}
            />
          )}
          {!selected || !raw || !costFills.length ? (
            <div role="status">{t`该选区无可用执行成本记录`}</div>
          ) : (
            <CostPane
              key={JSON.stringify([selected.id, from, to, symbol, currency])}
              view={scoped}
              gross={new Map()}
              fills={
                <ExecutionFillTable
                  view={scoped}
                  rows={[...(report?.sections ?? []), ...(report?.feeSections ?? [])].flatMap((s) => s.rows)}
                  onPick={(fill) => {
                    if (selected === view.selected) view.pickFill(fill)
                  }}
                />
              }
            />
          )}
        </>
      )}
    </details>
  )
}
