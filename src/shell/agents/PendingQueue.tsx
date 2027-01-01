// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { ClipboardCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { onDemand } from '../../panels/kit/on-demand'
import type { ConsoleController } from '../../workspace/store'
import { peekOpenPending, takeOpenPending } from '../connections/entry-request'
import { savePaperReceipts, usePendingItems } from './use-pending-items'

// 顶栏上唯一的「待确认 N」入口（决策记录 0018，取代 0016 的「待确认订单」）：Agent 权限为「先问」的东西都在这里等人，
// 订单、台账补录、改面板 / 自选 / 告警等动作三种读成同一种 PendingItem。有历史回执时保留安静的查阅入口。

const PendingDialog = onDemand(() => import('../../panels/ledger-tables/PendingDialog').then((m) => m.PendingDialog))
const PendingQueueDialog = onDemand(() => import('./PendingQueueDialog').then((m) => m.PendingQueueDialog))

export function PendingQueue({
  controller,
  open: controlled,
  setOpen: update,
}: {
  controller: ConsoleController
  open?: boolean
  setOpen?: (open: boolean) => void
}) {
  const [local, setLocal] = useState(peekOpenPending)
  const open = controlled ?? local
  const setOpen = update ?? setLocal
  const items = usePendingItems(controller)
  const waiting = items.filter((item) => item.state === 'pending').length
  // 从开屏页的交班清单点「待确认」进来：对话框一开始就是开的；请求在挂上以后取走（entry-request.ts，#2353）。
  const [batches, setBatches] = useState(false)
  const { t } = useLingui()
  useEffect(() => {
    takeOpenPending()
  }, [])
  useEffect(() => savePaperReceipts(items), [items])
  return (
    <>
      {items.length > 0 && (
        <button
          type="button"
          className="kc-pending-queue"
          data-waiting={waiting > 0}
          aria-label={waiting ? undefined : t`最近处理的`}
          title={waiting ? t({ message: 'Agent 想做的事，等你确认', context: 'tooltip' }) : t`最近处理的`}
          onClick={() => setOpen(true)}
        >
          <ClipboardCheck aria-hidden="true" />
          {waiting > 0 && t`待确认 ${waiting}`}
        </button>
      )}
      <PendingQueueDialog
        when={open}
        onDismiss={() => setOpen(false)}
        open={open}
        onOpenChange={setOpen}
        controller={controller}
        onOpenBatches={() => {
          setOpen(false)
          setBatches(true)
        }}
      />
      <PendingDialog
        when={batches}
        onDismiss={() => setBatches(false)}
        open={batches}
        onClose={() => setBatches(false)}
      />
    </>
  )
}
