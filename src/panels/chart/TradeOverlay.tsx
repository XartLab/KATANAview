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
import { confirmThen, needsConfirm, notionalOf } from '../kit/confirm-rule'
import { requestPositionAction } from '../kit/position-action'
import { noteResult } from '../kit/trade-note'
import { useTradeScope } from './use-trade-scope'
import { hasPnl, isPnlUnit, nextPnlUnit } from './position-pnl'
import { pnlAt, positionInput, readOnlyLineId, readOnlyRows } from './position-lines'
import { pinTradeLines, syncTradeLines, type TradeLineEntry } from './trade-lines'
import {
  ALL_ACCOUNTS,
  CLOSE_SUFFIX,
  CONFIRM_SUFFIX,
  DISCARD_SUFFIX,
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
  TAG_SUFFIX,
  UNDO_SUFFIX,
  type PositionLook,
  type TradeLineSpec,
} from './trade-overlay'

// 图上的交易（#253，照 TradingView Replay Trading）：这张图正在回放交易的品种上，画委托线、持仓线（标签条里写数量与浮动盈亏）、
// 止盈止损线和成交箭头。拖委托线改价、点 ✕ 撤单 / 平仓、从持仓线上往外拖出止盈止损，都经 Execution Gateway；画只走图表包的
// 价格线与成交箭头（可画层）。不在回放交易里时（#716），这个品种上台账各账户的持仓、挂单画成只读线（不能拖、不能 ✕），成交画成交箭头。
// 止盈止损把手（照 TradingView 新版，2026-12-18）：按住持仓标签条上的 TP / SL 往外拖，预览线 1:1 跟手、吸附到最小价位、写预计盈亏；
// 放在最新价错的一边预览线变淡、写原因，松手弹回去不发单；发出去等回答时预览线半透明写「提交中」，成了等台账里的线接上再摘，
// 没成沿弹簧滑回标签条再摘；改成了标签条上多一块「撤销」，几秒内点它放回原来的价。拖已有的委托 / 止盈止损线改价同样：在途半透明、没成滑回去。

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
  // 确认前不生效）：仓位超过确认门槛时松手留一条草稿线，点持仓线上的「确认」才经网关挂单，「放弃」或 Esc 丢掉；没设门槛松手直接生效。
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
          undo: liveUndo !== null && liveDraft === null,
        },
      )
    : [
        ...(showPosition ? readOnly : []).flatMap((row) => {
          const line = positionLine(positionInput(row, positionUnit, instrumentSpec, livePrices.get(symbol) ?? null), {
            id: tradable.has(row.accountId) ? POSITION_LINE : readOnlyLineId(row),
            editable: tradable.has(row.accountId),
            dragOut: row === paperRow,
            draft: row === paperRow && liveDraft !== null,
            undo: row === paperRow && liveUndo !== null && liveDraft === null,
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
      if (event.phase === 'move' && held && entry) {
        const shown = pnlAt(bracketUnit, held, instrumentSpec, String(event.price))
        if (hasPnl(shown)) {
          const { up, down } = palette(chart).look
          entry.line.applyOptions({ body: shown.text, bodyColor: shown.tone === 'up' ? up : down })
        }
        return
      }
      if (event.phase !== 'end') return
      entry?.line.applyOptions({ body: spec.body })
      if (event.price === spec.price) return
      // 命令发给服务，等回答：在途半透明；没改成线沿弹簧滑回台账里的价（成功的话镜像里的委托一变，线自己会对上）
      const actor = scope ?? liveScope ?? { accountId: '', instrument: symbol }
      entry?.line.applyOptions({ opacity: PENDING_OPACITY })
      const before = spec.protection && spec.leg ? { leg: spec.leg, previous: priceText(spec.price) } : null
      const target = spec.target
      const order = (host.ledger.queryAll({ kind: 'orders', account: actor.accountId }) as Order[]).find(
        (item) => item.id === target.orderId,
      )
      const rest = order ? dec(order.qty).minus(dec(order.filledQty)).toFixed() : null
      const back = () => {
        const line = entries.current.get(spec.id)?.line
        line?.applyOptions({ opacity: 1 })
        line?.glideTo(spec.price)
      }
      confirmThen(host, ctx, notionalOf(rest, event.price), {
        side: order?.side ?? 'buy',
        title: t`确认改价`,
        lines: [t`${spec.title} ${spec.body}`, t`${priceText(spec.price)} → ${priceText(event.price)}`],
        cancel: back,
        run: () =>
          void moveLine(host.execution, actor, spec, event.price).then((result) => {
            void noteResult(chartId, Promise.resolve(result))
            const line = entries.current.get(spec.id)?.line
            line?.applyOptions({ opacity: 1 })
            if (!result.ok) line?.glideTo(spec.price)
            else if (before && protectScope) setUndo({ ...before, account: protectScope.accountId, symbol })
          }),
      })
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
    line.applyOptions({ opacity: PENDING_OPACITY, body: t`提交中…`, bodyColor: null })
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

  // 草稿线：虚线，名字写「止盈 / 止损」，第二段写成交在那个价上的预计盈亏（照止盈止损线的单位）；只画，不命中
  const draftBody =
    liveDraft && protectRow ? pnlAt(bracketUnit, protectRow, instrumentSpec, String(liveDraft.price)) : null
  const draftText = liveDraft
    ? `${exitLegName(liveDraft.leg)} ${draftBody && hasPnl(draftBody) ? draftBody.text : ''}`.trim()
    : ''
  const drawDraft = useEffectEvent((chart: ChartApi) => {
    if (!liveDraft) return null
    const { up, down } = palette(chart).look
    const tone = liveDraft.leg === 'stopLoss' ? down : up
    return chart.createPriceLine({
      price: liveDraft.price,
      color: tone,
      lineStyle: 'dashed',
      tag: true,
      tagAlign: 'right',
      tagOffset: look.offset ?? 0,
      title: exitLegName(liveDraft.leg),
      body: draftBody && hasPnl(draftBody) ? draftBody.text : '',
      bodyColor: draftBody?.tone === 'down' ? down : draftBody?.tone === 'up' ? up : null,
    })
  })
  useEffect(() => {
    if (!api) return
    const line = drawDraft(api)
    return () => line?.remove()
  }, [api, liveDraft?.price, liveDraft?.leg, draftText])
  const hasDraft = liveDraft !== null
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
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [hasDraft])
  const sync = useEffectEvent((chart: ChartApi) => {
    const { colors, look } = palette(chart)
    syncTradeLines(entries.current, specs, chart, colors, look, (spec, event) => onDrag(chart, spec, event))
    // 台账里那一边的线画出来了：在途的预览线摘掉（同一个价，看上去是预览线「落定」成实线）
    if (sent.current && specs.some((item) => item.protection && item.leg === sent.current!.leg)) dropSent()
  })
  useEffect(() => {
    if (api) sync(api)
  }, [api, lineSignature])

  const drawFills = useEffectEvent((chart: ChartApi) => chart.setFillMarkers(markers))
  useEffect(() => {
    if (api) drawFills(api)
  }, [api, markerSignature])
  const drawLinks = useEffectEvent((chart: ChartApi) => chart.setTradeLinks(links))
  useEffect(() => {
    if (api) drawLinks(api)
  }, [api, linkSignature])

  const click = useEffectEvent((hovered: string | null) => {
    // 点仓位标签：盈亏单位在 金额 → 跳数 → 百分比 → 隐藏 之间循环（照 ATAS 点 PnL 切换，#1732 F5），改的是设置「仓位盈亏显示」
    if (hovered?.endsWith(TAG_SUFFIX))
      return ctx.dispatch({ type: 'set', key: 'positionPnl', value: nextPnlUnit(positionUnit) })
    if (hovered === `${POSITION_LINE}${DISCARD_SUFFIX}`) return setDraft(null)
    if (hovered === `${POSITION_LINE}${CONFIRM_SUFFIX}`) {
      if (liveDraft && protectScope) {
        const target = protectScope
        const { leg, price } = liveDraft
        const previous = currentLeg(leg)
        void setLeg(host.execution, target, leg, price).then((result) => {
          void noteResult(chartId, Promise.resolve(result))
          if (result.ok) setUndo({ leg, previous, account: target.accountId, symbol })
        })
      }
      return setDraft(null)
    }
    if (hovered === `${POSITION_LINE}${UNDO_SUFFIX}`) {
      if (liveUndo && protectScope) {
        const { leg, previous } = liveUndo
        void noteResult(chartId, setLeg(host.execution, protectScope, leg, previous === null ? null : Number(previous)))
      }
      return setUndo(null)
    }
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
        [CLOSE_SUFFIX, REVERSE_SUFFIX, TAG_SUFFIX, CONFIRM_SUFFIX, DISCARD_SUFFIX, UNDO_SUFFIX].some((suffix) =>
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
      {liveDraft && <li key="draft">{t`草稿：${draftText}（点仓位线上的「确认」才挂单）`}</li>}
    </ul>
  ) : null
}

/** 改单在途的预览线、委托线：半透明，看得出还没定。 */
const PENDING_OPACITY = 0.55
/** 放在最新价错的一边：再淡一些，松手不会发单。 */
const WRONG_SIDE_OPACITY = 0.5
/** 预览线滑回去要多久摘掉：跟图表包价格线 glideTo 的弹簧（约 250ms 走完）一致，多留一点。 */
const RETRACT_MS = 300
/** 已发出的预览线最多等多久台账里的线（服务回话后镜像一般一两百毫秒就到，这里是兜底）。 */
const SENT_MAX_MS = 2000
/** 「撤销」留多久：照 Gmail 撤销发送的默认 5 秒（support.google.com/mail/answer/2819488，2026-12-18 未读到原文：待核对），多给 1 秒。 */
const UNDO_MS = 6000
