// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { type ReconcileRun, type Ledger, dec } from '@katanaview/ledger'
import { useCallback, useState } from 'react'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { Button } from '../../../ui/Button'
import { Select } from '../../../ui/Select'
import type { PanelContext } from '../../kit/types'
import { FillCheckLine } from '../../ledger-tables/FillCheckLine'
import { checkRange, checkRows, latestCheck, checkVerdict } from '../../ledger-tables/fill-check'
import { useInstrumentPlaces, useLedgerRead, useLedgerState } from '../../ledger-tables/use-ledger'
import {
  selectCheckRun,
  type CheckSelection,
  checkSummary,
  checkCoverage,
  checkTargets,
  orderCheck,
  unmatchedChecks,
} from './execution-check'
import type { ExecutionRow } from './execution-monitor'
import { instanceKey } from './selection'
import type { BoardOrder, StrategyInstance, StrategyView } from './types'
import './execution-check.css'

type Props = {
  ctx: PanelContext
  view: StrategyView
  runSelection: CheckSelection
  onRun: (selection: CheckSelection) => void
} & (
  | { current: ExecutionRow; orders: readonly ExecutionRow[] }
  | { robot?: StrategyInstance; inspect: (instance: StrategyInstance, order: BoardOrder) => void }
)

function linkedAccounts(instances: readonly StrategyInstance[]) {
  const accounts = new Map<string, string>()
  for (const item of instances) {
    if (item.ledgerAccountId) accounts.set(item.ledgerAccountId, item.account)
  }
  return accounts
}

export function ExecutionCheckStatus({
  ctx,
  instances,
}: {
  ctx: PanelContext
  instances: readonly StrategyInstance[]
}) {
  const { t } = useLingui()
  useDisplayZone()
  const state = useLedgerState()
  const read = useCallback(
    (ledger: Ledger) => {
      if (state !== 'ready' && state !== 'unsaved') return []
      return [...linkedAccounts(instances)].flatMap(([id, account]) => {
        const run = latestCheck(ledger, id)
        return run?.accountId === id ? [{ account, run }] : []
      })
    },
    [state, instances],
  )
  const checks = useLedgerRead(read)
  return (
    <>
      {checks.map(({ account, run }) => {
        const { count, fees, incomplete } = checkSummary(run)
        const fee = fees.length === 1 ? fees[0] : null
        const reason = run.diffs.length
          ? count === null
            ? t`${run.diffs.length} 处差异`
            : t`${count} 笔没对上`
          : incomplete || run.status !== 'ok'
            ? t`未核全`
            : run.counts.theirs
              ? t`✓ 已核平`
              : t`没有成交`
        return (
          <Button
            key={run.accountId}
            size="sm"
            data-disputed={!!run.diffs.length || incomplete || undefined}
            title={account + ' · ' + checkRange(run) + ' · ' + checkVerdict(run)}
            onClick={() => ctx.openPanelDialog('fillCheck', { account: run.accountId })}
          >
            {checks.length > 1 && account + ' · '}
            {t`账户上次核对`} · {reason}
            {!!run.diffs.length && incomplete && <> · {t`未核全`}</>}
            {fee && (
              <>
                {' '}
                · {dec(fee.amount).gt(0) ? t`手续费少记` : t`手续费多记`} {dec(fee.amount).abs().toFixed()}{' '}
                {fee.currency}
              </>
            )}
          </Button>
        )
      })}
    </>
  )
}

export function ExecutionCheck(props: Props) {
  const { ctx, view, runSelection, onRun } = props
  const { t } = useLingui()
  useDisplayZone()
  const [choice, setChoice] = useState<string | null>(null)
  const instances = view.instances ?? []
  const accounts = linkedAccounts(instances)
  const current = 'current' in props ? props.current : null
  const robot = 'inspect' in props ? props.robot : view.selected
  const preferred = choice && accounts.has(choice) ? choice : view.selected?.ledgerAccountId
  const account =
    robot || current
      ? robot?.ledgerAccountId
      : (preferred ?? instances.find((item) => item.ledgerAccountId)?.ledgerAccountId)
  const places = useInstrumentPlaces()
  const state = useLedgerState()
  const ready = state === 'ready' || state === 'unsaved'
  const read = useCallback(
    (ledger: Ledger) => {
      if (!ready || !account) return null
      const all = ledger.queryAll({ kind: 'reconcileRuns', account }) as ReconcileRun[]
      const { runs, run, historical } = selectCheckRun(all, account, runSelection)
      if (!run) return null
      return { run, runs, historical, rows: checkRows(run, ledger, places) }
    },
    [account, places, ready, runSelection],
  )
  const check = useLedgerRead(read)
  const targets = checkTargets(instances, account ?? '', check?.rows ?? [])
  const selected = 'current' in props && robot ? orderCheck(targets, robot, props.orders, props.current) : null
  const orderId = current?.order.ledgerId
  const trace = (id: string) => view.trace({ orderId: id })
  const options: [string, string][] = []
  if ('inspect' in props) {
    for (const [id, target] of targets) {
      if (!target?.rows.length || (robot && instanceKey(target.instance) !== instanceKey(robot))) continue
      const { instance, order } = target
      options.push([id, [instance.id, order.clientOrderId, order.instrumentId].join(' · ')])
    }
  }
  const unmatched = !current && check ? unmatchedChecks(targets, check.rows) : []
  const differences = check?.rows.filter((row) => row.orderId && selected?.linked.has(row.orderId)) ?? []
  const coverage = current && check && selected ? checkCoverage(check.run, current.order, selected.times) : null
  const coverageLabels = {
    newer: t`所选核对后有新回报，本次结果仅覆盖原时段`,
    earlier: t`订单或成交早于本次核对范围`,
    incomplete: t`本次核对未覆盖全部成交或手续费`,
    unknown: t`逐笔成交时间不完整，无法确认覆盖范围`,
    window: t`本次核对未列出这笔订单的差异`,
  }

  return (
    <section className="kc-order-check" aria-label={current ? t`当前订单核对` : t`账户成交核对`}>
      <div className="kc-cost-chips">
        <strong>{current ? current.order.clientOrderId : t`账户成交核对`}</strong>
        {!current && !robot && accounts.size > 1 ? (
          <Select
            label={t`核对账户`}
            options={[...accounts].map(([id, label]) => [id, label === id ? id : label + ' · ' + id])}
            value={account ?? null}
            onValue={setChoice}
          />
        ) : account ? (
          <span className="kc-cost-note" title={account}>
            {t`账户`} · {accounts.get(account) ?? account}
          </span>
        ) : null}
        {check && check.runs.length > 1 && (
          <Select
            label={t`成交核对批次`}
            value={check.run.id}
            options={check.runs.map(
              (run, i) =>
                [
                  run.id,
                  [i === 0 ? t`最近一次` : null, formatDateTime(run.at), checkVerdict(run)].filter(Boolean).join(' · '),
                ] as const,
            )}
            onValue={(id) => onRun(id === check.runs[0].id ? null : { account: check.run.accountId, id })}
          />
        )}
        {orderId && selected?.linked.has(orderId) && (
          <Button size="sm" onClick={() => trace(orderId)}>{t`订单追踪`}</Button>
        )}
        {'inspect' in props && options.length > 0 && (
          <Select
            label={t`定位差异订单`}
            value={null}
            placeholder={t`定位差异订单` + ' · ' + options.length}
            options={options}
            onValue={(id) => {
              const target = targets.get(id)
              if (target) props.inspect(target.instance, target.order)
            }}
          />
        )}
        {!ready ? (
          <span className="kc-cost-note">{t`台账尚未就绪`}</span>
        ) : !account ? (
          <span className="kc-cost-note">{t`未关联台账账户`}</span>
        ) : !check ? (
          <span className="kc-cost-note">{t`该账户暂无成交核对记录`}</span>
        ) : check.historical ? (
          <span className="kc-cost-note">
            {t`历史核对`} {checkRange(check.run)} · {checkVerdict(check.run)}
          </span>
        ) : check.run.diffs.length || check.run.gaps?.length ? (
          <FillCheckLine ctx={ctx} run={check.run} />
        ) : (
          <span className="kc-cost-note">
            {t`上次账户核对`} {checkRange(check.run)} · {check.run.status === 'ok' ? t`未列差异` : t`未核全`}
          </span>
        )}
      </div>
      {check?.historical && (
        <details>
          <summary>
            {t`所选批次的账户差异`} · {check.rows.length}
          </summary>
          <div>
            {t`台账`} {check.run.counts.ours} · {t`交易所`} {check.run.counts.theirs} · {t`匹配`}{' '}
            {check.run.counts.matched} · {t`核对接口`} {check.run.endpoint}
          </div>
          {check.rows.length > 0 && (
            <div className="kc-exec-scroll">
              <table aria-label={t`历史核对差异`}>
                <thead>
                  <tr>
                    <th>{t`时间`}</th>
                    <th>{t`品种`}</th>
                    <th>{t`项目`}</th>
                    <th>{t`台账`}</th>
                    <th>{t`交易所`}</th>
                    <th>{t`差额`}</th>
                    <th>{t`原委托`}</th>
                  </tr>
                </thead>
                <tbody>
                  {check.rows.map((row) => (
                    <tr key={row.id}>
                      <td>{formatDateTime(row.time)}</td>
                      <td>{row.symbol}</td>
                      <td>{row.what}</td>
                      <td>{row.ours}</td>
                      <td>{row.theirs}</td>
                      <td>{row.gap}</td>
                      <td>
                        {row.orderId ? (
                          <Button size="sm" onClick={() => trace(row.orderId!)}>
                            {row.orderId}
                          </Button>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </details>
      )}
      {unmatched.length > 0 && (
        <details>
          <summary>
            {t`账户内未关联策略的差异`} · {unmatched.length}
          </summary>
          <div className="kc-exec-scroll">
            <table aria-label={t`账户待核实差异`}>
              <thead>
                <tr>
                  <th>{t`品种`}</th>
                  <th>{t`项目`}</th>
                  <th>{t`台账`}</th>
                  <th>{t`交易所`}</th>
                  <th>{t`差额`}</th>
                  <th>{t`原因`}</th>
                  <th>{t`原委托`}</th>
                </tr>
              </thead>
              <tbody>
                {unmatched.map(({ row, issue }) => (
                  <tr key={row.id}>
                    <td>{row.symbol}</td>
                    <td>{row.what}</td>
                    <td>{row.ours}</td>
                    <td>{row.theirs}</td>
                    <td>{row.gap}</td>
                    <td>
                      {issue === 'unknown'
                        ? t`原委托无法定位`
                        : issue === 'conflict'
                          ? t`策略归属冲突`
                          : t`没有关联实例`}
                      {row.reason && <div>{row.reason}</div>}
                    </td>
                    <td>
                      {row.orderId ? (
                        <Button size="sm" onClick={() => trace(row.orderId!)}>
                          {row.orderId}
                        </Button>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
      {current &&
        check &&
        coverage &&
        (!selected?.linked.size ? (
          <span className="kc-cost-note">{t`无法唯一关联原委托，仅显示账户结果`}</span>
        ) : !differences.length || coverage !== 'window' ? (
          <span className="kc-cost-note">{coverageLabels[coverage]}</span>
        ) : null)}
      {differences.length > 0 && (
        <div className="kc-exec-scroll">
          <table aria-label={t`当前订单差异`}>
            <thead>
              <tr>
                <th>{t`原委托`}</th>
                <th>{t`项目`}</th>
                <th>{t`台账`}</th>
                <th>{t`交易所`}</th>
                <th>{t`差额`}</th>
              </tr>
            </thead>
            <tbody>
              {differences.map((row) => {
                const id = row.orderId
                const order = id && selected?.linked.get(id)?.order
                if (!id || !order) return null
                return (
                  <tr key={row.id}>
                    <td>
                      <Button size="sm" aria-label={t`追踪 ${order.clientOrderId}`} onClick={() => trace(id)}>
                        {order.clientOrderId}
                      </Button>
                    </td>
                    <td>{row.what}</td>
                    <td>{row.ours}</td>
                    <td>{row.theirs}</td>
                    <td>{row.gap}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {differences.map((row) => row.reason && <p key={row.id}>{row.reason}</p>)}
        </div>
      )}
    </section>
  )
}
