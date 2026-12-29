// SPDX-License-Identifier: AGPL-3.0-only
import type { Order } from '@katanaview/ledger'
import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useState } from 'react'
import { AGENT_KIND_NAMES, RESOURCE_INFO } from '../../connections/agent/agent-permissions'
import { PENDING_TIMEOUT_MS, type PendingItem } from '../../workspace/proposals'
import { readAccounts, SOURCE_NAMES } from '../../panels/ledger-tables/ledger-view'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import type { ConsoleController } from '../../workspace/store'
import { latestPaperReceipts, receiptCount, usePendingItems } from './use-pending-items'
import { ExternalReason } from '../connections/ExternalReason'
import { formatTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'

// 待确认（决策记录 0018）：Agent 权限为「先问」的东西都在这里，人接受后才会做。每条先给一句话，完整输入折叠着随时能看
// （MCP 的规矩：确认前先让用户看到输入）。订单接受时锁、账户、场所重新校验（0016）；台账补录要先看一批里有什么，
// 所以点「查看并处理…」进逐批预览（0014）；其余动作在这里接受或拒绝。

const KIND_NAMES: Record<PendingItem['kind'], MessageDescriptor> = {
  order: msg`订单`,
  batch: msg`补录`,
  action: msg`动作`,
}
const SHOWN_DETAIL = 4000

const timeText = (at: number): string => formatTime(at)

export function PendingQueueDialog({
  open,
  onOpenChange,
  controller,
  onOpenBatches,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  controller: ConsoleController
  onOpenBatches: () => void
}) {
  const { t, i18n } = useLingui()
  const detailText = (detail: unknown): string => {
    const text = JSON.stringify(detail, null, 2) ?? ''
    return text.length > SHOWN_DETAIL ? `${text.slice(0, SHOWN_DETAIL)}\n${t`…（太长，后面没列出）`}` : text
  }
  useDisplayZone()
  const items = usePendingItems(controller)
  const accounts = new Map(readAccounts(controller.ledger).map((account) => [account.id, account]))
  const summary = (item: PendingItem) => {
    if (item.kind === 'action' && item.resource === 'orders' && Array.isArray(item.detail)) {
      const proposal = controller.proposals.store.state.items.find((row) => 'action:' + row.id === item.id)
      const [id, target, qty] = item.detail
      const paper = accounts.get(id)
      if (!paper || paper.source !== 'paper') return item.summary
      const account = paper.name
      if (proposal?.op === 'execution.requestClose') {
        const instrument = target
        return t`模拟盘 ${account}：平仓 ${instrument}（持仓 ${qty}）`
      }
      if (proposal?.op === 'execution.requestCancel') {
        const orders = controller.ledger.queryAll({ kind: 'orders', account: id }) as Order[]
        const row = orders.find((row) => row.id === target && row.accountId === id)
        if (!row) return item.summary
        const side = row.side === 'buy' ? t`买入` : t`卖出`
        const price = row.price ?? row.stopPrice
        const order = [side, row.qty, row.instrument, price && '@', price].filter(Boolean).join(' ')
        return t`模拟盘 ${account}：撤销委托 ${order}` + ' · ' + target
      }
    }
    if (item.kind !== 'order') return item.summary
    const { account: id } = item.detail as { account: string }
    const account = accounts.get(id)
    const target = account ? `${i18n._(SOURCE_NAMES[account.source])} · ${account.name}` : id
    return `${target} · ${item.summary}`
  }
  const locked = useSelector(controller.execution.store, (state) => state.locked)
  const [busy, setBusy] = useState<{ id: string; accept: boolean } | null>(null)
  const [failure, setFailure] = useState<{ id: string; message: string } | null>(null)
  const decide = async (id: string, accept: boolean) => {
    if (busy) return
    setBusy({ id, accept })
    setFailure(null)
    try {
      const result = await (accept ? controller.acceptPending(id) : controller.rejectPending(id))
      if (!result.ok) setFailure({ id, message: result.message })
    } catch (error) {
      setFailure({ id, message: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusy(null)
    }
  }
  const waiting = items.filter((item) => item.state === 'pending')
  const receipts = latestPaperReceipts(items)
  const receiptIds = new Set(receipts.map((item) => item.id))
  const done = [
    ...receipts,
    ...items
      .filter(
        (item) => item.state !== 'pending' && item.op !== 'execution.requestPaperCycle' && !receiptIds.has(item.id),
      )
      .slice(0, receiptCount),
  ]
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={onOpenChange}
      title={waiting.length || !done.length ? t`待确认` : t`最近处理的`}
      meta={waiting.length > 0 ? t`${plural(waiting.length, { other: '# 条' })}` : undefined}
      width={600}
      description={t({ message: 'Agent 想做的事，你接受后才会做。', context: 'tooltip' })}
      footer={
        waiting.length === 0 && (
          <Button variant="primary" onClick={() => onOpenChange(false)}>
            {t`关闭`}
          </Button>
        )
      }
    >
      <div className="k-dlg-body kc-pending-list">
        {locked && waiting.some((item) => item.kind === 'order') && (
          <p className="kc-alert-message is-bad">
            {t`交易已锁定（只许减仓）：增加仓位的订单接受时会被拒绝，要先在顶栏解锁。`}
          </p>
        )}
        {waiting.length === 0 && done.length === 0 && <p className="kc-alert-message">{t`没有待确认的东西。`}</p>}
        <ul aria-label={t`待确认`}>
          {waiting.map((item) => (
            <li key={item.id} data-cycle={item.op === 'execution.requestPaperCycle' || undefined}>
              <div>
                <span className="kc-pending-title">
                  <span className={`kc-pending-kind is-${item.kind}`}>{i18n._(KIND_NAMES[item.kind])}</span>
                  <b>{summary(item)}</b>
                </span>
                <small>
                  {item.agentName} · {AGENT_KIND_NAMES[item.agentKind]} · {RESOURCE_INFO[item.resource].name} ·{' '}
                  {timeText(item.submittedAt)} · {item.id}
                  {item.kind === 'action' && !item.running && (
                    <strong className="kc-proposal-expiry">
                      {' '}
                      · {t`到期`} {timeText(item.submittedAt + PENDING_TIMEOUT_MS)}
                    </strong>
                  )}
                </small>
                {item.outcome && (
                  <p className="kc-cycle-progress" role="status">
                    {item.outcome}
                  </p>
                )}
                {failure?.id === item.id && (
                  <p role="alert" className="kc-alert-message is-bad">
                    {failure.message}
                  </p>
                )}
                <ExternalReason ids={item.external} />
                {item.note &&
                  !item.running &&
                  (item.op === 'execution.requestPaperCycle' ? (
                    <p className="kc-cycle-steps">{item.note.replaceAll(' → ', '\n')}</p>
                  ) : (
                    <small>{t`Agent：${item.note}`}</small>
                  ))}
                <details>
                  <summary>{t`看完整输入`}</summary>
                  <pre>{detailText(item.detail)}</pre>
                </details>
              </div>
              <span>
                {item.running ? (
                  <b>{t`运行中`}</b>
                ) : item.kind === 'batch' ? (
                  <Button size="sm" variant="primary" onClick={onOpenBatches}>
                    {t`查看并处理…`}
                  </Button>
                ) : (
                  <>
                    <Button
                      size="sm"
                      disabled={!!busy}
                      pending={busy?.id === item.id && !busy.accept}
                      onClick={() => void decide(item.id, false)}
                    >
                      {t`拒绝`}
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={!!busy}
                      pending={busy?.id === item.id && busy.accept}
                      onClick={() => void decide(item.id, true)}
                    >
                      {item.op === 'execution.requestPaperCycle' ? t`确认并运行` : t`接受`}
                    </Button>
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
        {done.length > 0 && (
          <ul aria-live="polite" className="is-done" aria-label={t`最近处理的`}>
            {done.map((item) => (
              <li key={item.id} data-state={item.state}>
                <div>
                  <span className="kc-pending-title">
                    <span className={`kc-pending-kind is-${item.kind}`}>{i18n._(KIND_NAMES[item.kind])}</span>
                    <b>{summary(item)}</b>
                  </span>
                  <small>
                    {item.agentName} · {timeText(item.submittedAt)}
                    {item.decidedAt !== null && <> → {timeText(item.decidedAt)}</>} · {item.id}
                  </small>
                  <small className="kc-cycle-progress">
                    {item.op === 'execution.requestPaperCycle'
                      ? item.outcome
                      : item.state === 'accepted'
                        ? t`已接受：${item.outcome}`
                        : t`没有执行：${item.outcome}`}
                  </small>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </ConsoleDialog>
  )
}
