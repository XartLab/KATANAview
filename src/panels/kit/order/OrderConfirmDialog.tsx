// SPDX-License-Identifier: AGPL-3.0-only
import { useRef } from 'react'
import { ConfirmOrder } from './ConfirmOrder'
import type { ConfirmRequest } from './confirm-rule'
import type { PanelDialogProps } from '../types'

// 图上下单、拖线改价超过确认门槛时的确认框（kit/confirm-rule.ts 的 confirmThen 开它）：点确认做 run，取消或关框做 cancel。

const asRequest = (params: unknown): ConfirmRequest | null => {
  const value = params as Partial<ConfirmRequest> | null | undefined
  return value && typeof value.run === 'function' && Array.isArray(value.lines) ? (value as ConfirmRequest) : null
}

export function OrderConfirmDialog({ params, onClose }: PanelDialogProps) {
  const request = asRequest(params)
  const done = useRef<ConfirmRequest | null>(null)
  if (!request) return null
  const finish = (confirmed: boolean) => {
    if (done.current === request) return
    done.current = request
    if (confirmed) request.run()
    else request.cancel?.()
    onClose()
  }
  return (
    <ConfirmOrder
      side={request.side}
      title={request.title}
      lines={request.lines}
      description={request.description}
      confirmLabel={request.confirmLabel}
      onConfirm={() => finish(true)}
      onClose={() => finish(false)}
    />
  )
}
