// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartApi } from '@katanaview/chart'
import { useEffect, useEffectEvent, useState } from 'react'
import type { OrderDraftLook } from '../../kit/link-bus'
import { usePanelHost } from '../../kit/host'
import { readSpecs } from '../../ledger-tables/ledger-view'
import { useLedgerRead } from '../../ledger-tables/use-ledger'
import { priceText } from './trade-overlay'
import { TicketDraftPill } from './order-layer/TicketDraftPill'

// 下单面板的草稿药丸（画法在 order-layer/TicketDraftPill.tsx）跟面板经联动通道说话：收 orderDraft，拖了发 orderDraftMove。

export function TicketDraftLines({
  api,
  widgetId,
  symbol,
}: {
  api: ChartApi | null
  widgetId: string
  symbol: string
}) {
  const host = usePanelHost()
  const specs = useLedgerRead(readSpecs)
  const tick = Number(specs.get(symbol)?.tickSize)
  const step = Number.isFinite(tick) && tick > 0 ? tick : 0
  // 记下是哪个品种的草稿：图换了品种就不画
  const [heard, setHeard] = useState<{ symbol: string; draft: OrderDraftLook | null }>({ symbol: '', draft: null })
  const draft = heard.symbol === symbol ? heard.draft : null
  const take = useEffectEvent((next: OrderDraftLook | null, from: string) => {
    if (from === symbol) setHeard({ symbol: from, draft: next })
  })
  useEffect(() => {
    const stop = host.link.subscribe(widgetId, (message) => {
      if (message.type === 'orderDraft') take(message.draft, message.symbol)
    })
    // 图后挂上（换了品种、下单面板先开着）：请面板再报一次
    host.link.publish(widgetId, { type: 'orderDraftAsk' })
    return stop
  }, [host, widgetId, symbol])

  return (
    <TicketDraftPill
      api={api}
      draft={draft}
      step={step}
      onMove={(field, price) =>
        host.link.publish(widgetId, { type: 'orderDraftMove', symbol, field, price: priceText(price) })
      }
    />
  )
}
