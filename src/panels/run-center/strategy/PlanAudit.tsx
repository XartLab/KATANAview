// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { dec } from '@katanaview/ledger'
import { formatDate, formatTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { Button } from '../../../ui/Button'
import { Segmented } from '../../../ui/Segmented'
import { StatStrip } from '../../../ui/StatStrip'
import { planAudit, type PlanStatus } from './plan-audit'
import { planReceipts } from './plan-receipts'
import type { ExecutionRow } from './execution-monitor'
import type { StrategyView } from './types'

type Props = { parent: ExecutionRow; rows: ExecutionRow[]; view: StrategyView }

function useLabels(): Record<PlanStatus, string> {
  const { t } = useLingui()
  return {
    pause: t`主动暂停`,
    limit: t`市场限制`,
    missing: t`缺回报`,
    deviation: t`计划偏离`,
    conflict: t`回报冲突`,
    complete: t`计划完成`,
    running: t`执行中`,
    waiting: t`等待发送`,
  }
}

export function PlanState({ parent, rows, view, fallback }: Props & { fallback: string }) {
  const { t } = useLingui()
  const labels = useLabels()
  const audit = planAudit(parent, rows, view.selected, view.now)
  if (!audit) return <>{fallback}</>
  if (audit.invalid) return <>{t`计划版本冲突`}</>
  return (
    <>
      v{audit.revision.version} · {labels[audit.status]}
      {parent.problem && parent.problem !== 'stalled' && <div>{fallback}</div>}
    </>
  )
}

export function PlanAudit({ parent, rows, view }: Props) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const labels = useLabels()
  const [version, setVersion] = useState<number>()
  const audit = planAudit(parent, rows, view.selected, view.now, version)
  if (!audit) return null
  if (audit.invalid) return <div role="status" className="kc-gate-missing">{t`计划版本冲突`}</div>
  const { revision, versions, until, plan, items, hold, raw, controls, filled, left, rate } = audit
  const stamp = (at: number | null | undefined) =>
    at == null ? '—' : formatDate(at, zone) + ' ' + formatTime(at, true, zone)
  const interval = (a: number, b: number) => stamp(a) + ' → ' + stamp(b)
  const control = { pause: labels.pause, limit: labels.limit, resume: t`恢复执行` }
  const current = versions.at(-1)!
  const { linked, gaps } = planReceipts(parent.order, audit)
  return (
    <details>
      <summary>
        {t`策略分片对账`} · v{revision.version} · {labels[audit.status]} · {filled ?? '—'} / {revision.totalQty}
      </summary>
      <div className="kc-cost-chips">
        <Segmented
          size="sm"
          label={t`计划版本`}
          value={String(revision.version)}
          options={versions.map((v) => [String(v.version), 'v' + v.version] as const)}
          onValue={(id) => {
            if (id) setVersion(Number(id) === current.version ? undefined : Number(id))
          }}
        />
        <span>
          {plan.id} · {t`生效`} {stamp(revision.effectiveAt)}
          {until !== undefined && (
            <>
              {' '}
              → {stamp(until)} · {t`只含切版前已收到的回报`}
            </>
          )}
        </span>
      </div>
      <div className="kc-cost-note">
        {t`有效区间`} {interval(revision.start, revision.end)}
        {hold && (
          <>
            {' '}
            · {control[hold.kind]} {hold.reason}
          </>
        )}
      </div>
      <StatStrip
        label={t`计划执行进度`}
        items={[
          { id: 'plan-target', label: t`预期量`, value: revision.totalQty },
          { id: 'plan-filled', label: t`已成量`, value: filled ?? '—', hint: t`已核实成交` },
          { id: 'plan-left', label: t`剩余量`, value: left ?? '—' },
          { id: 'plan-rate', label: t`执行进度`, value: rate === null ? '—' : dec(rate).toFixed(2) + '%' },
        ]}
      />
      <div className="kc-exec-scroll">
        <table aria-label={t`策略分片对账`}>
          <thead>
            <tr>
              <th>{t`片号`}</th>
              <th>{t`子单`}</th>
              <th>{t`有效区间`}</th>
              <th>{t`预期量`}</th>
              <th>{t`实发量`}</th>
              <th>{t`已成量`}</th>
              <th>{t`剩余量`}</th>
              <th>{t`发单偏移`}</th>
              <th>{t`核对结果`}</th>
            </tr>
          </thead>
          <tbody>
            {items.map(({ slice, child, status, old, filled, left, delay }) => (
              <tr key={slice.no}>
                <td>{slice.no}</td>
                <td>
                  {child ? (
                    <Button size="sm" onClick={() => view.pickOrder(child.order)}>
                      {slice.clientOrderId}
                    </Button>
                  ) : (
                    slice.clientOrderId
                  )}
                  {child?.order.planVersion != null && <> · v{child.order.planVersion}</>}
                </td>
                <td>{interval(slice.start, slice.end)}</td>
                <td>
                  {old && !dec(old).eq(slice.qty) && <>{old} → </>}
                  {slice.qty}
                </td>
                <td>{child?.order.quantity ?? '—'}</td>
                <td>{filled ?? '—'}</td>
                <td>{left ?? '—'}</td>
                <td title={stamp(child?.order.submittedAt)}>{delay === null ? '—' : delay + ' ms'}</td>
                <td>{labels[status]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <details>
        <summary>
          {t`原始事件`} · {t`重复回报`} {audit.duplicates} · {t`乱序回报`} {audit.reordered}
        </summary>
        <div className="kc-cost-note">
          {t`核对至`} {stamp(audit.cutoff)} · {t`上游已去重`} {audit.upstream}
        </div>
        <div className="kc-exec-scroll">
          <table aria-label={t`分片原始事件`}>
            <thead>
              <tr>
                <th>{t`事件`}</th>
                <th>{t`发生时刻`}</th>
                <th>{t`接收时刻`}</th>
                <th>{t`计划版本`}</th>
                <th>{t`来源`}</th>
                <th>{t`数量`}</th>
                <th>{t`价格`}</th>
              </tr>
            </thead>
            <tbody>
              {controls.map((event, i) => (
                <tr key={'control-' + i}>
                  <td>{control[event.kind]}</td>
                  <td>{stamp(event.at)}</td>
                  <td colSpan={5}>{event.reason}</td>
                </tr>
              ))}
              {items.map(
                ({ child, slice }) =>
                  child && (
                    <tr key={'submit-' + slice.no}>
                      <td>{t`提交`}</td>
                      <td>{stamp(child.order.submittedAt)}</td>
                      <td>—</td>
                      <td>{child.order.planVersion ?? '—'}</td>
                      <td>
                        <Button size="sm" onClick={() => view.pickOrder(child.order)}>
                          {child.order.clientOrderId}
                        </Button>
                      </td>
                      <td>{child.order.quantity}</td>
                      <td>{child.order.price ?? '—'}</td>
                    </tr>
                  ),
              )}
              {raw.map(({ fill, conflict, duplicate, reordered }, i) => (
                <tr key={'fill-' + i}>
                  <td>{conflict ? labels.conflict : duplicate ? t`重复回报` : reordered ? t`乱序回报` : t`成交`}</td>
                  <td>{stamp(fill.tsEvent)}</td>
                  <td>{stamp(fill.receivedAt)}</td>
                  <td>{fill.planVersion ?? '—'}</td>
                  <td>
                    {fill.clientOrderId} ·{' '}
                    <Button size="sm" onClick={() => view.pickFill(fill)}>
                      {fill.tradeId}
                    </Button>
                  </td>
                  <td>{fill.lastQty}</td>
                  <td>{fill.lastPx}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      {(linked.length > 0 || gaps.length > 0) && (
        <details>
          <summary>
            {t`受理与成交追踪`} · {t`已核实`} {linked.length} · {t`待核实`} {gaps.length}
          </summary>
          <div className="kc-exec-scroll">
            {linked.length > 0 && (
              <table aria-label={t`场所受理与成交`}>
                <thead>
                  <tr>
                    <th>{t`场所受理号`}</th>
                    <th>{t`确认时刻`}</th>
                    <th>{t`母单`}</th>
                    <th>{t`子单`}</th>
                    <th>{t`成交号`}</th>
                  </tr>
                </thead>
                <tbody>
                  {linked.map(({ child, fill }, i) => (
                    <tr key={i}>
                      <td>{fill.venueOrderId}</td>
                      <td>{stamp(child.ackAt)}</td>
                      <td>{parent.order.clientOrderId}</td>
                      <td>
                        <Button size="sm" onClick={() => view.pickOrder(child)}>
                          {child.clientOrderId}
                        </Button>
                      </td>
                      <td>
                        <Button size="sm" onClick={() => view.pickFill(fill)}>
                          {fill.tradeId}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {gaps.length > 0 && (
              <table aria-label={t`待核实回报`}>
                <thead>
                  <tr>
                    <th>{t`核对结果`}</th>
                    <th>{t`场所受理号`}</th>
                    <th>{t`客户单号`}</th>
                    <th>{t`成交号`}</th>
                    <th>{t`接收时刻`}</th>
                  </tr>
                </thead>
                <tbody>
                  {gaps.map(({ fill, reason }, i) => (
                    <tr key={i}>
                      <td>
                        {reason === 'missing' ? t`缺号回报` : reason === 'conflict' ? labels.conflict : t`缺确认记录`}
                      </td>
                      <td>{fill.venueOrderId || '—'}</td>
                      <td>{fill.clientOrderId || '—'}</td>
                      <td>{fill.tradeId || '—'}</td>
                      <td>{stamp(fill.receivedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </details>
      )}
    </details>
  )
}
