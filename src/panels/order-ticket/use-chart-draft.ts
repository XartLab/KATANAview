// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useEffectEvent, useState } from 'react'
import { usePanelHost } from '../kit/host'
import type { PanelInstance } from '../kit/types'
import type { LinkMessage, OrderDraftLook, OrderEditLook } from '../kit/link-bus'

// 下单面板跟同组图表的来回（照 TradingView 新版）：面板正在填的那张单报给图（图上画草稿药丸），图上拖草稿、拖出止盈止损的价报回来；
// 图上拖了挂单、等确认时面板进改单模式，确认 / 放弃报回给图。都走联动通道（视图状态，不存档）。

export type DraftField = 'price' | 'stopPrice' | 'takeProfit' | 'stopLoss'

export function useChartDraft(
  { id: widgetId, group }: PanelInstance,
  accountId: string,
  instrument: string,
  look: OrderDraftLook | null,
  onMove: (field: DraftField, price: string) => void,
  onDismiss?: () => void,
): { edit: OrderEditLook | null; decide: (confirm: boolean) => void } {
  const host = usePanelHost()
  // 记下是哪个品种的改单：换了品种就不算
  const [heardEdit, setEdit] = useState<{ symbol: string; edit: OrderEditLook | null }>({ symbol: '', edit: null })
  const edit = heardEdit.symbol === instrument ? heardEdit.edit : null
  const signature = look
    ? [
        look.accountId,
        look.market,
        look.field,
        look.price,
        look.qty,
        look.title,
        look.takeProfit,
        look.stopLoss,
        JSON.stringify(look.paper),
      ].join('|')
    : ''
  const publish = useEffectEvent(() =>
    host.link.publish(widgetId, { type: 'orderDraft', symbol: instrument, draft: look }),
  )
  useEffect(() => {
    publish()
  }, [signature, instrument, group, widgetId])
  useEffect(
    () => () => host.link.publish(widgetId, { type: 'orderDraft', symbol: instrument, draft: null }),
    [host, widgetId, instrument],
  )
  const moved = useEffectEvent(onMove)
  const heard = useEffectEvent((message: LinkMessage) => {
    if (message.type === 'orderDraftAsk') publish()
    else if (
      message.type === 'orderDraftDismiss' &&
      message.symbol === instrument &&
      message.accountId === accountId &&
      look?.paper
    )
      onDismiss?.()
    else if (
      message.type === 'orderDraftMove' &&
      message.symbol === instrument &&
      look &&
      message.accountId === accountId
    ) {
      if (look.market && (message.field === 'price' || message.field === 'stopPrice')) return
      moved(message.field, message.price)
    } else if (message.type === 'orderEdit' && message.symbol === instrument)
      setEdit({ symbol: message.symbol, edit: message.edit })
  })
  useEffect(() => host.link.subscribe(widgetId, heard), [host, widgetId])
  return {
    edit,
    decide: (confirm) => {
      if (!edit) return
      host.link.publish(widgetId, { type: 'orderEditDecide', line: edit.line, confirm })
      setEdit({ symbol: instrument, edit: null })
    },
  }
}
