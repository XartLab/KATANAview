// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { ClipboardCheck } from 'lucide-react'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { PendingDialog } from '../panels/ledger-tables/PendingDialog'
import type { ConsoleController } from '../workspace/store'
import { announce } from './notice'
import { PendingQueueDialog } from './PendingQueueDialog'
import { usePendingItems } from './use-pending-items'

// 顶栏上唯一的「待确认 N」入口（决策记录 0018，取代 0016 的「待确认订单」）：Agent 权限为「先问」的东西都在这里等人，
// 订单、台账补录、改面板 / 自选 / 告警等动作三种读成同一种 PendingItem。没有在等的就不显示。
// 新的到了弹一条提示（#1803，产品稿「Agent 的消息像告警一样在右下角弹出」）：按钮原来静悄悄地冒出来，读屏也不知道。
// 提示只是「刚到」，带「查看」打开同一个窗；这个按钮一直挂着，提示收了也找得到。打开页面时已经在等的不弹。

export function PendingQueue({ controller }: { controller: ConsoleController }) {
  const pending = usePendingItems(controller).filter((item) => item.state === 'pending')
  const waiting = pending.length
  const [open, setOpen] = useState(false)
  const [batches, setBatches] = useState(false)
  const { t } = useLingui()
  const seen = useRef<Set<string> | null>(null)
  const arrived = useEffectEvent((ids: readonly string[]) => {
    const fresh = pending.filter((item) => ids.includes(item.id))
    if (fresh.length === 0) return
    announce({
      title: fresh.length === 1 ? t`${fresh[0].agentName}：${fresh[0].summary}` : t`Agent 提了 ${fresh.length} 件事`,
      description: t`等你确认`,
      tone: 'info',
      action: { label: t`查看`, run: () => setOpen(true) },
    })
  })
  // 依赖用字符串：清单每次渲染都是新数组，只在 id 变了时才看。
  const ids = JSON.stringify(pending.map((item) => item.id))
  useEffect(() => {
    const now: string[] = JSON.parse(ids)
    const known = seen.current
    seen.current = new Set(now)
    if (known === null) return
    const fresh = now.filter((id) => !known.has(id))
    if (fresh.length > 0) arrived(fresh)
  }, [ids])
  return (
    <>
      {waiting > 0 && (
        <button
          type="button"
          className="kc-pending-queue"
          title={t({ message: 'Agent 想做的事，等你确认', context: 'tooltip' })}
          onClick={() => setOpen(true)}
        >
          <ClipboardCheck aria-hidden="true" />
          {t`待确认 ${waiting}`}
        </button>
      )}
      <PendingQueueDialog
        open={open}
        onOpenChange={setOpen}
        controller={controller}
        onOpenBatches={() => {
          setOpen(false)
          setBatches(true)
        }}
      />
      <PendingDialog open={batches} onClose={() => setBatches(false)} />
    </>
  )
}
