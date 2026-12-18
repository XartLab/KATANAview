// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { ChartApi, PriceLine, PriceLineDragEvent } from '@katanaview/chart'
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { dec, type ExitLegName, type Order, type Trade, type Trip } from '@katanaview/ledger'
import type { PanelContext } from '../kit/types'
import { useReplay } from '../../connections/data-sources'
import { replayFollows } from '../../connections/replay'
import { readAccounts, readPositions, readSpecs } from '../ledger-tables/ledger-view'
import { useInstrumentPlaces, useLedgerRead, usePrices } from '../ledger-tables/use-ledger'
import { useRescaled } from './adjust-mode'
import { clearFocusedTrip, useFocusedTrip } from './focused-trip'
import { token } from './css-token'
import { closeLine, dropProtection, legSideOk, moveLine, setLeg, sideHint, type TradeScope } from './trade-actions'
import { traceFillMarker } from './trade-menu'
import { needsConfirm, notionalOf } from '../kit/confirm-rule'
import { requestPositionAction } from '../kit/position-action'
import { noteResult } from '../kit/trade-note'
import { useTradeScope } from './use-trade-scope'
import { hasPnl, isPnlUnit, nextPnlUnit } from './position-pnl'
import { pnlAt, positionInput, readOnlyLineId, readOnlyRows } from './position-lines'
import { draftPill, pinTradeLines, syncTradeLines, UNDO_BUTTONS, type TradeLineEntry } from './trade-lines'
import { COMMITTING_OPACITY, IDLE, pillLook, pillStep, UNDO_MS, type PillEvent, type PillState } from './pill-state'
import {
  ALL_ACCOUNTS,
  CLOSE_SUFFIX,
  CONFIRM_SUFFIX,
  DRAFT_LINE,
  exitLegName,
  idleOrders,
  idleTradePlan,
  dragOutLeg,
  parseTradeLine,
  POSITION_LINE,
  planFillMarkers,
  priceText,
  planTradeLinks,
  planTradeLines,
  positionLine,
  REVERSE_SUFFIX,
  REVERT_SUFFIX,
  TAG_SUFFIX,
  type PositionLook,
  type TradeLineSpec,
} from './trade-overlay'

// 图上的交易（#253，照 TradingView Replay Trading）：这张图正在回放交易的品种上，画委托线、持仓线（标签条里写数量与浮动盈亏）、
// 止盈止损线和成交箭头。拖委托线改价、点 ✕ 撤单 / 平仓、从持仓线上往外拖出止盈止损，都经 Execution Gateway；画只走图表包的
// 价格线与成交箭头（可画层）。不在回放交易里时（#716），这个品种上台账各账户的持仓、挂单画成只读线（不能拖、不能 ✕），成交画成交箭头。
// 止盈止损把手（照 TradingView 新版，2026-12-18）：按住持仓标签条上的 TP / SL 往外拖，预览线 1:1 跟手、吸附到最小价位、写预计盈亏；
// 放在最新价错的一边预览线变淡、写原因，松手弹回去不发单；发出去等回答时预览线半透明写「提交中」，成了等台账里的线接上再摘，
// 没成沿弹簧滑回标签条再摘；超过确认门槛的留一颗草稿药丸（⟲ 放弃、✓ 确认），没超过的直接改、那一边的药丸上留几秒 ⟲ 撤销，
// 跟委托药丸拖改价同一套样子与门槛。
// 委托药丸（照 TradingView 2026-12 版，状态在 pill-state.ts）：拖到新价松手，按确认门槛要确认的进待定（⟲ 放回、✓ 确认，同组的下单面板跟着进改单模式），
// 不要确认的直接改、留几秒 ⟲ 撤销；在途半透明，没成沿弹簧滑回原价。开着下单面板时，它正在填的那张单画成一颗草稿药丸（联动通道 orderDraft），
// 拖它改面板里的价，从它上下的 TP / SL 小块拖出止盈止损。

export function TradeOverlay({ api, ctx, symbol }: { api: ChartApi | null; ctx: PanelContext; symbol: string }) {
  const { t } = useLingui()
  const { host, trading, scope } = useTradeScope(ctx)
  const chartId = ctx.instance.id
  const replay = useReplay()
  const following = replayFollows(replay, chartId)
  const accounts = useLedgerRead(readAccounts)
  const allSpecs = useLedgerRead(readSpecs)
  const positionRows = useLedgerRead(readPositions)
  const instrumentSpec = allSpecs.get(symbol)
  const places = useInstrumentPlaces()(symbol)
  const settings = ctx.settings
  const positionUnit = isPnlUnit(settings.positionPnl) ? settings.positionPnl : 'money'
  const bracketUnit = isPnlUnit(settings.bracketPnl) ? settings.bracketPnl : 'money'
  const positionAccount = typeof settings.positionAccount === 'string' ? settings.positionAccount : 'auto'

  // 平时画只读的持仓（实时价）；回放中只画回放账户的（回放时刻的价）
  const readOnly = scope || following ? [] : readOnlyRows(accounts, positionRows, symbol, positionAccount)
  const instruments = useMemo(() => (readOnly.length > 0 ? [symbol] : []), [readOnly.length, symbol])
  const livePrices = usePrices(instruments)

  // 能下单的交易所账户（#1700）：它们的挂单线能拖、能 ✕，持仓线能点 ✕ 平仓、⇅ 反手
  const tradable = new Set(
    accounts.filter((a) => a.source !== 'replay' && host.execution.tradable(a)).map((account) => account.id),
  )
  const orders = scope ? (host.ledger.queryAll({ kind: 'orders', account: scope.accountId }) as Order[]) : []
  const trades = scope ? (host.ledger.queryAll({ kind: 'trades', account: scope.accountId }) as Trade[]) : []
  const heldRow = scope
    ? (positionRows.find(
        (row) => row.accountId === scope.accountId && row.instrument === symbol && !dec(row.qty).isZero(),
      ) ?? null)
    : null
  // 平时（不在回放）能下单的账户的持仓线：✕ 平仓、⇅ 反手用它的账户
  const liveRow = scope ? null : (readOnly.find((row) => tradable.has(row.accountId)) ?? null)
  // 能给已有持仓挂止盈止损的：回放账户（scope）与本机模拟盘；交易所账户不能（#1700）。以前平时的持仓线一律不能拖出，模拟盘也被挡了
  const paperRow =
    liveRow && accounts.find((item) => item.id === liveRow.accountId)?.source === 'paper' ? liveRow : null
  const protectScope: TradeScope | null =
    scope ?? (paperRow ? { accountId: paperRow.accountId, instrument: symbol } : null)
  const protectRow = scope ? heldRow : paperRow
  // 拖出来的止盈止损草稿（#1732 F6，照 2026-10-17 TradingView Paper Trading 实测：拖 TP / SL 先出预览线与预计盈亏，持仓线上 Discard / Confirm，
  // 确认前不生效）：仓位超过确认门槛时松手留一颗草稿药丸，点它的 ✓ 才经网关挂单，⟲ 或 Esc 丢掉；没设门槛松手直接生效。
  // 草稿只认起草时的账户与品种，换了品种、仓位没了就作废。
  const [draft, setDraft] = useState<{ leg: ExitLegName; price: number; account: string; symbol: string } | null>(null)
  // 刚改过的止盈止损（撤销用）：previous 是改之前的价，null 是原来没有那一边
  const [undo, setUndo] = useState<{
    leg: ExitLegName
    previous: string | null
    account: string
    symbol: string
  } | null>(null)
  const liveUndo =
    undo && protectScope && protectRow && undo.account === protectScope.accountId && undo.symbol === symbol
      ? undo
      : null
  const undoKey = liveUndo ? `${liveUndo.leg}:${liveUndo.previous}` : ''
  useEffect(() => {
    if (!undoKey) return
    const timer = setTimeout(() => setUndo(null), UNDO_MS)
    return () => clearTimeout(timer)
  }, [undoKey])
  const liveDraft =
    draft && protectScope && protectRow && draft.account === protectScope.accountId && draft.symbol === symbol
      ? draft
      : null
  // 成交标记（照 TradingView 的 Trading → Executions / Execution labels，2026-10-23 读自 docs/parity/tradingview.md 设置第 47、48 行）：
  // 回放交易的这张图画回放账户的成交；平时画台账里各账户在这个品种上的成交和只读委托线（idleTradePlan，#716），只经 ledger.queryAll 读。
  const showFills = settings.showExecutions !== false
  const labels = settings.showExecutionLabels !== false
  const idle = scope
    ? null
    : idleTradePlan({
        accounts,
        orders: idleOrders(host.ledger, symbol),
        trades: showFills ? (host.ledger.queryAll({ kind: 'trades', instrument: symbol, limit: 5000 }) as Trade[]) : [],
        trips: showFills ? (host.ledger.queryAll({ kind: 'trips', instrument: symbol }) as Trip[]) : [],
        instrument: symbol,
        account: typeof settings.tradesAccount === 'string' ? settings.tradesAccount : ALL_ACCOUNTS,
        showFills,
        labels,
        withOrders: !following,
        qtyPlaces: places.qty,
        editable: tradable,
      })
  // 仓位线的显隐与外观（设置 › 交易，#1732 F5）：隐藏时不画仓位线，止盈止损与挂单线照画
  const showPosition =
    settings.positionVisible === 'hide'
      ? false
      : settings.positionVisible === 'panel'
        ? settings.showTradingPanel === true
        : true
  const color = (key: string) => (typeof settings[key] === 'string' && settings[key] !== '' ? settings[key] : undefined)
  const offset = Number(settings.positionOffset)
  const look: PositionLook = {
    line: color('positionColor'),
    background: color('positionBackground'),
    up: color('positionUp'),
    down: color('positionDown'),
    offset: Number.isFinite(offset) && offset > 0 ? offset : 0,
    clickable: true,
  }
  const options = { reverseButton: settings.reverseButton !== false, qtyPlaces: places.qty, look }
  // 后复权时图上的坐标不是成交价：委托线、持仓线都不能拖（拖到的价差着一个复权因子，#460 审查）
  const rescaled = useRescaled(ctx)
  // 平时：只读持仓线在前，只读委托线压在上面
  const planned: TradeLineSpec[] = scope
    ? planTradeLines(
        orders,
        showPosition ? heldRow && positionInput(heldRow, positionUnit, instrumentSpec, trading.last) : null,
        symbol,
        {
          ...options,
          badge: accounts.find((item) => item.id === scope.accountId)?.source === 'paper' ? t`模拟` : undefined,
          // 止盈止损线上写成交在那个价上的盈亏
          project: heldRow ? (price) => pnlAt(bracketUnit, heldRow, instrumentSpec, String(price)) : undefined,
          draft: liveDraft !== null,
        },
      )
    : [
        ...(showPosition ? readOnly : []).flatMap((row) => {
          const line = positionLine(positionInput(row, positionUnit, instrumentSpec, livePrices.get(symbol) ?? null), {
            id: tradable.has(row.accountId) ? POSITION_LINE : readOnlyLineId(row),
            editable: tradable.has(row.accountId),
            dragOut: row === paperRow,
            draft: row === paperRow && liveDraft !== null,
            hasTakeProfit: idle?.lines.some((line) => line.protection && line.leg === 'takeProfit') ?? false,
            hasStopLoss: idle?.lines.some((line) => line.protection && line.leg === 'stopLoss') ?? false,
            reverseButton: options.reverseButton,
            qtyPlaces: places.qty,
            look,
            badge: accounts.find((item) => item.id === row.accountId)?.source === 'paper' ? t`模拟` : undefined,
          })
          return line ? [line] : []
        }),
        ...(idle?.lines ?? []),
      ]
  const tick = Number(instrumentSpec?.tickSize)
  const step = Number.isFinite(tick) && tick > 0 ? tick : undefined
  const specs = pinTradeLines(planned, rescaled).map((item) => (step === undefined ? item : { ...item, step }))
  const undoLine = liveUndo
    ? (specs.find((item) => item.protection && item.leg === liveUndo.leg && item.interactive)?.id ?? null)
    : null
  const liveScope: TradeScope | null = liveRow ? { accountId: liveRow.accountId, instrument: symbol } : null
  // 作用与连线从 Trip 来（台账的分笔）：回放图只看回放账户的
  const tripList = idle
    ? idle.trips
    : showFills && scope
      ? (host.ledger.queryAll({ kind: 'trips', instrument: symbol, account: scope.accountId }) as Trip[])
      : []
  const markers = idle ? idle.markers : showFills ? planFillMarkers(trades, symbol, places.qty, labels, tripList) : []
  // 聚焦的那一笔（日志「在图上看」，见 focused-trip.ts）：只在这张图还是那个品种时有效；换了品种就清
  const focusedTrip = useFocusedTrip(chartId)
  const focus = focusedTrip?.symbol === symbol ? focusedTrip.trip : null
  useEffect(() => {
    if (focusedTrip && focusedTrip.symbol !== symbol) clearFocusedTrip(chartId)
  }, [chartId, focusedTrip, symbol])
  const links = planTradeLinks(tripList, symbol, { trip: focus, spec: instrumentSpec, qtyPlaces: places.qty })
  const lineSignature = specs
    .map((item) =>
      [
        item.id,
        item.price,
        item.title,
        item.body,
        item.bodyTone,
        item.chips.map((chip) => `${chip.key}${chip.draggable ? '*' : ''}`).join(','),
        item.step ?? '',
        item.interactive,
        item.draggable,
        JSON.stringify(item.look ?? null),
      ].join('|'),
    )
    .join(';')
  // 同一张委托的几笔成交并成一个箭头（id 是第一笔的）：后面的笔成交了，数量与均价变，文字要跟着换，所以签名里带上它们
  const markerSignature = markers
    .map((marker) => `${marker.id}:${marker.side}:${marker.price}:${marker.text}`)
    .join(',')
  const linkSignature = links
    .map(
      (link) =>
        `${link.id}:${link.fromTime}:${link.fromPrice}:${link.toTime}:${link.toPrice}:${link.profit}:${link.focus?.title ?? ''}:${link.focus?.exit ?? ''}:${link.focus?.body ?? ''}`,
    )
    .join(',')
  const entries = useRef(new Map<string, TradeLineEntry>())
  const ghost = useRef<PriceLine | null>(null)
  /** 已经发出去的把手预览线：等台账里那一边的线画出来再摘（不闪一下空），等太久也摘。 */
  const sent = useRef<{ line: PriceLine; leg: ExitLegName; timer: ReturnType<typeof setTimeout> } | null>(null)
  /** 每颗委托药丸的状态（没有的是空闲）；pending 是在待定的那一颗（渲染用的镜像），pillTick 让线的字跟台账再对一次。 */
  const pills = useRef(new Map<string, PillState>())
  const pillTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const [pending, setPending] = useState<{ line: string; from: number; price: number } | null>(null)
  const [pillTick, setPillTick] = useState(0)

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
    // 松开了（放回、改成、没成）：标签条的字跟台账再对一次（待定时写的是拖到的价上的盈亏）
    if (!pillLook(next).hold) setPillTick((tick) => tick + 1)
  }
  const paintPill = (entry: TradeLineEntry, state: PillState) => {
    const look = pillLook(state)
    entry.hold = look.hold
    entry.line.applyOptions({ buttons: look.buttons, tagDashed: look.dashed, opacity: look.opacity })
    const target = look.price ?? entry.spec.price
    if (entry.dragging) return
    // 放回、没成：沿弹簧滑回去；待定、提交中按住拖到的价
    if (look.glide || look.price === null) {
      if (entry.line.options().price !== target) entry.line.glideTo(target)
    } else if (entry.line.options().price !== target) entry.line.applyOptions({ price: target })
  }
  const stepPill = (id: string, event: PillEvent) => {
    const next = pillStep(pillOf(id), event)
    setPill(id, next)
    if (next.kind === 'committing') commitPill(id)
  }
  /** 把待定 / 不用确认的改价发出去：经网关改单，回答到了进下一个状态。 */
  const commitPill = (id: string) => {
    const state = pillOf(id)
    const spec = entries.current.get(id)?.spec
    if (state.kind !== 'committing' || !spec) return
    const actor = scope ?? liveScope ?? { accountId: '', instrument: symbol }
    void moveLine(host.execution, actor, spec, state.price).then((result) => {
      void noteResult(chartId, Promise.resolve(result))
      stepPill(id, { type: 'result', ok: result.ok })
    })
  }
  const currentLeg = (leg: ExitLegName): string | null => {
    const line = specs.find((item) => item.protection && item.leg === leg)
    return line ? priceText(line.price) : null
  }

  const onDrag = useEffectEvent((chart: ChartApi, spec: TradeLineSpec, event: PriceLineDragEvent) => {
    if (rescaled) return
    if (spec.target.kind === 'order') {
      const entry = entries.current.get(spec.id)
      // 拖着时标签条第二段换成「放在这个价会赚赔多少」（照仓位的盈亏单位），松手后换回数量
      const held = heldRow ?? liveRow
      if (event.phase === 'start') {
        if (spec.id === undoLine) setUndo(null)
        return stepPill(spec.id, { type: 'dragStart', price: event.price })
      }
      if (event.phase === 'move') {
        stepPill(spec.id, { type: 'dragMove', price: event.price })
        const shown = held && entry ? pnlAt(bracketUnit, held, instrumentSpec, String(event.price)) : null
        if (entry && shown && hasPnl(shown)) {
          const { up, down } = palette(chart).look
          entry.line.applyOptions({ body: shown.text, bodyColor: shown.tone === 'up' ? up : down })
        }
        return
      }
      if (event.phase === 'cancel') {
        entry?.line.applyOptions({ body: spec.body, bodyColor: null })
        return stepPill(spec.id, { type: 'dragCancel' })
      }
      const actor = scope ?? liveScope ?? { accountId: '', instrument: symbol }
      const order = (host.ledger.queryAll({ kind: 'orders', account: actor.accountId }) as Order[]).find(
        (item) => spec.target.kind === 'order' && item.id === spec.target.orderId,
      )
      const rest = order ? dec(order.qty).minus(dec(order.filledQty)).toFixed() : null
      stepPill(spec.id, {
        type: 'drop',
        price: event.price,
        confirm: needsConfirm(host, notionalOf(rest, event.price)),
      })
      // 待定时止盈止损药丸留着拖到的价上的盈亏（下单面板的改单模式写同一个）；别的换回数量
      if (pillOf(spec.id).kind !== 'pending' || !spec.leg)
        entry?.line.applyOptions({ body: spec.body, bodyColor: null })
      return
    }
    // 持仓线：线不动，拖到哪一价画一条预览线，松手时设止盈或止损（回放账户、本机模拟盘；交易所账户的持仓线不能拖出）。
    // 从 TP / SL 把手拖出来的那一边是定的（event.handle）；从线上拖出来的按落在均价哪一边定。
    if (!protectScope || !protectRow) return
    const actor = protectScope
    const held = protectRow.qty
    if (held === undefined || spec.price <= 0) return
    const handleLeg: ExitLegName | null =
      event.handle === 'tp' ? 'takeProfit' : event.handle === 'sl' ? 'stopLoss' : null
    const legAt = (price: number) => handleLeg ?? dragOutLeg(held, spec.price, price)
    const last = trading.last === null ? null : Number(trading.last)
    const { up, down } = palette(chart).look
    if (event.phase === 'start') {
      dropGhost()
      // 标签条贴右、跟持仓标签条对齐：从把手上拉出来的就是这块，只是竖着挪了（空间上连得上）
      ghost.current = chart.createPriceLine({
        price: event.price,
        color: handleLeg === 'stopLoss' ? down : up,
        lineStyle: 'dashed',
        title: handleLeg ? exitLegName(handleLeg) : '',
        tag: true,
        tagAlign: 'right',
        tagOffset: look.offset ?? 0,
      })
      return
    }
    if (event.phase === 'move') {
      const leg = legAt(event.price)
      const ok = leg === null || legSideOk(held, leg, event.price, last)
      const shown = pnlAt(bracketUnit, protectRow, instrumentSpec, String(event.price))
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
      if (event.phase === 'end' && leg === null)
        void noteResult(chartId, dropProtection(host.execution, actor, held, spec.price, event.price))
      return retract(line, spec.price)
    }
    // 仓位名义价值超过确认门槛：留草稿，点「确认」才挂（草稿线画在同一价上，预览线直接摘，不跳）；没设门槛直接挂
    if (needsConfirm(host, notionalOf(held, last ?? spec.price))) {
      line.remove()
      return setDraft({ leg, price: event.price, account: actor.accountId, symbol })
    }
    dropSent()
    line.applyOptions({ opacity: COMMITTING_OPACITY, body: t`提交中…`, bodyColor: null })
    const previous = currentLeg(leg)
    const timer = setTimeout(dropSent, SENT_MAX_MS)
    sent.current = { line, leg, timer }
    void setLeg(host.execution, actor, leg, event.price).then((result) => {
      void noteResult(chartId, Promise.resolve(result))
      if (result.ok) return setUndo({ leg, previous, account: actor.accountId, symbol })
      if (sent.current?.line === line) {
        clearTimeout(sent.current.timer)
        sent.current = null
      }
      retract(line, spec.price)
    })
  })

  // 草稿药丸：名字写「止盈 / 止损」，第二段写成交在那个价上的预计盈亏（照止盈止损线的单位）；能再拖着改价
  const draftBody =
    liveDraft && protectRow ? pnlAt(bracketUnit, protectRow, instrumentSpec, String(liveDraft.price)) : null
  const draftText = liveDraft
    ? `${exitLegName(liveDraft.leg)} ${draftBody && hasPnl(draftBody) ? draftBody.text : ''}`.trim()
    : ''
  const moveDraft = useEffectEvent((chart: ChartApi, line: PriceLine, event: PriceLineDragEvent) => {
    if (!liveDraft || !protectRow?.qty) return
    const { up, down } = palette(chart).look
    const showPnl = (price: number) => {
      const shown = pnlAt(bracketUnit, protectRow, instrumentSpec, String(price))
      if (shown && hasPnl(shown)) line.applyOptions({ body: shown.text, bodyColor: shown.tone === 'down' ? down : up })
    }
    if (event.phase === 'start') return
    if (event.phase === 'move') return showPnl(event.price)
    const last = trading.last === null ? null : Number(trading.last)
    if (event.phase === 'end' && legSideOk(protectRow.qty, liveDraft.leg, event.price, last))
      return setDraft({ ...liveDraft, price: event.price })
    showPnl(liveDraft.price)
    line.glideTo(liveDraft.price)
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
        step: step ?? 0,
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
  // 改单模式（TradingView 新版：拖了挂单，下单面板跟着进 edit mode）：有一颗药丸在待定，同组的下单面板写「改单 … 确认 / 放弃」；
  // 止盈止损写拖到的价上的盈亏（跟药丸上一样），别的写数量
  const pendingSpec = pending ? specs.find((item) => item.id === pending.line) : undefined
  const pendingHeld = protectRow ?? heldRow ?? liveRow
  const pendingPnl =
    pending && pendingSpec?.leg && pendingHeld
      ? pnlAt(bracketUnit, pendingHeld, instrumentSpec, String(pending.price))
      : null
  const edit =
    pending && pendingSpec
      ? {
          line: pending.line,
          title: pendingSpec.title,
          qty: pendingPnl && hasPnl(pendingPnl) ? pendingPnl.text : pendingSpec.body,
          from: priceText(pending.from),
          price: priceText(pending.price),
        }
      : null
  const editKey = edit ? `${edit.line}|${edit.from}|${edit.price}|${edit.qty}` : ''
  const publishEdit = useEffectEvent(() => host.link.publish(chartId, { type: 'orderEdit', symbol, edit }))
  useEffect(() => {
    publishEdit()
  }, [editKey, symbol])
  useEffect(() => () => host.link.publish(chartId, { type: 'orderEdit', symbol, edit: null }), [host, chartId, symbol])
  const decide = useEffectEvent((line: string, confirm: boolean) => {
    if (pillOf(line).kind === 'pending') stepPill(line, { type: confirm ? 'confirm' : 'revert' })
  })
  useEffect(
    () =>
      host.link.subscribe(chartId, (message) => {
        if (message.type === 'orderEditDecide') decide(message.line, message.confirm)
      }),
    [host, chartId],
  )
  const sync = useEffectEvent((chart: ChartApi) => {
    const { colors, look } = palette(chart)
    syncTradeLines(entries.current, specs, chart, colors, look, (spec, event) => onDrag(chart, spec, event))
    // 台账里这张单没了（成交、撤了）：它的改单状态作废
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
    // 台账里那一边的线画出来了：在途的预览线摘掉（同一个价，看上去是预览线「落定」成实线）
    if (sent.current && specs.some((item) => item.protection && item.leg === sent.current!.leg)) dropSent()
  })
  useEffect(() => {
    if (api) sync(api)
  }, [api, lineSignature, pillTick, undoLine])

  const drawFills = useEffectEvent((chart: ChartApi) => chart.setFillMarkers(markers))
  useEffect(() => {
    if (api) drawFills(api)
  }, [api, markerSignature])
  const drawLinks = useEffectEvent((chart: ChartApi) => chart.setTradeLinks(links))
  useEffect(() => {
    if (api) drawLinks(api)
  }, [api, linkSignature])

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
  const click = useEffectEvent((hovered: string | null) => {
    // 点仓位标签：盈亏单位在 金额 → 跳数 → 百分比 → 隐藏 之间循环（照 ATAS 点 PnL 切换，#1732 F5），改的是设置「仓位盈亏显示」
    if (hovered?.endsWith(TAG_SUFFIX))
      return ctx.dispatch({ type: 'set', key: 'positionPnl', value: nextPnlUnit(positionUnit) })
    if (hovered === `${DRAFT_LINE}${REVERT_SUFFIX}`) return setDraft(null)
    if (hovered === `${DRAFT_LINE}${CONFIRM_SUFFIX}`) {
      // 确认过的不再给撤销（跟委托药丸待定后确认一样）
      if (liveDraft && protectScope)
        void noteResult(chartId, setLeg(host.execution, protectScope, liveDraft.leg, liveDraft.price))
      return setDraft(null)
    }
    if (undoLine && hovered === `${undoLine}${REVERT_SUFFIX}`) {
      if (liveUndo && protectScope) {
        const { leg, previous } = liveUndo
        void noteResult(chartId, setLeg(host.execution, protectScope, leg, previous === null ? null : Number(previous)))
      }
      return setUndo(null)
    }
    const pill = hovered ? pillButton(hovered) : null
    if (pill) return stepPill(pill.line, { type: pill.key === 'confirm' ? 'confirm' : 'revert' })
    const hit = parseTradeLine(hovered)
    if (!hit) return
    const actor = scope ?? liveScope
    // 撤一张委托只要委托号，不要账户（交易所账户没有持仓时 liveScope 是空的）
    if (hit.close && hit.target.kind === 'order')
      void noteResult(chartId, closeLine(host.execution, actor ?? { accountId: '', instrument: symbol }, hit.target))
    else if (!actor) return
    else if (hit.reverse) requestPositionAction(host, ctx, actor, 'reverse')
    else if (hit.close && hit.target.kind === 'position') requestPositionAction(host, ctx, actor, 'close')
  })
  const traceMarker = useEffectEvent((hovered: string | null) => traceFillMarker(host, ctx, hovered))
  useEffect(() => {
    if (!api) return
    return api.subscribeClick((event) => {
      const hovered = event.hovered
      if (traceMarker(hovered)) return
      if (
        [CLOSE_SUFFIX, REVERSE_SUFFIX, TAG_SUFFIX, CONFIRM_SUFFIX, REVERT_SUFFIX].some((suffix) =>
          hovered?.endsWith(suffix),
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
  // 线是画在画布上的，读屏和测试看不到：同一份文字再放一份在页面里（视觉上隐藏）。
  return specs.length > 0 ? (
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
  ) : null
}

/** 放在最新价错的一边：再淡一些，松手不会发单。 */
const WRONG_SIDE_OPACITY = 0.5
/** 预览线滑回去要多久摘掉：跟图表包价格线 glideTo 的弹簧（约 250ms 走完）一致，多留一点。 */
const RETRACT_MS = 300
/** 已发出的预览线最多等多久台账里的线（服务回话后镜像一般一两百毫秒就到，这里是兜底）。 */
const SENT_MAX_MS = 2000
