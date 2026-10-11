import { useSelector } from '@tanstack/react-store'
import { ClipboardCheck } from 'lucide-react'
import { useState } from 'react'
import type { ConsoleController } from '../workspace/store'
import { PendingOrdersDialog } from './PendingOrdersDialog'

// 顶栏上的「待确认订单」入口（决策记录 0016）：Agent 提交的订单要人在这里接受才会下单。没有待确认的就不显示。

export function PendingOrders({ controller }: { controller: ConsoleController }) {
  const waiting = useSelector(
    controller.execution.store,
    (state) => state.pending.filter((p) => p.state === 'pending').length,
  )
  const [open, setOpen] = useState(false)
  return (
    <>
      {waiting > 0 && (
        <button
          type="button"
          className="kc-pending-orders"
          title="Agent 提交了订单，等你确认"
          onClick={() => setOpen(true)}
        >
          <ClipboardCheck aria-hidden="true" />
          待确认订单 {waiting}
        </button>
      )}
      <PendingOrdersDialog open={open} onOpenChange={setOpen} controller={controller} />
    </>
  )
}
