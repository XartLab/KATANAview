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
import type { MarginViews } from '../../ledger-tables/use-margin-account'
import { usePortfolioHistory } from './use-portfolio-history'
import { PortfolioSettlement } from './PortfolioSettlement'
import { VenueChecks } from './VenueChecks'
import { CustodyStatement } from './CustodyStatement'
import { instanceKey } from './selection'
import { useCostBasisLabels } from './use-cost-exclusions'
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
  margins,
  instances,
  frame,
  now,
}: Scope & {
  instances?: StrategyView['instances']
  margins: MarginViews
  frame: StrategyView['positionAccount']
  now: number
  account: Account
  accounts: Account[]
  inspect: (id: string) => void
}) {
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  const host = usePanelHost()
  const zone = useDisplayZone()
  const scoped = accounts.filter((a) => scopeOf(a) === scopeOf(account))
  const ids = JSON.stringify(scoped.map((a) => a.id))
  const audit = usePortfolioHistory(ids, open)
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
      <CustodyStatement
        audit={audit}
        instances={instances}
        accounts={scoped}
        margins={margins}
        frame={frame}
        now={now}
        histories={histories}
        from={from}
        to={to}
      />
      {open && (
        <>
          <PortfolioSettlement
            audit={audit}
            accounts={scoped}
            histories={histories}
            views={views}
            from={from}
            to={to}
          />
          <VenueChecks ids={ids} from={from} to={to} />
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
  const labels = useCostBasisLabels()
  const byInstance = new Map(
    [...(view.instanceCosts ?? [])].map(([instance, fills]) => [instanceKey(instance), fills] as const),
  )
  const activeKey = view.selected && instanceKey(view.selected)
  const groups = instances.map((instance) => {
    const key = instanceKey(instance)
    const raw = byInstance.get(key) ?? (key === activeKey ? view.costFills : [])
    const fills = open
      ? raw.filter(
          (f) =>
            f.time !== null &&
            f.time > from &&
            f.time <= to &&
            (!symbol || f.instrument === symbol) &&
            (!currency || f.spec?.quote === currency),
        )
      : []
    const report = costReport(fills, { truncated: !!instance.fillsTruncated })
    return { instance, key, fills, sections: [...report.sections, ...report.feeSections] }
  })
  const matches = groups.filter(
    ({ instance: i }) => strategy && (i.id === strategy || i.name === strategy || 'strategy:' + i.id === strategy),
  )
  const pool = strategy ? matches : groups
  const current =
    groups.find((g) => g.key === picked) ??
    pool.find((g) => g.sections.length) ??
    pool.find((g) => g.fills.length) ??
    pool[0]
  const selected = current?.instance ?? null
  const costFills = current?.fills ?? []
  const comparisons = groups.flatMap((group) => group.sections.map((section) => ({ group, section })))
  const pickFill: StrategyView['pickFill'] = (fill) => {
    if (current?.key === activeKey) view.pickFill(fill)
    else if (selected) view.focusIssue?.(selected, fill)
  }
  const scoped = {
    ...view,
    selected,
    costFills,
    pickFill,
    fill: current?.key === activeKey ? view.fill : undefined,
    pickOrder: (order: Parameters<StrategyView['pickOrder']>[0]) => {
      if (selected && order && view.focusIssue) view.focusIssue(selected, order)
      else if (current?.key === activeKey) view.pickOrder(order)
    },
  }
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
          {instances.length > 0 && (
            <Select
              label={t`执行实例`}
              value={current?.key ?? null}
              options={groups.map(
                (g) => [g.key, g.instance.name + ' · ' + g.instance.id + ' · ' + g.fills.length] as const,
              )}
              onValue={setPicked}
            />
          )}
          {comparisons.length > 0 && (
            <ListTable
              label={t`跨实例执行成本`}
              rows={comparisons}
              rowId={(r) => JSON.stringify([r.group.key, r.section.basis, r.section.currency])}
              columns={[
                {
                  id: 'instance',
                  label: t`执行实例`,
                  width: 160,
                  cell: ({ group }) => (
                    <Button size="sm" aria-pressed={current === group} onClick={() => setPicked(group.key)}>
                      {group.instance.id}
                    </Button>
                  ),
                },
                { id: 'currency', label: t`币种`, width: 73, cell: (r) => r.section.currency },
                { id: 'basis', label: t`基准`, width: 140, cell: (r) => labels[r.section.basis] },
                { id: 'fills', label: t`成交笔数`, width: 82, cell: (r) => String(r.section.stats.count) },
                {
                  id: 'slippage',
                  label: t`滑点金额`,
                  width: 108,
                  cell: (r) => (r.section.basis === 'none' ? '—' : r.section.stats.slippage),
                },
                {
                  id: 'fee',
                  label: t`手续费`,
                  width: 98,
                  cell: (r) => (r.section.stats.feesComplete ? r.section.stats.fee : '—'),
                },
                {
                  id: 'total',
                  label: t`执行成本`,
                  width: 110,
                  cell: (r) =>
                    r.section.basis !== 'none' && r.section.stats.feesComplete ? r.section.stats.cost : '—',
                },
              ]}
            />
          )}
          {!selected || !costFills.length ? (
            <div role="status">{t`该选区无可用执行成本记录`}</div>
          ) : (
            <CostPane
              key={JSON.stringify([current?.key, from, to, symbol, currency])}
              view={scoped}
              gross={new Map()}
              fills={
                <ExecutionFillTable
                  view={scoped}
                  rows={current?.sections.flatMap((s) => s.rows) ?? []}
                  onPick={pickFill}
                />
              }
            />
          )}
        </>
      )}
    </details>
  )
}
