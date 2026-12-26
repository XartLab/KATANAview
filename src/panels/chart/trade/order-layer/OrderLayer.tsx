// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { ChartApi, PriceLine, PriceLineDragEvent } from '@katanaview/chart'
import type { ExitLegName } from '@katanaview/ledger'
import { useEffect, useEffectEvent, useImperativeHandle, useRef, useState } from 'react'
import { Button } from '../../../../ui/Button'
import '../../../../styles/chart-trade-lines.css'
import { token } from '../../appearance/css-token'
import { hasPnl } from '../position-pnl'
import { entrySideHint, entrySideOk, legMoveHint, legSideOk, sideHint } from '../trade-actions'
import {
  CLOSE_SUFFIX,
  CONFIRM_SUFFIX,
  DRAFT_LINE,
  dragOutLeg,
  exitLegName,
  priceText,
  REVERSE_SUFFIX,
  REVERT_SUFFIX,
  TAG_SUFFIX,
  type TradeLineSpec,
} from '../trade-overlay'
import type { OrderLayerProps, TicketLines } from './order-layer-contract'
import { COMMITTING_OPACITY, IDLE, pillLook, pillStep, UNDO_MS, type PillEvent, type PillState } from './pill-state'
import { arrangeLines } from './line-layout'
import { draftPill, legPnlAt, legPreview, syncTradeLines, UNDO_BUTTONS, type TradeLineEntry } from './trade-lines'

// 图上订单层（#253，照 TradingView 2026-12 版图上下单）：委托药丸、持仓标签条与 TP / SL 把手、拖出来的止盈止损草稿药丸。
// 委托药丸的状态在 pill-state.ts：拖到新价松手，要确认的进待定（⟲ 放回、✓ 确认），不要确认的直接改、留几秒 ⟲ 撤销；在途半透明，没成沿弹簧滑回原价。
// 止盈止损把手：按住持仓标签条上的 TP / SL 往外拖，预览线 1:1 跟手、吸附到最小价位、写预计盈亏；放在最新价错的一边变淡、写原因，松手弹回不发单；
// 发出去等回答时半透明写「提交中」，成了等那一边的线接上再摘，没成滑回标签条；超过确认门槛的留草稿药丸（⟲ 放弃、✓ 确认）。
// 挂单药丸（照 TradingView）：上下显示可拖出的 TP / SL 虚线小块，拖出来按入场价 × 数量写预计盈亏、按入场价判一边，松手挂在这张单上
// （同一条确认门槛：超过的留草稿 ⟲ ✓）；挂上的腿在入场单成交前是虚框，之后实框，能拖着改价、✕ 撤。
// 只认契约（order-layer-contract.ts）：线从哪来、单怎么发由宿主给。

export function OrderLayer({ api, lines, protection, ports, frozen = false, onEdit, onPills, ref }: OrderLayerProps) {
  const { t } = useLingui()
  // 拖出来的止盈止损草稿、刚改过的止盈止损（撤销用，previous 是改之前的价，null 是原来没有那一边）：只认起草时的那份持仓
  // entry 是挂单那条线的 id：草稿、撤销挂在那张入场单上（不是持仓）；那条线没了就作废
  type LegDraft = { leg: ExitLegName; price: number; key: string; entry?: string }
  const [draft, setDraft] = useState<LegDraft | null>(null)
  const [undo, setUndo] = useState<{ leg: ExitLegName; previous: string | null; key: string; entry?: string } | null>(
    null,
  )
  const entryLine = (id: string | undefined) => (id ? lines.find((line) => line.id === id && line.entry) : undefined)
  const still = (item: { key: string; entry?: string }) =>
    item.entry ? entryLine(item.entry) !== undefined : protection !== null && item.key === protection.key
  const liveDraft = draft && still(draft) ? draft : null
  const liveUndo = undo && still(undo) ? undo : null
  const draftEntry = entryLine(liveDraft?.entry)
  const undoKey = liveUndo ? `${liveUndo.leg}:${liveUndo.previous}` : ''
  useEffect(() => {
    if (!undoKey) return
    const timer = setTimeout(() => setUndo(null), UNDO_MS)
    return () => clearTimeout(timer)
  }, [undoKey])

  // 有草稿时持仓标签条先不给 TP / SL 把手：草稿药丸上 ✓ 确认、⟲ 放弃
  const draftHost = liveDraft ? (liveDraft.entry ?? protection?.lineId) : undefined
  const specs = draftHost
    ? lines.map((line) =>
        line.id === draftHost ? { ...line, chips: line.chips.filter((chip) => chip.key === 'reverse') } : line,
      )
    : lines
  const step = specs.find((line) => line.id === (draftHost ?? protection?.lineId))?.step ?? 0
  /** 这条腿的线：挂在入场单上的找 bracket 指着它的，持仓上的找保护单。 */
  const legLine = (leg: ExitLegName, entry?: string) => {
    const orderId = entry ? entryLine(entry)?.entry?.orderId : undefined
    return specs.find((item) =>
      orderId
        ? item.bracket?.entry === orderId && item.leg === leg
        : item.protection && item.draggable && item.leg === leg,
    )
  }
  const undoLine = liveUndo ? (legLine(liveUndo.leg, liveUndo.entry)?.id ?? null) : null
  const lineSignature = specs
    .map((item) =>
      [
        item.id,
        item.price,
        item.title,
        item.body,
        item.bodyTone,
        item.positionSide ?? item.entry?.side ?? '',
        item.chips.map((chip) => `${chip.key}${chip.draggable ? '*' : ''}`).join(','),
        item.step ?? '',
        item.bracket?.armed ?? '',
        item.bracket?.remaining ?? '',
        item.paperExit?.qty ?? '',
        item.interactive,
        item.draggable,
        JSON.stringify(item.look ?? null),
      ].join('|'),
    )
    .join(';')

  const entries = useRef(new Map<string, TradeLineEntry>())
  const ticket = useRef<TicketLines>(new Map())
  const [outside, setOutside] = useState(0)
  /**
   * 图外有几条线：数没变就不进状态。线上的盈亏跟着每笔行情变，每次都会走到这里；setState 就算是同一个数，React 也常要再排一次渲染。
   * 行情成批补来（回放快进、切回页面）时，每次提交都留着一次没做完的更新，攒过 50 次 React 就当成死循环抛错（#185），错抛在谁身上看运气。
   */
  const shownOutside = useRef(0)
  const showOutside = (count: number) => {
    if (count === shownOutside.current) return
    shownOutside.current = count
    setOutside(count)
  }
  const ghost = useRef<PriceLine | null>(null)
  /** 已经发出去的把手预览线：等那一边的线画出来再摘（不闪一下空），等太久也摘。 */
  const sent = useRef<{
    line: PriceLine
    leg: ExitLegName
    entry?: string
    timer: ReturnType<typeof setTimeout>
  } | null>(null)
  /** 每颗委托药丸的状态（没有的是空闲）；pending 是在待定的那一颗（渲染用的镜像），pillTick 让线的字跟宿主再对一次。 */
  const pills = useRef(new Map<string, PillState>())
  const pillTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const [pending, setPending] = useState<{ line: string; from: number; price: number } | null>(null)
  const [pillTick, setPillTick] = useState(0)
  const reportPills = useEffectEvent(() => onPills?.(new Map(pills.current)))

  const palette = (chart: ChartApi) => {
    const { up, down } = chart.options().colors
    return { colors: { buy: up, sell: down, position: token('--signal-blue', '#4fa3ff') }, look: { up, down } }
  }
  const dropGhost = () => {
    ghost.current?.remove()
    ghost.current = null
  }
  const dropSent = () => {
    if (!sent.current) return
    clearTimeout(sent.current.timer)
    sent.current.line.remove()
    sent.current = null
  }
  /** 预览线滑回 home（标签条上）再摘：没成、取消、放在错的一边。 */
  const retract = (line: PriceLine, home: number) => {
    line.applyOptions({ opacity: 0.5, body: '' })
    line.glideTo(home)
    setTimeout(() => line.remove(), RETRACT_MS)
  }
  const pillOf = (id: string) => pills.current.get(id) ?? IDLE
  /** 药丸换状态：线的圆钮、虚框、不透明度跟着换；失败滑回原价、撤销窗口到点，过一会儿自己回空闲。 */
  const setPill = (id: string, next: PillState) => {
    if (next === pillOf(id)) return
    if (next.kind === 'idle') pills.current.delete(id)
    else pills.current.set(id, next)
    clearTimeout(pillTimers.current.get(id))
    pillTimers.current.delete(id)
    if (next.kind === 'failed' || next.kind === 'undoable')
      pillTimers.current.set(
        id,
        setTimeout(
          () => setPill(id, pillStep(pillOf(id), { type: 'settle' })),
          next.kind === 'failed' ? RETRACT_MS : UNDO_MS,
        ),
      )
    const entry = entries.current.get(id)
    if (entry) paintPill(entry, next)
    const waiting = [...pills.current].find(([, state]) => state.kind === 'pending')
    setPending(
      waiting && waiting[1].kind === 'pending'
        ? { line: waiting[0], from: waiting[1].from, price: waiting[1].price }
        : null,
    )
    reportPills()
    // 松开了（放回、改成、没成）：标签条的字跟宿主再对一次（待定时写的是拖到的价上的盈亏）
    if (!pillLook(next).hold) setPillTick((tick) => tick + 1)
  }
  const paintPill = (entry: TradeLineEntry, state: PillState) => {
    const look = pillLook(state)
    entry.hold = look.hold
    entry.line.applyOptions({
      buttons: look.buttons,
      tagDashed: look.dashed,
      opacity: look.opacity,
      draggable: state.kind === 'committing' ? false : entry.spec.draggable,
    })
    const target = look.price ?? entry.spec.price
    if (entry.dragging) return
    // 放回、没成：沿弹簧滑回去；待定、提交中按住拖到的价
    if (look.glide || look.price === null) {
      if (entry.line.options().price !== target) entry.line.glideTo(target)
    } else if (entry.line.options().price !== target) entry.line.applyOptions({ price: target })
  }
  const stepPill = (id: string, event: PillEvent) => {
    const next = pillStep(pillOf(id), event)
    // 在途时忽略后续拖动和重复确认，同一笔改价只发一次。
    if (next === pillOf(id)) return
    setPill(id, next)
    if (next.kind === 'committing') commitPill(id)
  }
  /** 把待定 / 不用确认的改价发出去，回答到了进下一个状态。 */
  const commitPill = (id: string) => {
    const state = pillOf(id)
    const spec = entries.current.get(id)?.spec
    if (state.kind !== 'committing' || !spec) return
    void ports.moveOrder(spec, state.price).then((result) => stepPill(id, { type: 'result', ok: result.ok }))
  }
  const currentLeg = (leg: ExitLegName, entry?: string): string | null => {
    const line = legLine(leg, entry)
    return line ? priceText(line.price) : null
  }
  const sendLeg = (leg: ExitLegName, price: number | null, entry?: string) => {
    const host = entryLine(entry)
    if (entry) return host ? ports.attachLeg(host, leg, price) : Promise.resolve({ ok: false })
    return ports.setLeg(leg, price)
  }

  /** 从挂单药丸上拖出 TP / SL：预览线跟手，按入场价判一边、写入场价 × 数量上的盈亏，松手挂到这张单上。 */
  const pullLeg = (chart: ChartApi, spec: TradeLineSpec, event: PriceLineDragEvent) => {
    const entry = spec.entry!
    const leg: ExitLegName = event.handle === 'tp' ? 'takeProfit' : 'stopLoss'
    const { up, down } = palette(chart).look
    const color = leg === 'stopLoss' ? down : up
    if (event.phase === 'start') {
      dropGhost()
      ghost.current = chart.createPriceLine(legPreview(event.price, exitLegName(leg), color))
      return
    }
    if (event.phase === 'move') {
      const ok = entrySideOk(entry, leg, event.price)
      const shown = ports.legPnlAt(spec, event.price)
      ghost.current?.applyOptions({
        price: event.price,
        opacity: ok ? 1 : WRONG_SIDE_OPACITY,
        body: !ok ? entrySideHint(entry, leg) : shown && hasPnl(shown) ? shown.text : '',
        bodyColor: !ok ? null : shown?.tone === 'down' ? down : shown?.tone === 'up' ? up : null,
      })
      return
    }
    const line = ghost.current
    ghost.current = null
    if (!line) return
    if (event.phase !== 'end' || !entrySideOk(entry, leg, event.price)) return retract(line, spec.price)
    // 同一条确认门槛（按这张单的名义价值）：超过的留草稿，点 ✓ 才挂
    if (ports.confirmMove(spec, spec.price)) {
      line.remove()
      return setDraft({ leg, price: event.price, key: `entry:${spec.id}`, entry: spec.id })
    }
    dropSent()
    line.applyOptions({ opacity: COMMITTING_OPACITY, body: t`提交中…`, bodyColor: null })
    const previous = currentLeg(leg, spec.id)
    const timer = setTimeout(dropSent, SENT_MAX_MS)
    sent.current = { line, leg, entry: spec.id, timer }
    void ports.attachLeg(spec, leg, event.price).then((result) => {
      if (result.ok) return setUndo({ leg, previous, key: `entry:${spec.id}`, entry: spec.id })
      if (sent.current?.line === line) {
        clearTimeout(sent.current.timer)
        sent.current = null
      }
      retract(line, spec.price)
    })
  }

  const onDrag = useEffectEvent((chart: ChartApi, spec: TradeLineSpec, event: PriceLineDragEvent) => {
    if (frozen) return
    if (spec.target.kind === 'order' && event.handle && spec.entry) return pullLeg(chart, spec, event)
    if (spec.target.kind === 'order') {
      const entry = entries.current.get(spec.id)
      // 拖着时标签条第二段换成「放在这个价会赚赔多少」，松手后换回数量
      if (event.phase === 'start') {
        if (entry?.line.options().tagShift) entry.line.applyOptions({ tagShift: 0 })
        if (spec.id === undoLine) setUndo(null)
        return stepPill(spec.id, { type: 'dragStart', price: event.price })
      }
      const hint = legMoveHint(spec, event.price, specs, protection)
      if (event.phase === 'move') {
        stepPill(spec.id, { type: 'dragMove', price: event.price })
        if (hint) {
          entry?.line.applyOptions({ body: hint, bodyColor: null, opacity: WRONG_SIDE_OPACITY })
          return
        }
        const shown = entry && spec.leg ? legPnlAt(ports, spec, event.price) : null
        if (entry && shown && hasPnl(shown)) {
          const { up, down } = palette(chart).look
          entry.line.applyOptions({ body: shown.text, bodyColor: shown.tone === 'up' ? up : down })
        } else if (spec.leg) entry?.line.applyOptions({ body: spec.body, bodyColor: null })
        return
      }
      if (event.phase === 'cancel' || hint) {
        entry?.line.applyOptions({ body: spec.body, bodyColor: null })
        return stepPill(spec.id, { type: 'dragCancel' })
      }
      stepPill(spec.id, { type: 'drop', price: event.price, confirm: ports.confirmMove(spec, event.price) })
      // 待定时止盈止损药丸留着拖到的价上的盈亏（下单面板的改单模式写同一个）；别的换回数量
      if (pillOf(spec.id).kind !== 'pending' || !spec.leg)
        entry?.line.applyOptions({ body: spec.body, bodyColor: null })
      return
    }
    // 持仓线：线不动，拖到哪一价画一条预览线，松手时设止盈或止损。
    // 从把手拖出的类型是定的。模拟盘从主线拖出时以现价为界，已盈利的仓位也能把止损放在盈利一侧。
    if (!protection || spec.price <= 0 || !spec.draggable) return dropGhost()
    const { held, last } = protection
    const handleLeg: ExitLegName | null =
      event.handle === 'tp' ? 'takeProfit' : event.handle === 'sl' ? 'stopLoss' : null
    const reference = protection.paper && last !== null && last > 0 ? last : spec.price
    const legAt = (price: number) => handleLeg ?? dragOutLeg(held, reference, price)
    const { up, down } = palette(chart).look
    if (event.phase === 'start') {
      dropGhost()
      ghost.current = chart.createPriceLine(
        legPreview(event.price, handleLeg ? exitLegName(handleLeg) : '', handleLeg === 'stopLoss' ? down : up),
      )
      return
    }
    if (event.phase === 'move') {
      const leg = legAt(event.price)
      const ok = leg === null || legSideOk(held, leg, event.price, last)
      const shown = ports.pnlAt(event.price)
      // 跟手：直接改价，不走动画；放在错的一边调淡、写原因
      ghost.current?.applyOptions({
        price: event.price,
        title: leg ? exitLegName(leg) : '',
        color: leg === 'stopLoss' ? down : up,
        opacity: ok ? 1 : WRONG_SIDE_OPACITY,
        body: !ok ? sideHint(leg!, held) : shown && hasPnl(shown) ? shown.text : '',
        bodyColor: !ok ? null : shown?.tone === 'down' ? down : shown?.tone === 'up' ? up : null,
      })
      return
    }
    const line = ghost.current
    ghost.current = null
    if (!line) return
    const leg = legAt(event.price)
    if (event.phase !== 'end' || leg === null || !legSideOk(held, leg, event.price, last)) {
      if (event.phase === 'end' && leg === null) ports.dropAtEntry(reference, event.price)
      return retract(line, spec.price)
    }
    // 超过确认门槛：留草稿，点「确认」才挂（草稿线画在同一价上，预览线直接摘，不跳）；没设门槛直接挂
    if (protection.confirm) {
      line.remove()
      return setDraft({ leg, price: event.price, key: protection.key })
    }
    dropSent()
    line.applyOptions({ opacity: COMMITTING_OPACITY, body: t`提交中…`, bodyColor: null })
    const previous = currentLeg(leg)
    const timer = setTimeout(dropSent, SENT_MAX_MS)
    sent.current = { line, leg, timer }
    const key = protection.key
    void ports.setLeg(leg, event.price).then((result) => {
      if (result.ok) return setUndo({ leg, previous, key })
      if (sent.current?.line === line) {
        clearTimeout(sent.current.timer)
        sent.current = null
      }
      retract(line, spec.price)
    })
  })

  // 草稿药丸：名字写「止盈 / 止损」，第二段写成交在那个价上的预计盈亏；能再拖着改价
  const draftBody = liveDraft ? legPnlAt(ports, draftEntry, liveDraft.price) : null
  const draftText = liveDraft
    ? `${exitLegName(liveDraft.leg)} ${draftBody && hasPnl(draftBody) ? draftBody.text : ''}`.trim()
    : ''
  const moveDraft = useEffectEvent((chart: ChartApi, line: PriceLine, event: PriceLineDragEvent) => {
    if (!liveDraft || (!protection && !draftEntry)) return
    const { up, down } = palette(chart).look
    if (event.phase === 'start') return
    const { leg } = liveDraft
    const entry = draftEntry?.entry
    const hint = entry
      ? !entrySideOk(entry, leg, event.price)
        ? entrySideHint(entry, leg)
        : null
      : protection && !legSideOk(protection.held, leg, event.price, protection.last)
        ? sideHint(leg, protection.held)
        : null
    if (event.phase === 'end' && !hint) return setDraft({ ...liveDraft, price: event.price })
    if (event.phase === 'move' && hint) {
      line.applyOptions({ opacity: WRONG_SIDE_OPACITY, body: hint, bodyColor: null })
      return
    }
    const shown = event.phase === 'move' ? legPnlAt(ports, draftEntry, event.price) : draftBody
    line.applyOptions({
      opacity: 1,
      body: shown && hasPnl(shown) ? shown.text : '',
      bodyColor: shown?.tone === 'down' ? down : shown?.tone === 'up' ? up : null,
    })
    if (event.phase !== 'move') line.glideTo(liveDraft.price)
  })
  const drawDraft = useEffectEvent((chart: ChartApi) => {
    if (!liveDraft) return null
    const { up, down } = palette(chart).look
    const line = chart.createPriceLine(
      draftPill({
        price: liveDraft.price,
        title: exitLegName(liveDraft.leg),
        color: liveDraft.leg === 'stopLoss' ? down : up,
        body: draftBody && hasPnl(draftBody) ? draftBody.text : '',
        bodyColor: draftBody?.tone === 'down' ? down : draftBody?.tone === 'up' ? up : null,
        step,
      }),
    )
    const stop = line.subscribeDrag((event) => moveDraft(chart, line, event))
    return { line, stop }
  })
  useEffect(() => {
    if (!api) return
    const drawn = drawDraft(api)
    return () => {
      drawn?.stop()
      drawn?.line.remove()
    }
  }, [api, liveDraft?.price, liveDraft?.leg, draftText])
  const revertPending = useEffectEvent(() => {
    for (const [id, state] of pills.current) if (state.kind === 'pending') stepPill(id, { type: 'revert' })
  })
  const hasDraft = liveDraft !== null || pending !== null
  const list = useRef<HTMLUListElement>(null)
  useEffect(() => {
    if (!hasDraft) return
    // Esc 只在这张图有焦点、且没被别处处理时丢草稿（图上的 Esc 先退读数、取消绘图与聚焦的交易，那些会 preventDefault）；
    // 别处的 Esc（关对话框、清搜索框、另一张图）不碰草稿。挂在 window 上是为了排在图的 React onKeyDown 之后。
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      const target = event.target as HTMLElement | null
      const chart = list.current?.closest('.kc-chart')
      if (!target || !chart?.contains(target)) return
      if (target.closest('input,textarea,select,[contenteditable],[role="menu"],[role="dialog"]')) return
      setDraft(null)
      revertPending()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [hasDraft])
  // 改单模式（TradingView 新版：拖了挂单，下单面板跟着进 edit mode）：止盈止损写拖到的价上的盈亏（跟药丸上一样），别的写数量
  const pendingSpec = pending ? specs.find((item) => item.id === pending.line) : undefined
  const pendingPnl = pending && pendingSpec?.leg ? legPnlAt(ports, pendingSpec, pending.price) : null
  // 改的是挂单：改单卡上带这张单挂着的止盈止损（能在卡上改、撤）
  const pendingEntry = pendingSpec?.entry
  const legPrice = (leg: ExitLegName) => {
    const line = pendingEntry && specs.find((item) => item.bracket?.entry === pendingEntry.orderId && item.leg === leg)
    return line ? priceText(line.price) : null
  }
  const edit =
    pending && pendingSpec
      ? {
          line: pending.line,
          title: pendingSpec.title,
          qty: pendingPnl && hasPnl(pendingPnl) ? pendingPnl.text : pendingSpec.body,
          from: priceText(pending.from),
          price: priceText(pending.price),
          ...(pendingEntry
            ? {
                order: pendingEntry.orderId,
                side: pendingEntry.side,
                legs: { takeProfit: legPrice('takeProfit'), stopLoss: legPrice('stopLoss') },
              }
            : {}),
        }
      : null
  const editKey = edit
    ? `${edit.line}|${edit.from}|${edit.price}|${edit.qty}|${edit.legs?.takeProfit}|${edit.legs?.stopLoss}`
    : ''
  const publishEdit = useEffectEvent(() => onEdit?.(edit))
  useEffect(() => {
    publishEdit()
  }, [editKey])
  const decide = useEffectEvent((line: string, confirm: boolean) => {
    if (pillOf(line).kind === 'pending') stepPill(line, { type: confirm ? 'confirm' : 'revert' })
  })
  const stepFromOutside = useEffectEvent((line: string, event: PillEvent) => stepPill(line, event))
  const draftFromOutside = useEffectEvent((leg: ExitLegName, price: number, entry?: string) => {
    if (entry) setDraft({ leg, price, key: `entry:${entry}`, entry })
    else if (protection) setDraft({ leg, price, key: protection.key })
  })
  const dragFromOutside = useEffectEvent((line: string, event: PriceLineDragEvent) => {
    const spec = specs.find((item) => item.id === line)
    if (api && spec) onDrag(api, spec, event)
  })
  const spread = useEffectEvent((chart: ChartApi) => {
    showOutside(arrangeLines(chart, entries.current, ticket.current).outside)
  })
  const ticketLines = useEffectEvent((next: TicketLines) => {
    ticket.current = next
    if (api) spread(api)
  })
  const fit = () => {
    if (!api) return
    const { range } = arrangeLines(api, entries.current, ticket.current)
    if (range) api.setVisiblePriceRange(range)
    // setVisiblePriceRange 不回发变化，主动按新范围重新排标签。
    showOutside(arrangeLines(api, entries.current, ticket.current).outside)
  }
  useImperativeHandle(
    ref,
    () => ({
      ticketLines: (next) => ticketLines(next),
      decide: (line, confirm) => decide(line, confirm),
      step: (line, event) => stepFromOutside(line, event),
      draft: (leg, price, entry) => draftFromOutside(leg, price, entry),
      drag: (line, event) => dragFromOutside(line, event),
    }),
    [],
  )

  useEffect(() => {
    if (!api) return
    const stopRange = api.subscribeVisiblePriceRange(() => spread(api))
    const stopSize = api.subscribePaneChanges(() => spread(api))
    return () => {
      stopRange()
      stopSize()
    }
  }, [api])

  const sync = useEffectEvent((chart: ChartApi) => {
    const { colors, look } = palette(chart)
    syncTradeLines(entries.current, specs, chart, colors, look, (spec, event) => onDrag(chart, spec, event))
    spread(chart)
    // 宿主那边这张单没了（成交、撤了）：它的改单状态作废
    for (const id of pills.current.keys()) {
      const entry = entries.current.get(id)
      if (!entry) setPill(id, IDLE)
      else paintPill(entry, pillOf(id))
    }
    for (const [id, entry] of entries.current) {
      if (pills.current.has(id) || entry.spec.target.kind !== 'order') continue
      const buttons = id === undoLine ? UNDO_BUTTONS : []
      if (entry.line.options().buttons.length !== buttons.length) entry.line.applyOptions({ buttons })
    }
    // 那一边的线画出来了：在途的预览线摘掉（同一个价，看上去是预览线「落定」成实线）
    if (sent.current && legLine(sent.current.leg, sent.current.entry)) dropSent()
  })
  useEffect(() => {
    if (api) sync(api)
  }, [api, lineSignature, pillTick, undoLine])

  /** 点在药丸的 ⟲ / ✓ 上：哪条线、哪颗钮。 */
  const pillButton = (hovered: string): { line: string; key: 'confirm' | 'revert' } | null => {
    for (const key of ['confirm', 'revert'] as const) {
      const suffix = `:${key}`
      if (!hovered.endsWith(suffix)) continue
      const line = hovered.slice(0, -suffix.length)
      if (pills.current.has(line)) return { line, key }
    }
    return null
  }
  const click = useEffectEvent((hovered: string) => {
    if (hovered === `${DRAFT_LINE}${REVERT_SUFFIX}`) return setDraft(null)
    if (hovered === `${DRAFT_LINE}${CONFIRM_SUFFIX}`) {
      // 确认过的不再给撤销（跟委托药丸待定后确认一样）
      if (liveDraft) void sendLeg(liveDraft.leg, liveDraft.price, liveDraft.entry)
      return setDraft(null)
    }
    if (undoLine && hovered === `${undoLine}${REVERT_SUFFIX}`) {
      if (liveUndo)
        void sendLeg(liveUndo.leg, liveUndo.previous === null ? null : Number(liveUndo.previous), liveUndo.entry)
      return setUndo(null)
    }
    const pill = pillButton(hovered)
    if (pill) return stepPill(pill.line, { type: pill.key === 'confirm' ? 'confirm' : 'revert' })
    ports.click(hovered)
  })
  useEffect(() => {
    if (!api) return
    return api.subscribeClick((event) => {
      const hovered = event.hovered
      if (
        hovered &&
        [CLOSE_SUFFIX, REVERSE_SUFFIX, TAG_SUFFIX, CONFIRM_SUFFIX, REVERT_SUFFIX].some((suffix) =>
          hovered.endsWith(suffix),
        )
      )
        click(hovered)
    })
  }, [api])

  // 拆掉时线也摘掉：图还在、只是这个组件重挂（开发时热更新、换布局）时，旧线不能留在图上成了点不动的影子；
  // 图本身拆了，摘线只是从一张没人画的列表里删。
  useEffect(
    () => () => {
      for (const entry of entries.current.values()) {
        entry.stop()
        entry.line.remove()
      }
      entries.current.clear()
      ghost.current?.remove()
      ghost.current = null
      if (sent.current) {
        clearTimeout(sent.current.timer)
        sent.current.line.remove()
      }
      sent.current = null
      for (const timer of pillTimers.current.values()) clearTimeout(timer)
      pillTimers.current.clear()
      pills.current.clear()
      setPending(null)
    },
    [api],
  )
  const onEditOff = useEffectEvent(() => onEdit?.(null))
  useEffect(() => () => onEditOff(), [])
  // 线是画在画布上的，读屏和测试看不到：同一份文字再放一份在页面里（视觉上隐藏）。
  return (
    <>
      {outside > 0 && (
        <Button
          size="sm"
          className="kc-trade-fit"
          onClick={fit}
          title={t`缩放价格轴以显示全部交易线，双击价格轴恢复自动缩放`}
        >
          {t`定位图外交易线（${outside}）`}
        </Button>
      )}
      {specs.length > 0 && (
        <ul ref={list} className="kc-visually-hidden" aria-label={t`图上的交易线`}>
          {specs.map((item) => (
            <li key={item.id}>
              {item.title} {item.body}
            </li>
          ))}
          {liveDraft && <li key="draft">{t`草稿：${draftText}（点草稿上的 ✓ 才挂单、⟲ 放弃）`}</li>}
          {edit && (
            <li key="edit">{t`改单待确认：${edit.title} ${edit.from} → ${edit.price}（点线上的 ✓ 确认、⟲ 放回）`}</li>
          )}
        </ul>
      )}
    </>
  )
}

/** 放在最新价错的一边：再淡一些，松手不会发单。 */
const WRONG_SIDE_OPACITY = 0.5
/** 预览线滑回去要多久摘掉：跟图表包价格线 glideTo 的弹簧（约 250ms 走完）一致，多留一点。 */
const RETRACT_MS = 300
/** 已发出的预览线最多等多久那一边的线（服务回话后镜像一般一两百毫秒就到，这里是兜底）。 */
const SENT_MAX_MS = 2000
