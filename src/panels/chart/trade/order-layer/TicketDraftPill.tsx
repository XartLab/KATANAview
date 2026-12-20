// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { ChartApi, PriceLine, PriceLineDragEvent, PriceLineInput } from '@katanaview/chart'
import { useEffect, useEffectEvent, useRef } from 'react'
import { token } from '../../appearance/css-token'
import { exitLegName } from '../trade-overlay'
import type { TicketDraftField, TicketDraftProps } from './order-layer-contract'
import { legGhosts } from './trade-lines'

// 下单面板正在填的那张单画在图上（照 TradingView 新版，用户 2026-12-18 截图 16：开着下单面板时图上一颗草稿药丸，虚线拉到价格轴）。
// 草稿不带方向、用强调色（我们的面板两颗按钮各写方向）。拖它改价；悬停露出上下的 TP / SL 小块，拖出来写止盈止损；填了的止盈止损各画一条，也能拖。

const MAIN = 'trade:ticket'

export function TicketDraftPill({ api, draft, step, onMove }: TicketDraftProps) {
  const { t } = useLingui()
  const lines = useRef(new Map<string, { line: PriceLine; stop: () => void; dragging: boolean }>())
  const preview = useRef<PriceLine | null>(null)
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
        if (event.phase === 'end') onMove(leg, event.price)
      }
      return
    }
    if (event.phase === 'end') onMove(key === MAIN ? draft.field : (key as TicketDraftField), event.price)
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
