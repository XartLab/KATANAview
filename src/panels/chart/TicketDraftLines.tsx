// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { ChartApi, PriceLine, PriceLineDragEvent, PriceLineInput } from '@katanaview/chart'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { OrderDraftLook } from '../kit/link-bus'
import { usePanelHost } from '../kit/host'
import { readSpecs } from '../ledger-tables/ledger-view'
import { useLedgerRead } from '../ledger-tables/use-ledger'
import { token } from './css-token'
import { exitLegName, priceText } from './trade-overlay'
import { legGhosts } from './trade-lines'

// 下单面板正在填的那张单画在图上（照 TradingView 新版，用户 2026-12-18 截图 16：开着下单面板时图上一颗草稿药丸，虚线拉到价格轴）。
// 我们的面板没有「先选方向」（两颗按钮各写方向，防下错单），所以草稿不带方向、用强调色。拖它改面板里的价；悬停露出上下的 TP / SL 小块，
// 拖出来写进面板的止盈止损（面板会把这个价只对一边成立的那颗按钮置灰）；填了的止盈止损各画一条，也能拖。都经联动通道跟面板说话。

type Field = 'price' | 'stopPrice' | 'takeProfit' | 'stopLoss'
const MAIN = 'trade:ticket'

export function TicketDraftLines({
  api,
  widgetId,
  symbol,
}: {
  api: ChartApi | null
  widgetId: string
  symbol: string
}) {
  const { t } = useLingui()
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

  const lines = useRef(new Map<string, { line: PriceLine; stop: () => void; dragging: boolean }>())
  const preview = useRef<PriceLine | null>(null)
  const move = (field: Field, price: number) =>
    host.link.publish(widgetId, { type: 'orderDraftMove', symbol, field, price: priceText(price) })

  const onDrag = useEffectEvent((chart: ChartApi, key: string, event: PriceLineDragEvent) => {
    if (!draft) return
    const { up, down } = chart.options().colors
    const leg = event.handle === 'tp' ? 'takeProfit' : event.handle === 'sl' ? 'stopLoss' : null
    if (leg) {
      // 从草稿上下拖出止盈 / 止损：预览线 1:1 跟手，松手写进面板
      if (event.phase === 'start') {
        preview.current?.remove()
        preview.current = chart.createPriceLine({
          price: event.price,
          color: leg === 'takeProfit' ? up : down,
          tag: true,
          tagStyle: 'pill',
          title: exitLegName(leg),
          body: draft.qty,
          step,
        })
      } else if (event.phase === 'move') preview.current?.applyOptions({ price: event.price })
      else {
        preview.current?.remove()
        preview.current = null
        if (event.phase === 'end') move(leg, event.price)
      }
      return
    }
    if (event.phase === 'end') move(key === MAIN ? draft.field : (key as Field), event.price)
  })

  const paint = useEffectEvent((chart: ChartApi) => {
    const { up, down } = chart.options().colors
    const want = new Map<string, PriceLineInput>()
    if (draft) {
      const free = (['takeProfit', 'stopLoss'] as const).filter((leg) => draft[leg] === null)
      want.set(MAIN, {
        price: Number(draft.price),
        color: token('--accent', '#ff7a1a'),
        id: MAIN,
        tag: true,
        tagStyle: 'pill',
        title: draft.title,
        body: draft.qty,
        draggable: true,
        ghosts: legGhosts(free, up, down),
        step,
      })
      for (const leg of ['takeProfit', 'stopLoss'] as const) {
        const price = draft[leg]
        if (price !== null)
          want.set(leg, {
            price: Number(price),
            color: leg === 'takeProfit' ? up : down,
            id: `${MAIN}:${leg}`,
            tag: true,
            tagStyle: 'pill',
            title: exitLegName(leg),
            body: draft.qty,
            draggable: true,
            step,
          })
      }
    }
    for (const [key, held] of lines.current) {
      if (want.has(key)) continue
      held.stop()
      held.line.remove()
      lines.current.delete(key)
    }
    for (const [key, input] of want) {
      const held = lines.current.get(key)
      if (held) {
        // 拖着的那条不被面板的回报顶回去
        held.line.applyOptions(held.dragging ? { ...input, price: held.line.options().price } : input)
        continue
      }
      const line = chart.createPriceLine(input)
      const entry = { line, dragging: false, stop: () => {} }
      entry.stop = line.subscribeDrag((event) => {
        entry.dragging = event.phase === 'start' || event.phase === 'move'
        onDrag(chart, key, event)
      })
      lines.current.set(key, entry)
    }
  })
  const signature = draft
    ? [draft.field, draft.price, draft.qty, draft.title, draft.takeProfit, draft.stopLoss, step].join('|')
    : ''
  useEffect(() => {
    if (api) paint(api)
  }, [api, signature])
  useEffect(
    () => () => {
      for (const held of lines.current.values()) {
        held.stop()
        held.line.remove()
      }
      lines.current.clear()
      preview.current?.remove()
      preview.current = null
    },
    [api],
  )
  return draft ? (
    <p className="kc-visually-hidden" role="status">
      {t`下单面板的草稿：${draft.title} ${draft.qty} @ ${draft.price}（拖它改价）`}
    </p>
  ) : null
}
