// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartApi } from '@katanaview/chart'
import { useEffect, useState } from 'react'
import type { OrderDraftLook } from '../../kit/link-bus'
import { usePanelHost } from '../../kit/host'
import { priceText } from './trade-overlay'
import { TicketDraftPill } from './order-layer/TicketDraftPill'
import type { TicketLines } from './order-layer/order-layer-contract'

// 下单面板的草稿药丸（画法在 order-layer/TicketDraftPill.tsx）跟面板经联动通道说话：收 orderDraft，拖了发 orderDraftMove。

export function TicketDraftLines({
  api,
  widgetId,
  symbol,
  accountId,
  step,
  onLines,
}: {
  api: ChartApi | null
  widgetId: string
  symbol: string
  accountId: string
  step: number
  onLines: (lines: TicketLines) => void
}) {
  const host = usePanelHost()
  // TradeOverlay 按品种、联动组和账户重新挂载，切换时一起销毁旧草稿和拖动中的预览线。
  const [draft, setDraft] = useState<OrderDraftLook | null>(null)
  useEffect(() => {
    const stop = host.link.subscribe(widgetId, (message) => {
      if (message.type !== 'orderDraft' || message.symbol !== symbol) return
      setDraft(message.draft?.accountId === accountId ? message.draft : null)
    })
    // 图后挂上（换了品种、下单面板先开着）：请面板再报一次
    host.link.publish(widgetId, { type: 'orderDraftAsk' })
    return stop
  }, [host, widgetId, symbol, accountId])

  return (
    <TicketDraftPill
      api={api}
      draft={draft}
      onLines={onLines}
      step={step}
      onDismiss={() => host.link.publish(widgetId, { type: 'orderDraftDismiss', symbol, accountId })}
      onMove={(field, price) =>
        host.link.publish(widgetId, { type: 'orderDraftMove', symbol, accountId, field, price: priceText(price) })
      }
    />
  )
}
