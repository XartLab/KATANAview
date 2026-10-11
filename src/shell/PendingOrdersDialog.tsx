import { useSelector } from '@tanstack/react-store'
import { useState } from 'react'
import type { OrderRequest } from '../execution'
import { Button } from '../ui/Button'
import { ConsoleDialog } from '../ui/ConsoleDialog'
import type { ConsoleController } from '../workspace/store'

// 待确认订单（决策记录 0016）：Agent 只能提交订单，不能下；这里的「接受」才把它交给 Execution Gateway，
// 锁、账户、场所、数量与价格都在接受那一刻重新校验。拒绝或接受失败都留一条记录写明原因。

const TYPE: Record<OrderRequest['type'], string> = {
  market: '市价',
  limit: '限价',
  stop: '止损',
  stop_limit: '止损限价',
}

function describe(request: OrderRequest): string {
  const parts = [
    request.side === 'buy' ? '买入' : '卖出',
    request.qty,
    request.instrument,
    TYPE[request.type],
    request.stopPrice ? `触发 ${request.stopPrice}` : '',
    request.price ? `@${request.price}` : '',
    request.takeProfit ? `止盈 ${request.takeProfit}` : '',
    request.stopLoss ? `止损 ${request.stopLoss}` : '',
  ]
  return parts.filter(Boolean).join(' ')
}

export function PendingOrdersDialog({
  open,
  onOpenChange,
  controller,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  controller: ConsoleController
}) {
  const pending = useSelector(controller.execution.store, (state) => state.pending)
  const locked = useSelector(controller.execution.store, (state) => state.locked)
  const [message, setMessage] = useState('')
  const waiting = pending.filter((item) => item.state === 'pending')
  const done = pending.filter((item) => item.state !== 'pending').slice(-5)
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={onOpenChange}
      title="待确认订单"
      width={560}
      description="Agent 提交的订单，人接受后才会下单。"
      footer={
        <Button variant="primary" onClick={() => onOpenChange(false)}>
          完成
        </Button>
      }
    >
      <div className="k-dlg-body kc-pending-list">
        {locked && <p className="kc-alert-message is-bad">交易已锁定：先在顶栏解锁，才能接受。</p>}
        {waiting.length === 0 && <p className="kc-alert-message">没有待确认的订单。</p>}
        <ul aria-label="待确认订单">
          {waiting.map((item) => (
            <li key={item.id}>
              <div>
                <b>{describe(item.request)}</b>
                {item.note && <small>Agent：{item.note}</small>}
              </div>
              <span>
                <Button
                  size="sm"
                  onClick={() => {
                    controller.execution.rejectPending(item.id)
                    setMessage('')
                  }}
                >
                  拒绝
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={locked}
                  onClick={() => {
                    const result = controller.execution.acceptPending(item.id)
                    setMessage(result.ok ? '已下单' : `没能下单：${result.message}`)
                  }}
                >
                  接受
                </Button>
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
          <ul className="is-done" aria-label="最近处理的">
            {done.map((item) => (
              <li key={item.id}>
                <div>
                  <b>{describe(item.request)}</b>
                  <small>
                    {item.state === 'accepted' ? '已接受' : '未下单'}：{item.outcome}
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
