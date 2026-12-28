// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { ChartApi, PriceLine, PriceLineDragEvent, PriceLineInput } from '@katanaview/chart'
import { useEffect, useEffectEvent, useRef } from 'react'
import { token } from '../../appearance/css-token'
import { CLOSE_SUFFIX, exitLegName, linePrice } from '../trade-overlay'
import type { TicketDraftField, TicketDraftProps } from './order-layer-contract'
import { draftExitText, ticketDrag, ticketDraggable, ticketSide } from './ticket-drag'
import { legGhosts, legPreview } from './trade-lines'

// 下单面板正在填的那张单画在图上（照 TradingView 新版，用户 2026-12-18 截图 16：开着下单面板时图上一颗草稿药丸，虚线拉到价格轴）。
// 交互参考 TradingView order projection（2026-12-22 读取 https://www.tradingview.com/support/solutions/43000736178/）。
// 市价单只标参考价；仍能从入口拖出 TP / SL，也能直接拖动已填的两条腿。

const MAIN = 'trade:ticket'
// 与 OrderLayer 的预览线一致，等价格线 glideTo 弹簧走完再摘。
const RETRACT_MS = 300

export function TicketDraftPill({ api, draft, step, onMove, onLines, onDismiss }: TicketDraftProps) {
  const { t } = useLingui()
  const lines = useRef(new Map<string, { line: PriceLine; stop: () => void; dragging: boolean }>())
  const preview = useRef<PriceLine | null>(null)
  const retracting = useRef<{ line: PriceLine; timer: ReturnType<typeof setTimeout> } | null>(null)
  const clearRetract = () => {
    if (!retracting.current) return
    clearTimeout(retracting.current.timer)
    retracting.current.line.remove()
    retracting.current = null
  }
  const dismissible = Boolean(draft?.paper && onDismiss)
  const dismiss = useEffectEvent(() => onDismiss?.())
  useEffect(() => {
    if (!api || !dismissible) return
    return api.subscribeClick(({ hovered }) => {
      if (hovered === MAIN + CLOSE_SUFFIX) dismiss()
    })
  }, [api, dismissible])
  const draggable = ticketDraggable(step)
  const arrange = useEffectEvent(() => onLines?.(lines.current))
  const onDrag = useEffectEvent((chart: ChartApi, key: string, event: PriceLineDragEvent) => {
    if (!draft) return
    const { up, down } = chart.options().colors
    const leg = event.handle === 'tp' ? 'takeProfit' : event.handle === 'sl' ? 'stopLoss' : null
    const field = leg ?? (key === MAIN ? draft.field : (key as TicketDraftField))
    const feedback = ticketDrag(draft, field, event.price, step)
    // TradingView 模拟限价票据（2026-12-22 在 ETHUSDT.P 交互核对）：价格留在草稿，冲突时阻止提交，仍可继续拖。
    const keep = feedback.ok || (!!draft.paper && Number.isFinite(event.price) && event.price > 0)
    const body =
      field === 'takeProfit' || field === 'stopLoss'
        ? draftExitText(draft, field, event.price, step, true)
        : feedback.body
    const held = lines.current.get(key)?.line
    const home = linePrice(key === 'takeProfit' || key === 'stopLoss' ? draft[key] : draft.price)
    if (!draggable) {
      if (home !== null) held?.applyOptions({ price: home, body: draft.qty })
      return
    }
    if (leg) {
      // 从草稿上下拖出止盈 / 止损：预览线 1:1 跟手，松手写进面板
      if (event.phase === 'start') {
        clearRetract()
        preview.current?.remove()
        preview.current = chart.createPriceLine({
          ...legPreview(event.price, exitLegName(leg), leg === 'takeProfit' ? up : down),
          body: draft.qty,
          step,
        })
      } else if (event.phase === 'move') preview.current?.applyOptions({ price: event.price, body })
      else {
        const line = preview.current
        preview.current = null
        if (!line) return
        if (event.phase === 'end' && keep) {
          line.remove()
          onMove(leg, event.price)
        } else if (home !== null) {
          line.applyOptions({ body: '' })
          line.glideTo(home)
          retracting.current = { line, timer: setTimeout(clearRetract, RETRACT_MS) }
        } else line.remove()
      }
      return
    }
    if (event.phase === 'start') return
    if (event.phase === 'move') {
      held?.applyOptions({ body })
      return
    }
    held?.applyOptions({ body: draft.qty })
    if (event.phase === 'end' && keep) onMove(field, event.price)
    else if (home !== null) held?.glideTo(home)
  })

  const paint = useEffectEvent((chart: ChartApi) => {
    const { up, down } = chart.options().colors
    const want = new Map<string, PriceLineInput>()
    const mainPrice = linePrice(draft?.price ?? null)
    if (draft && mainPrice !== null) {
      const free = (['takeProfit', 'stopLoss'] as const).filter((leg) => linePrice(draft[leg]) === null)
      const title = draft.market ? t`市价参考` : draft.title
      want.set(MAIN, {
        price: mainPrice,
        color: token('--accent', '#ff7a1a'),
        id: MAIN,
        tag: true,
        tagStyle: 'pill',
        title: draft.paper ? t`草稿 · ${title}` : title,
        closable: dismissible,
        alwaysShowClose: dismissible,
        body: draft.qty,
        lineStyle: 'dashed',
        tagDashed: true,
        draggable: draggable && !draft.market,
        ghosts: draggable
          ? legGhosts(
              free,
              up,
              down,
              ticketSide(mainPrice, linePrice(draft.takeProfit), linePrice(draft.stopLoss)) === 'sell',
            )
          : [],
        step,
      })
      for (const leg of ['takeProfit', 'stopLoss'] as const) {
        const price = linePrice(draft[leg])
        if (price !== null)
          want.set(leg, {
            price,
            color: leg === 'takeProfit' ? up : down,
            id: `${MAIN}:${leg}`,
            tag: true,
            tagStyle: 'pill',
            title: draft.paper ? t`草稿 · ${exitLegName(leg)}` : exitLegName(leg),
            body: draftExitText(draft, leg, price, step, false),
            lineStyle: 'dashed',
            tagDashed: true,
            draggable,
            step,
          })
      }
    }
    if (!draggable || !want.has(MAIN)) {
      clearRetract()
      preview.current?.remove()
      preview.current = null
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
        held.line.applyOptions(
          held.dragging && draggable
            ? { ...input, price: held.line.options().price, body: held.line.options().body }
            : input,
        )
        continue
      }
      const line = chart.createPriceLine(input)
      const entry = { line, dragging: false, stop: () => {} }
      entry.stop = line.subscribeDrag((event) => {
        entry.dragging = !event.handle && (event.phase === 'start' || event.phase === 'move')
        onDrag(chart, key, event)
        if (!event.handle && event.phase !== 'move') arrange()
      })
      lines.current.set(key, entry)
    }
    arrange()
  })
  const signature = draft
    ? [
        dismissible,
        draft.accountId,
        JSON.stringify(draft.paper),
        draft.market,
        draft.field,
        draft.price,
        draft.qty,
        draft.title,
        draft.takeProfit,
        draft.stopLoss,
        step,
      ].join('|')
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
      clearRetract()
      arrange()
      preview.current?.remove()
      preview.current = null
    },
    [api],
  )
  return draft ? (
    <p className="kc-visually-hidden" role="status">
      {!draggable
        ? `${draft.title} ${draft.qty} @ ${draft.price}`
        : draft.market
          ? t`下单面板的草稿：市价参考 ${draft.qty} @ ${draft.price}（可拖出止盈止损）`
          : t`下单面板的草稿：${draft.title} ${draft.qty} @ ${draft.price}（拖它改价）`}
    </p>
  ) : null
}
