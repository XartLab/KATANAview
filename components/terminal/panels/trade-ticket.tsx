'use client'

// TradeTicket + QuickTradeBar（锁定态）—— issue #17。
// 目的：把 ATAS Smart DOM 交易执行中心的"结构"预留好，全程 PAPER，不接真实交易所。
// 铁律：
//   - 每个 Terminal 的 Execution Gateway 默认锁定；解锁需显式点击，且仅 PAPER 模式可解。
//   - 所有订单意图（market/limit/TP-SL/reduce-only/post-only + flatten/reverse）提交到
//     同一 Gateway，再由 RiskGate 判定；P0 阶段 100% REJECTED，附理由，0 条真实网络请求。
//   - 涨跌色只用 --term-up/--term-down（value-up/value-down 既有 CSS class），不硬编码红绿。
//   - 现价来自 selectedQuote（面板 quoteBound:true，随全局联动组切换），不自建行情时钟。
//
// QuickTradeBar：面板头部下方的一行快速买卖条（市价 Buy/Sell + Flatten/Reverse），
// 复用同一个 RiskGate + 锁定态，是 TradeTicket 的精简入口，不是独立面板/独立数据源。

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import type { Quote } from '@/lib/market-data'
import { fmtPrice } from '@/lib/market-data'
import {
  initialTradeModeFlags,
  requestConfirmToken,
  requiresConfirmToken,
  toggleReduceOnly,
  togglePostOnly,
  type OrderIntent,
  type OrderIntentKind,
  type OrderSide,
  type RiskGateVerdict,
  type TradeModeFlags,
  type TradingLockState,
} from '@/lib/risk-gate'
import type { ExecutionGateway } from '@/lib/execution-gateway'
import { PanelShell } from '../panel-shell'
import type { PanelSpec } from '@/lib/panel-spec'
type InputChangeEvent = { currentTarget: HTMLInputElement }

type OrderKind = 'market' | 'limit'

/** 最近一次 RiskGate 判定 + 触发它的意图种类，供 UI 渲染理由提示 */
type LastVerdict = { kind: OrderIntentKind; verdict: RiskGateVerdict }

export function TradeTicketPanel({
  quote,
  executionGateway,
  onClose,
}: {
  quote: Quote
  executionGateway: ExecutionGateway
  onClose?: () => void
}) {
  const gatewaySnapshot = useSyncExternalStore(
    executionGateway.subscribe,
    executionGateway.getSnapshot,
    executionGateway.getSnapshot,
  )
  const lock = gatewaySnapshot.lock
  const [modeFlags, setModeFlags] = useState<TradeModeFlags>(() => initialTradeModeFlags())

  const [orderKind, setOrderKind] = useState<OrderKind>('market')
  const [side, setSide] = useState<OrderSide>('buy')
  const [qty, setQty] = useState<number>(1)
  const [limitPrice, setLimitPrice] = useState<number>(() => quote.price)
  const [takeProfit, setTakeProfit] = useState<string>('')
  const [stopLoss, setStopLoss] = useState<string>('')

  const [lastVerdict, setLastVerdict] = useState<LastVerdict | null>(null)
  const [pendingConfirm, setPendingConfirm] = useState<{ kind: 'flatten' | 'reverse'; token: string } | null>(null)

  // 切换标的时把限价栏位重置到新标的现价（不跨标的保留旧限价，避免误下单在错误价位上的观感）
  useEffect(() => {
    queueMicrotask(() => setLimitPrice(quote.price))
  }, [quote.symbol, quote.price])

  const submitIntent = useCallback(
    (kind: OrderIntentKind, extra: Partial<OrderIntent> = {}) => {
      const intent: OrderIntent = {
        kind,
        symbol: quote.symbol,
        side,
        qty,
        reduceOnly: modeFlags.reduceOnly,
        postOnly: modeFlags.postOnly,
        ...extra,
      }
      const verdict = executionGateway.submit('trade_ticket', intent)
      setLastVerdict({ kind, verdict })
      return verdict
    },
    [executionGateway, modeFlags.postOnly, modeFlags.reduceOnly, qty, quote.symbol, side],
  )

  const handleSubmitOrder = useCallback(() => {
    submitIntent(orderKind === 'market' ? 'market' : 'limit', {
      price: orderKind === 'limit' ? limitPrice : undefined,
    })
  }, [limitPrice, orderKind, submitIntent])

  const handleQuickTrade = useCallback(
    (quickSide: OrderSide) => {
      setSide(quickSide)
      const intent: OrderIntent = {
        kind: 'market',
        symbol: quote.symbol,
        side: quickSide,
        qty,
        reduceOnly: modeFlags.reduceOnly,
        postOnly: modeFlags.postOnly,
      }
      const verdict = executionGateway.submit('trade_ticket', intent)
      setLastVerdict({ kind: 'market', verdict })
    },
    [executionGateway, modeFlags.postOnly, modeFlags.reduceOnly, qty, quote.symbol],
  )

  // flatten/reverse 走 confirm token 两步：先 requestConfirmToken 进入"待确认"态，
  // 再次点击才带 token 提交 Gateway（P0 阶段无论是否带 token 仍然 REJECTED）。
  const handleDangerAction = useCallback(
    (kind: 'flatten' | 'reverse') => {
      if (!requiresConfirmToken(kind)) {
        submitIntent(kind)
        return
      }
      if (pendingConfirm?.kind === kind) {
        submitIntent(kind, { confirmToken: pendingConfirm.token })
        setPendingConfirm(null)
        return
      }
      const token = requestConfirmToken({ kind, symbol: quote.symbol })
      setPendingConfirm({ kind, token })
    },
    [pendingConfirm, quote.symbol, submitIntent],
  )

  const cancelPendingConfirm = useCallback(() => setPendingConfirm(null), [])

  return (
    <PanelShell
      icon="point_of_sale"
      title="下单票 Trade Ticket"
      hint={quote.symbol}
      headerExtra={<LockBadge lock={lock} />}
      onClose={onClose}
      bodyClassName="ticket-body"
    >
      <div className="kd-order-safety-block no-drag" role="note">
        <md-icon aria-hidden="true">block</md-icon>
        <span>Broker: 未连接 · Live Trading Disabled · AI Execution Forbidden · PAPER DRAFT 模拟盘</span>
      </div>

      <QuickTradeBar
        quote={quote}
        pendingConfirm={pendingConfirm}
        onBuy={() => handleQuickTrade('buy')}
        onSell={() => handleQuickTrade('sell')}
        onFlatten={() => handleDangerAction('flatten')}
        onReverse={() => handleDangerAction('reverse')}
        onCancelPendingConfirm={cancelPendingConfirm}
      />

      <div className="ticket-lockbar no-drag">
        {lock.locked ? (
          <button type="button" className="ticket-unlock-btn" onClick={executionGateway.unlock}>
            <md-icon aria-hidden="true">lock_open</md-icon>
            解锁交易（仅 PAPER）
          </button>
        ) : (
          <button type="button" className="ticket-relock-btn" onClick={executionGateway.relock}>
            <md-icon aria-hidden="true">lock</md-icon>
            重新锁定
          </button>
        )}
      </div>

      <fieldset className="ticket-form no-drag" data-trading-locked={lock.locked}>
        <div className="ticket-row ticket-tabs" role="tablist" aria-label="订单类型">
          {(['market', 'limit'] as OrderKind[]).map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={orderKind === k}
              className={`ticket-tab${orderKind === k ? ' ticket-tab-active' : ''}`}
              onClick={() => setOrderKind(k)}
            >
              {k === 'market' ? '市价 Market' : '限价 Limit'}
            </button>
          ))}
        </div>

        <div className="ticket-row ticket-side-row">
          <button
            type="button"
            className={`ticket-side-btn side-buy${side === 'buy' ? ' is-active' : ''}`}
            onClick={() => setSide('buy')}
          >
            买 / 做多
          </button>
          <button
            type="button"
            className={`ticket-side-btn side-sell${side === 'sell' ? ' is-active' : ''}`}
            onClick={() => setSide('sell')}
          >
            卖 / 做空
          </button>
        </div>

        <label className="ticket-field">
          <span className="md-typescale-body-small">数量</span>
          <input
            type="number"
            min={0}
            step="any"
            value={qty}
            onChange={(e: InputChangeEvent) => setQty(Number(e.currentTarget.value))}
          />
        </label>

        {orderKind === 'limit' && (
          <label className="ticket-field">
            <span className="md-typescale-body-small">限价</span>
            <input
              type="number"
              min={0}
              step="any"
              value={limitPrice}
              onChange={(e: InputChangeEvent) => setLimitPrice(Number(e.currentTarget.value))}
            />
          </label>
        )}

        <div className="ticket-tpsl-row">
          <label className="ticket-field">
            <span className="md-typescale-body-small">止盈 TP</span>
            <input
              type="number"
              min={0}
              step="any"
              value={takeProfit}
              placeholder="可选"
              onChange={(e: InputChangeEvent) => setTakeProfit(e.currentTarget.value)}
            />
          </label>
          <label className="ticket-field">
            <span className="md-typescale-body-small">止损 SL</span>
            <input
              type="number"
              min={0}
              step="any"
              value={stopLoss}
              placeholder="可选"
              onChange={(e: InputChangeEvent) => setStopLoss(e.currentTarget.value)}
            />
          </label>
        </div>

        <div className="ticket-flags-row">
          <label className="ticket-flag">
            <input
              type="checkbox"
              checked={modeFlags.reduceOnly}
              onChange={() => setModeFlags((prev: TradeModeFlags) => toggleReduceOnly(prev))}
            />
            <span>只减仓 Reduce-Only</span>
          </label>
          <label className="ticket-flag">
            <input
              type="checkbox"
              checked={modeFlags.postOnly}
              onChange={() => setModeFlags((prev: TradeModeFlags) => togglePostOnly(prev))}
            />
            <span>只做 Maker Post-Only</span>
          </label>
        </div>

        <div className="ticket-row ticket-submit-row">
          <button
            type="button"
            className={`ticket-submit-btn ${side === 'buy' ? 'side-buy' : 'side-sell'}`}
            onClick={handleSubmitOrder}
          >
            提交{side === 'buy' ? '买' : '卖'}单（{orderKind === 'market' ? '市价' : '限价'}）
          </button>
        </div>
      </fieldset>

      {lastVerdict && (
        <div className="ticket-verdict no-drag" role="status">
          <md-icon aria-hidden="true">block</md-icon>
          <span>
            [{lastVerdict.kind}] {lastVerdict.verdict.reason}
          </span>
        </div>
      )}
    </PanelShell>
  )
}

function LockBadge({ lock }: { lock: TradingLockState }) {
  return (
    <span
      className={`ticket-lock-badge ${lock.locked ? 'is-locked' : 'is-unlocked'}`}
      role="status"
      aria-label={lock.locked ? '交易已锁定' : '交易已解锁（PAPER）'}
    >
      <md-icon aria-hidden="true">{lock.locked ? 'lock' : 'lock_open'}</md-icon>
      {lock.locked ? '已锁定' : `已解锁 · ${lock.mode}`}
    </span>
  )
}

/** QuickTradeBar：面板头部下方的一行快速买卖条，复用同一套 RiskGate + 锁定态，不自建数据源 */
function QuickTradeBar({
  quote,
  pendingConfirm,
  onBuy,
  onSell,
  onFlatten,
  onReverse,
  onCancelPendingConfirm,
}: {
  quote: Quote
  pendingConfirm: { kind: 'flatten' | 'reverse'; token: string } | null
  onBuy: () => void
  onSell: () => void
  onFlatten: () => void
  onReverse: () => void
  onCancelPendingConfirm: () => void
}) {
  return (
    <div className="quick-trade-bar no-drag" role="toolbar" aria-label="快速交易条">
      <span className="quick-trade-price md-typescale-label-medium">{fmtPrice(quote.price)}</span>
      <button type="button" className="quick-trade-btn side-buy" onClick={onBuy}>
        市价买
      </button>
      <button type="button" className="quick-trade-btn side-sell" onClick={onSell}>
        市价卖
      </button>
      <button
        type="button"
        className={`quick-trade-btn danger${pendingConfirm?.kind === 'flatten' ? ' is-confirming' : ''}`}
        onClick={onFlatten}
      >
        {pendingConfirm?.kind === 'flatten' ? '确认平仓？' : '一键平仓'}
      </button>
      <button
        type="button"
        className={`quick-trade-btn danger${pendingConfirm?.kind === 'reverse' ? ' is-confirming' : ''}`}
        onClick={onReverse}
      >
        {pendingConfirm?.kind === 'reverse' ? '确认反手？' : '一键反手'}
      </button>
      {pendingConfirm && (
        <button type="button" className="quick-trade-cancel-confirm" onClick={onCancelPendingConfirm}>
          取消
        </button>
      )}
    </div>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance。
// type 用新字符串 'ticket'（不与 'order' 冲突——'order' 已被 PositionsOrders 占用，见 issue #16）。
export const TRADE_TICKET_SPEC: PanelSpec<'ticket'> = {
  type: 'ticket',
  component: TradeTicketPanel,
  meta: {
    label: '下单票 Trade Ticket',
    icon: 'point_of_sale',
    w: 3,
    h: 14,
    minW: 3,
    minH: 10,
    lane: { tier: 'SLOW', transport: 'local', mode: 'FIXTURE' },
  },
  commands: ['TICKET', 'QTRADE'],
  quoteBound: true,
  multiInstance: true,
  settings: [],
}
