// SPDX-License-Identifier: AGPL-3.0-only
import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useState } from 'react'
import { AGENT_KIND_NAMES, RESOURCE_INFO } from '../../connections/agent/agent-permissions'
import type { PendingItem } from '../../workspace/proposals'
import { readAccounts, SOURCE_NAMES } from '../../panels/ledger-tables/ledger-view'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import type { ConsoleController } from '../../workspace/store'
import { usePendingItems } from './use-pending-items'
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
    if (item.kind !== 'order') return item.summary
    const { account: id } = item.detail as { account: string }
    const account = accounts.get(id)
    const target = account ? `${i18n._(SOURCE_NAMES[account.source])} · ${account.name}` : id
    return `${target} · ${item.summary}`
  }
  const locked = useSelector(controller.execution.store, (state) => state.locked)
  const [message, setMessage] = useState('')
  const waiting = items.filter((item) => item.state === 'pending')
  const done = items.filter((item) => item.state !== 'pending').slice(0, 5)
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t`待确认`}
      meta={waiting.length > 0 ? t`${plural(waiting.length, { other: '# 条' })}` : undefined}
      width={600}
      description={t({ message: 'Agent 想做的事，你接受后才会做。', context: 'tooltip' })}
      footer={
        <Button variant="primary" onClick={() => onOpenChange(false)}>
          {t`完成`}
        </Button>
      }
    >
      <div className="k-dlg-body kc-pending-list">
        {locked && waiting.some((item) => item.kind === 'order') && (
          <p className="kc-alert-message is-bad">
            {t`交易已锁定（只许减仓）：增加仓位的订单接受时会被拒绝，要先在顶栏解锁。`}
          </p>
        )}
        {waiting.length === 0 && <p className="kc-alert-message">{t`没有待确认的东西。`}</p>}
        <ul aria-label={t`待确认`}>
          {waiting.map((item) => (
            <li key={item.id}>
              <div>
                <span className="kc-pending-title">
                  <span className={`kc-pending-kind is-${item.kind}`}>{i18n._(KIND_NAMES[item.kind])}</span>
                  <b>{summary(item)}</b>
                </span>
                <small>
                  {item.agentName} · {AGENT_KIND_NAMES[item.agentKind]} · {RESOURCE_INFO[item.resource].name} ·{' '}
                  {timeText(item.submittedAt)}
                </small>
                <ExternalReason ids={item.external} />
                {item.note && <small>{t`Agent：${item.note}`}</small>}
                <details>
                  <summary>{t`看完整输入`}</summary>
                  <pre>{detailText(item.detail)}</pre>
                </details>
              </div>
              <span>
                {item.kind === 'batch' ? (
                  <Button size="sm" variant="primary" onClick={onOpenBatches}>
                    {t`查看并处理…`}
                  </Button>
                ) : (
                  <>
                    <Button
                      size="sm"
                      onClick={() => {
                        void controller
                          .rejectPending(item.id)
                          .then((result) => setMessage(result.ok ? '' : t`没能拒绝：${result.message}`))
                      }}
                    >
                      {t`拒绝`}
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => {
                        void controller
                          .acceptPending(item.id)
                          .then((result) =>
                            setMessage(result.ok ? (result.message ?? t`已执行`) : t`没能执行：${result.message}`),
                          )
                      }}
                    >
                      {t`接受`}
                    </Button>
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
        {message && (
          <p className="kc-alert-message" role="status">
            {message}
          </p>
        )}
        {done.length > 0 && (
          <ul className="is-done" aria-label={t`最近处理的`}>
            {done.map((item) => (
              <li key={item.id}>
                <div>
                  <span className="kc-pending-title">
                    <span className={`kc-pending-kind is-${item.kind}`}>{i18n._(KIND_NAMES[item.kind])}</span>
                    <b>{summary(item)}</b>
                  </span>
                  <small>{item.state === 'accepted' ? t`已接受：${item.outcome}` : t`没有执行：${item.outcome}`}</small>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </ConsoleDialog>
  )
}
