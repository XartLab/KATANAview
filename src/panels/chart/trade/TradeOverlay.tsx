// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { ChartApi } from '@katanaview/chart'
import { useEffect, useEffectEvent, useMemo, useRef } from 'react'
import { dec, type Order, type Trade, type Trip } from '@katanaview/ledger'
import type { ExecutionResult } from '../../../execution/client'
import type { PanelContext } from '../../kit/types'
import { useReplay } from '../../../connections/sources/data-sources'
import { replayFollows } from '../../../connections/sources/replay'
import { positionRisk } from '../../ledger-tables/position-risk'
import { snapshotValuation } from '../../ledger-tables/snapshot-valuation'
import { canLevel } from '../../ledger-tables/position-levels'
import { canShort } from '../../kit/order/can-short'
import { knownInstrument } from '../../../connections/sources/data-sources'
import { useMarginViews } from '../../ledger-tables/use-margin-account'
import { PositionHover } from './PositionHover'
import { readAccounts, readPositions, readSpecs, readSummaries } from '../../ledger-tables/ledger-view'
import { useInstrumentPlaces, useLedgerRead, usePrices } from '../../ledger-tables/use-ledger'
import { useRescaled } from '../appearance/adjust-mode'
import { clearFocusedTrip, useFocusedTrip } from './focused-trip'
import { setChartTradeLinks } from './trade-links'
import { TradeReview } from './TradeReview'
import { attachLeg, closeLine, dropProtection, moveLine, setLeg, type TradeScope } from './trade-actions'
import { traceFillMarker } from './trade-menu'
import { needsConfirm, notionalOf } from '../../kit/order/confirm-rule'
import { useInstanceFocus } from '../../kit/order/instance-focus'
import { instanceTradePlan } from './instance-trades'
import { bookTag } from '../../kit/order/held-books'
import { requestPositionAction, type PositionScope } from '../../ledger-tables/position-action'
import { noteResult } from '../../kit/order/trade-note'
import { useResolvedSymbol } from '../../kit/symbol/resolve-symbol'
import { remainingQty, tradeStep } from './trade-inputs'
import { useTradeScope } from './use-trade-scope'
import { isPnlUnit, nextPnlUnit } from './position-pnl'
import { entryPnlAt, protectionPnlAt, positionInput, readOnlyLineId, readOnlyRows } from './position-lines'
import { pinTradeLines } from './order-layer/trade-lines'
import { OrderLayer } from './order-layer/OrderLayer'
import { TicketDraftLines } from './TicketDraftLines'
import type { OrderLayerHandle, OrderLayerPorts, ProtectionInput } from './order-layer/order-layer-contract'
import {
  ALL_ACCOUNTS,
  canPullPaper,
  idleOrders,
  idleTradePlan,
  parseTradeLine,
  POSITION_LINE,
  planFillMarkers,
  bracketProjection,
  planTradeLinks,
  planTradeLines,
  positionLine,
  TAG_SUFFIX,
  type PositionLook,
  type TradeLineSpec,
} from './trade-overlay'

// 图上的交易（#253，照 TradingView Replay Trading）：这张图正在回放交易的品种上，画委托线、持仓线（标签条里写数量与浮动盈亏）、
// 止盈止损线和成交箭头。拖委托线改价、点 ✕ 撤单 / 平仓、从持仓线上往外拖出止盈止损，都经 Execution Gateway；画只走图表包的
// 价格线与成交箭头（可画层）。不在回放交易里时（#716），这个品种上台账各账户的持仓、挂单画成只读线（不能拖、不能 ✕），成交画成交箭头。
// 委托药丸、TP / SL 把手、止盈止损草稿的画法与状态在 order-layer/OrderLayer.tsx；这里从台账与设置填它的契约，单经网关发，结果写在买卖条右边。

export function TradeOverlay({
  api,
  ctx,
  symbol,
  legend,
}: {
  api: ChartApi | null
  ctx: PanelContext
  symbol: string
  legend: HTMLElement | null
}) {
  const { t } = useLingui()
  const { host, trading, scope: accountScope, draftAccount: ticketAccount } = useTradeScope(ctx)
  const instance = useInstanceFocus(host, ctx)
  const managed = instance !== undefined
  // 交易所账户的线走「平时」那一支：那边挂单能拖能撤，还照画别的账户；这里的 scope 只给回放和本机模拟盘
  const accounts = useLedgerRead(readAccounts)
  const source = accounts.find((item) => item.id === accountScope?.accountId)?.source
  const scope = !managed && (source === 'paper' || source === 'replay') ? accountScope : null
  const draftAccount = managed ? null : ticketAccount
  const chartId = ctx.instance.id
  const replay = useReplay()
  const following = replayFollows(replay, chartId)
  const allSpecs = useLedgerRead(readSpecs)
  const summaries = useLedgerRead(readSummaries)
  const positionRows = useLedgerRead(readPositions)
  const instrumentSpec = allSpecs.get(symbol)
  const resolved = useResolvedSymbol(symbol, chartId)
  const places = useInstrumentPlaces()(symbol)
  const settings = ctx.settings
  const positionUnit = isPnlUnit(settings.positionPnl) ? settings.positionPnl : 'money'
  const bracketUnit = isPnlUnit(settings.bracketPnl) ? settings.bracketPnl : 'money'
  const positionAccount = typeof settings.positionAccount === 'string' ? settings.positionAccount : 'auto'
  const holding = (id: string | undefined) =>
    positionRows.some((row) => row.accountId === id && row.instrument === symbol && !dec(row.qty).isZero())
  const simulation = scope ? null : draftAccount
  const tradesAccount = typeof settings.tradesAccount === 'string' ? settings.tradesAccount : ALL_ACCOUNTS
  const orderAccount = scope?.accountId ?? (tradesAccount === ALL_ACCOUNTS ? simulation : tradesAccount)
  const paperScope =
    scope !== null && accounts.some((account) => account.id === scope.accountId && account.source === 'paper')

  // 平时画只读的持仓（实时价）；回放中只画回放账户的（回放时刻的价）
  const readOnly =
    managed || scope || following
      ? []
      : readOnlyRows(
          accounts,
          positionRows,
          symbol,
          positionAccount,
          simulation ?? (accountScope && holding(accountScope.accountId) ? accountScope.accountId : null),
        )
  const instruments = useMemo(
    () => (readOnly.length > 0 || paperScope ? [symbol] : []),
    [readOnly.length, paperScope, symbol],
  )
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
  const canEditPosition = (id: string) => tradable.has(id) && (simulation === null || id === simulation)
  const liveRow = scope ? null : (readOnly.find((row) => canEditPosition(row.accountId)) ?? null)
  // 能从持仓线拖出止盈止损的：回放账户（scope）、本机模拟盘、OKX 永续净持仓
  const liveAccount = accounts.find((item) => item.id === liveRow?.accountId)
  const levelRow = liveAccount?.source === 'paper' || canLevel(liveAccount, instrumentSpec) ? liveRow : null
  const protectScope: TradeScope | null =
    scope ?? (levelRow ? { accountId: levelRow.accountId, instrument: symbol } : null)
  const protectRow = scope ? heldRow : levelRow
  // 持仓拖出、已挂的子单、拖动预览和待确认共用同一份仓位与费率。
  const pnlRow = heldRow ?? liveRow
  const pnlAccount = accounts.find((account) => account.id === pnlRow?.accountId)
  const projectProtection = (price: number, remaining?: string) =>
    pnlRow ? protectionPnlAt(bracketUnit, pnlRow, instrumentSpec, price, pnlAccount, remaining) : null
  // 成交标记（照 TradingView 的 Trading → Executions / Execution labels，2026-10-23 读自 docs/parity/tradingview.md 设置第 47、48 行）：
  // 回放交易的这张图画回放账户的成交；平时画台账里各账户在这个品种上的成交和只读委托线（idleTradePlan，#716），只经 ledger.queryAll 读。
  // 挂单上的止盈止损（从委托药丸拖出 TP / SL）：场所没说不能的账户；腿的预计盈亏按入场价 × 入场单数量
  // 首单还没有持仓行，直接按入场委托的账户取费率。画线和拖动都用同一套金额口径。
  const projectEntry = (entry: Order, price: number) =>
    entryPnlAt(
      bracketUnit,
      entry,
      instrumentSpec,
      price,
      accounts.find((account) => account.id === entry.accountId),
    )
  const bracketAccounts = new Set(
    accounts.filter((account) => host.execution.canAttachBrackets(account)).map((account) => account.id),
  )
  const focusedTrip = useFocusedTrip(chartId)
  const focus =
    focusedTrip?.symbol === symbol && focusedTrip.reviewKey === instance?.reviewKey ? focusedTrip.trip : null
  const showFills = settings.showExecutions !== false
  const labels = settings.showExecutionLabels === true
  const accountPlan =
    managed || scope
      ? null
      : idleTradePlan({
          accounts,
          orders: idleOrders(host.ledger, symbol),
          trades: showFills
            ? (host.ledger.queryAll({ kind: 'trades', instrument: symbol, limit: 5000 }) as Trade[])
            : [],
          trips: showFills ? (host.ledger.queryAll({ kind: 'trips', instrument: symbol }) as Trip[]) : [],
          instrument: symbol,
          account: tradesAccount,
          simulation,
          showFills,
          labels,
          withOrders: !following,
          qtyPlaces: places.qty,
          editable: tradable,
          levelProtection: levelRow
            ? {
                accountId: levelRow.accountId,
                project: projectProtection,
              }
            : undefined,
          brackets: { accounts: bracketAccounts, projectEntry },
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
  // 现货、股票不能卖空，持仓线上不摆反手钮
  // 行情每动一下都走到这里：只看订阅到的账户与规格，不读成交算可卖
  const reversible = (accountId: string | undefined) => {
    const market = accounts.find((item) => item.id === accountId)?.paper?.market
    return !market || canShort(market, instrumentSpec, knownInstrument(symbol))
  }
  const options = {
    reverseButton: settings.reverseButton !== false && reversible(scope?.accountId),
    qtyPlaces: places.qty,
    look,
  }
  const idle = managed
    ? instanceTradePlan(instance, symbol, { showFills, labels, showPosition, qtyPlaces: places.qty, look })
    : accountPlan
  // 后复权时图上的坐标不是成交价：委托线、持仓线都不能拖（拖到的价差着一个复权因子，#460 审查）
  const rescaled = useRescaled(ctx)
  // 仓位线上的浮动盈亏、停在线上写出的强平价与保证金：跟账户页、仓位簿同一份读数
  const lineRows = scope ? (heldRow ? [heldRow] : []) : readOnly
  const lineAccounts = accounts.filter((account) => lineRows.some((row) => row.accountId === account.id))
  const margins = useMarginViews(host.execution, lineAccounts, summaries)
  const valuation = snapshotValuation(lineAccounts, summaries, margins)
  const valueOf = (row: (typeof lineRows)[number]) => valuation(row.accountId, row.instrument)
  // 平时：只读持仓线在前，只读委托线压在上面
  const planned: TradeLineSpec[] = scope
    ? planTradeLines(
        orders,
        showPosition
          ? heldRow && positionInput(heldRow, positionUnit, instrumentSpec, trading.last, valueOf(heldRow))
          : null,
        symbol,
        {
          ...options,
          badge: paperScope ? t`模拟` : undefined,
          paperPosition: paperScope,
          // 止盈止损线上写成交在那个价上的盈亏
          project: heldRow ? projectProtection : undefined,
          ...(bracketAccounts.has(scope.accountId) ? { brackets: { projectEntry } } : {}),
        },
      )
    : [
        ...(showPosition ? readOnly : []).flatMap((row) => {
          const line = positionLine(
            positionInput(row, positionUnit, instrumentSpec, livePrices.get(symbol) ?? null, valueOf(row)),
            {
              // 全仓、逐仓各一条线；能点的是第一条，另一条到仓位表里平
              id: row === liveRow ? POSITION_LINE : readOnlyLineId(row),
              editable: row === liveRow,
              dragOut: row === levelRow && canPullPaper(idle?.lines ?? [], row.qty),
              hasTakeProfit:
                idle?.lines.some((line) => line.protection && line.draggable && line.leg === 'takeProfit') ?? false,
              hasStopLoss:
                idle?.lines.some((line) => line.protection && line.draggable && line.leg === 'stopLoss') ?? false,
              reverseButton: options.reverseButton && reversible(row.accountId),
              qtyPlaces: places.qty,
              look,
              badge:
                accounts.find((item) => item.id === row.accountId)?.source === 'paper'
                  ? t`模拟`
                  : bookTag(row, readOnly.length > 1) || undefined,
            },
          )
          return line ? [line] : []
        }),
        ...(idle?.lines ?? []),
      ]
  const lineRisks = new Map(
    lineRows.map((row) => [
      scope || row === liveRow ? POSITION_LINE : readOnlyLineId(row),
      positionRisk({
        account: accounts.find((account) => account.id === row.accountId),
        instrument: symbol,
        kind: instrumentSpec?.kind,
        leg: row.leg,
        mode: row.mode,
        qty: row.qty,
        pricePlaces: places.price,
        margin: margins.get(row.accountId),
      }),
    ]),
  )
  const step = tradeStep(resolved.state === 'ready' ? resolved.instrument : null, instrumentSpec?.tickSize)
  const frozen = managed || rescaled || step === undefined
  const specs = pinTradeLines(planned, frozen).map((item) => (step === undefined ? item : { ...item, step }))
  const liveScope: (TradeScope & PositionScope) | null = liveRow
    ? {
        accountId: liveRow.accountId,
        instrument: symbol,
        ...(liveRow.mode ? { leg: liveRow.leg, mode: liveRow.mode } : {}),
      }
    : null
  // 作用与连线从 Trip 来（台账的分笔）：回放图只看回放账户的
  const tripList = idle
    ? idle.trips
    : showFills && scope
      ? (host.ledger.queryAll({ kind: 'trips', instrument: symbol, account: scope.accountId }) as Trip[])
      : []
  const markers = idle ? idle.markers : showFills ? planFillMarkers(trades, symbol, places.qty, labels, tripList) : []
  // 日志和实例共用聚焦。切换实例或撤掉成交筛选后，同一品种也不再沿用旧焦点。
  useEffect(() => {
    if (focusedTrip && !focus) clearFocusedTrip(chartId, focusedTrip)
  }, [chartId, focusedTrip, focus])
  const visibleTrips = tripList.filter((trip) => trip.id === focus)
  const links = planTradeLinks(visibleTrips, symbol, { trip: focus, spec: instrumentSpec, qtyPlaces: places.qty })
  // 同一张委托的几笔成交并成一个箭头（id 是第一笔的）：后面的笔成交了，数量与均价变，文字要跟着换，所以签名里带上它们
  const markerSignature = markers
    .map(
      (marker) =>
        `${marker.id}:${marker.time}:${marker.side}:${marker.price}:${marker.text}:${marker.tooltip}:${marker.count}`,
    )
    .join(',')
  const linkSignature = links
    .map(
      (link) =>
        `${link.id}:${link.fromTime}:${link.fromPrice}:${link.toTime}:${link.toPrice}:${link.profit}:${link.focus?.title ?? ''}:${link.focus?.exit ?? ''}:${link.focus?.body ?? ''}`,
    )
    .join(',')
  const drawFills = useEffectEvent((chart: ChartApi) => chart.setFillMarkers(markers))
  useEffect(() => {
    if (api) drawFills(api)
  }, [api, markerSignature])
  const drawLinks = useEffectEvent((chart: ChartApi) => setChartTradeLinks(chart, 'ledger', links))
  useEffect(() => {
    if (api) drawLinks(api)
  }, [api, linkSignature])
  const linkedOrder = useRef<{ symbol: string; orderId: string } | null>(null)
  useEffect(() => {
    if (linkedOrder.current?.symbol !== symbol) linkedOrder.current = null
  }, [symbol])
  const traceMarker = useEffectEvent((hovered: string | null) =>
    traceFillMarker(
      host,
      ctx,
      hovered,
      api?.fillMarkerIds,
      linkedOrder.current?.symbol === symbol ? linkedOrder.current.orderId : undefined,
    ),
  )
  useEffect(() => {
    if (!api) return
    return api.subscribeClick((event) => {
      traceMarker(event.hovered)
    })
  }, [api])

  // 改单模式：有一颗药丸在待定，同组的下单面板写「改单 … 确认 / 放弃」，面板点了经 orderEditDecide 回来
  const layer = useRef<OrderLayerHandle>(null)
  useEffect(
    () =>
      host.link.subscribe(chartId, (message) => {
        if (message.type === 'show')
          linkedOrder.current = message.orderId ? { symbol: message.symbol, orderId: message.orderId } : null
        if (message.type === 'orderEditDecide') layer.current?.decide(message.line, message.confirm)
      }),
    [host, chartId],
  )
  useEffect(() => () => host.link.publish(chartId, { type: 'orderEdit', symbol, edit: null }), [host, chartId, symbol])

  const noted = (pending: Promise<ExecutionResult>) =>
    pending.then((result) => {
      void noteResult(chartId, Promise.resolve(result))
      return result
    })
  const actor = (): TradeScope => scope ?? liveScope ?? { accountId: '', instrument: symbol }
  const ports: OrderLayerPorts = {
    confirmMove: (spec, price) => {
      // 裸挂单没有持仓，不能从持仓推账户。跟画线取同一品种、同一账户下当前仍然有效的订单。
      const rest =
        spec.target.kind === 'order'
          ? remainingQty(idleOrders(host.ledger, symbol), orderAccount, spec.target.orderId)
          : null
      return needsConfirm(host, notionalOf(rest, price))
    },
    moveOrder: (spec, price) => noted(moveLine(host.execution, actor(), spec, price)),
    setLeg: (leg, price) =>
      protectScope ? noted(setLeg(host.execution, protectScope, leg, price)) : Promise.resolve({ ok: false }),
    dropAtEntry: (entry, price) => {
      if (protectScope && protectRow?.qty)
        void noteResult(chartId, dropProtection(host.execution, protectScope, protectRow.qty, entry, price))
    },
    pnlAt: projectProtection,
    attachLeg: (line, leg, price) =>
      line.entry
        ? noted(attachLeg(host.execution, line.entry.orderId, leg, price, host.store.get().prefs.nativeBracketAttach))
        : Promise.resolve({ ok: false }),
    legPnlAt: (line, price) => {
      const id = line.entry?.orderId ?? line.bracket?.entry
      const entry = id
        ? (host.ledger.queryAll({ kind: 'orders', instrument: symbol }) as Order[]).find(
            (item) => item.id === id && (orderAccount === null || item.accountId === orderAccount),
          )
        : undefined
      return entry ? projectEntry(bracketProjection(entry, line.bracket?.remaining), price) : null
    },
    click: (hovered) => {
      // 点仓位标签：盈亏单位在 金额 → 跳数 → 百分比 → 隐藏 之间循环（照 ATAS 点 PnL 切换，#1732 F5），改的是设置「仓位盈亏显示」
      if (hovered.endsWith(TAG_SUFFIX))
        return ctx.dispatch({ type: 'set', key: 'positionPnl', value: nextPnlUnit(positionUnit) })
      const hit = parseTradeLine(hovered)
      if (!hit) return
      const who = scope ?? liveScope
      // 撤一张委托只要委托号，不要账户（交易所账户没有持仓时 liveScope 是空的）
      if (hit.close && hit.target.kind === 'order')
        void noteResult(chartId, closeLine(host.execution, who ?? { accountId: '', instrument: symbol }, hit.target))
      else if (!who) return
      else if (hit.reverse) requestPositionAction(host, ctx, who, 'reverse')
      else if (hit.close && hit.target.kind === 'position') requestPositionAction(host, ctx, who, 'close')
    },
  }
  const paper = paperScope || !!levelRow
  const latest = paper ? (livePrices.get(symbol) ?? (paperScope ? trading.last : null)) : trading.last
  const last = latest == null ? null : Number(latest)
  const protection: ProtectionInput | null =
    protectScope && protectRow?.qty !== undefined
      ? {
          key: `${protectScope.accountId}|${symbol}|${paper && !canPullPaper(specs, protectRow.qty) ? 'levels' : 'single'}`,
          paper,
          lineId: POSITION_LINE,
          held: protectRow.qty,
          last,
          confirm: needsConfirm(host, notionalOf(protectRow.qty, last ?? Number(protectRow.avgPrice))),
        }
      : null
  const identity = JSON.stringify([
    symbol,
    ctx.instance.group,
    managed,
    instance?.selected?.account,
    instance?.selected?.id,
    scope?.accountId ?? liveScope?.accountId,
    draftAccount,
    orderAccount,
    step,
  ])
  return (
    <>
      <PositionHover api={api} lines={lineRisks} />
      {api && <TradeReview api={api} ctx={ctx} trips={tripList} legend={legend} />}
      <OrderLayer
        key={identity}
        ref={layer}
        api={api}
        lines={specs}
        protection={protection}
        ports={ports}
        frozen={frozen}
        onEdit={(edit) => host.link.publish(chartId, { type: 'orderEdit', symbol, edit })}
      />
      {draftAccount && ctx.instance.group !== null && !rescaled && step !== undefined && (
        <TicketDraftLines
          key={identity + ':ticket'}
          api={api}
          widgetId={chartId}
          symbol={symbol}
          accountId={draftAccount}
          onLines={(lines) => layer.current?.ticketLines(lines)}
          step={step}
        />
      )}
    </>
  )
}
