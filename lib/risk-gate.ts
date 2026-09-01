// RiskGate —— 交易安全闸门（issue #17）。
// 产品红线：P0 全部意图拒绝，不存在任何真实下单路径。本模块只是"结构"：
// 把 ATAS Smart DOM 交易执行中心的锁定态 + 风控拦截语义预留好，全程 PAPER，
// 不接真实经纪商，AI 不可执行真实交易。
//
// 语义对齐 docs/atas-reference/hotkeys-riskgate.md：
//   - tradingLockedByDefault：全应用启动即锁定（'locked trading' 状态，见该文档"状态模型"）。
//   - 解锁仅 PAPER 模式可解，且需显式动作（非自动解锁、非超时自动恢复）。
//   - 全部订单意图（market/limit/TP-SL/reduce-only/post-only/flatten/reverse）过 evaluateIntent，
//     P0 阶段 100% 拒绝并返回人类可读理由，0 条真实网络请求副作用。
//   - confirmFlatten / confirmReverse 走一次性 token：先 requestConfirmToken 拿 token，
//     再带 token 调用才会进入"已确认"分支——但 P0 阶段 evaluateIntent 仍然对确认后的意图判 REJECTED，
//     这里的 token 机制只是把"二次确认"这个 UI 状态机跑通，不代表会真正下单。

export type OrderIntentKind =
  | 'market'
  | 'limit'
  | 'takeProfit'
  | 'stopLoss'
  | 'flatten'
  | 'reverse'
  | 'cancelAll'
  | 'cancelLimitOrders'
  | 'cancelStopOrders'

export type OrderSide = 'buy' | 'sell'

export type OrderIntent = {
  kind: OrderIntentKind
  symbol: string
  side?: OrderSide
  qty?: number
  price?: number
  reduceOnly?: boolean
  postOnly?: boolean
  /** flatten/reverse 是危险意图，必须携带 requestConfirmToken 签发的 token 才会进入"已确认"分支 */
  confirmToken?: string
}

export type RiskGateVerdict = {
  decision: 'REJECTED'
  reason: string
  /** 意图是否已带有效确认 token（仅供 UI 展示"已确认仍被拒绝"这一层区别，不影响最终 decision） */
  wasConfirmed: boolean
}

/**
 * RiskGate 核心判定：P0 阶段对全部订单意图返回 REJECTED + 理由。
 * 无论锁定态/解锁态、无论是否带确认 token，这里都不产生真实下单副作用——
 * 这是产品红线，不是一个"以后会改"的临时占位判断分支。
 */
export function evaluateIntent(intent: OrderIntent, lock: TradingLockState): RiskGateVerdict {
  const wasConfirmed = isConfirmTokenValid(intent)
  if (lock.locked) {
    return { decision: 'REJECTED', reason: '交易已锁定：演示模式下单已被 RiskGate 拦截', wasConfirmed }
  }
  return {
    decision: 'REJECTED',
    reason: 'RiskGate P0：全部真实下单路径关闭，仅 PAPER 结构演示',
    wasConfirmed,
  }
}

/** Read-only risk preview; identical policy path, with no execution side effect. */
export function previewRiskCheck(intent: OrderIntent, lock: TradingLockState): RiskGateVerdict {
  return evaluateIntent(intent, lock)
}

/* ---------- 锁定态状态机 ---------- */

export type TradingLockState = {
  locked: boolean
  /** 解锁仅 PAPER 模式可解——非 PAPER 环境下 unlock() 必须是 no-op 并保持锁定 */
  mode: 'PAPER' | 'LIVE'
}

/** tradingLockedByDefault：全应用启动即锁定，默认 PAPER 模式 */
export function initialLockState(): TradingLockState {
  return { locked: true, mode: 'PAPER' }
}

/**
 * 显式解锁动作。仅 PAPER 模式可解锁；LIVE 模式（预留，v1 不存在真实入口）恒定拒绝解锁请求，
 * 返回值为"解锁后的状态"，调用方（UI）需自行判断 locked 是否真的翻转以给出视觉反馈。
 */
export function unlock(state: TradingLockState): TradingLockState {
  if (state.mode !== 'PAPER') return state
  return { ...state, locked: false }
}

/** 重新锁定：任何模式下都允许（收紧比放松更安全，不设限制） */
export function relock(state: TradingLockState): TradingLockState {
  return { ...state, locked: true }
}

/* ---------- confirmFlatten / confirmReverse 二次确认 token ---------- */

const CONFIRM_TOKEN_PREFIX = 'confirm-'

/**
 * 危险意图（flatten/reverse）的一次性确认 token 签发。
 * token 本身不含任何可用于绕过 RiskGate 的信息——evaluateIntent 不因为 token 存在就放行，
 * 只是让 UI 能区分"用户已过二次确认步骤"与"直接点了危险按钮"两种前置状态。
 */
export function requestConfirmToken(intent: Pick<OrderIntent, 'kind' | 'symbol'>): string {
  return `${CONFIRM_TOKEN_PREFIX}${intent.kind}-${intent.symbol}-${Date.now().toString(36)}`
}

function isConfirmTokenValid(intent: OrderIntent): boolean {
  if (intent.kind !== 'flatten' && intent.kind !== 'reverse') return true
  return typeof intent.confirmToken === 'string' && intent.confirmToken.startsWith(CONFIRM_TOKEN_PREFIX)
}

/** flatten/reverse 是否需要先走确认 token（供 UI 判断是否要先弹二次确认步骤） */
export function requiresConfirmToken(kind: OrderIntentKind): boolean {
  return kind === 'flatten' || kind === 'reverse'
}

/* ---------- 交易类热键（14 项，docs/atas-reference/hotkeys-riskgate.md A 节） ---------- */

export type TradingHotkeyAction =
  | 'buyMarket'
  | 'sellMarket'
  | 'buyAsk'
  | 'buyBid'
  | 'sellAsk'
  | 'sellBid'
  | 'cancelAll'
  | 'cancelLimitOrders'
  | 'cancelStopOrders'
  | 'cancelAsks'
  | 'cancelBids'
  | 'switchReduceOnly'
  | 'tempReduceOnly'
  | 'switchPostOnly'

/** 官方默认键位；未绑定项为 null（对应文档 `<Not set>`） */
export const DEFAULT_TRADING_HOTKEYS: Record<TradingHotkeyAction, string | null> = {
  buyMarket: 'ArrowUp',
  sellMarket: 'ArrowDown',
  buyAsk: null,
  buyBid: 'a',
  sellAsk: 'd',
  sellBid: null,
  cancelAll: 'e',
  cancelLimitOrders: 'z',
  cancelStopOrders: 'x',
  cancelAsks: null,
  cancelBids: null,
  switchReduceOnly: null,
  tempReduceOnly: 'c',
  switchPostOnly: null,
}

/** 由键位反查动作，未绑定或未知键返回 null（大小写不敏感，ArrowUp/ArrowDown 除外原样比对） */
export function hotkeyActionForKey(key: string): TradingHotkeyAction | null {
  const norm = key.length === 1 ? key.toLowerCase() : key
  for (const [action, bound] of Object.entries(DEFAULT_TRADING_HOTKEYS) as [TradingHotkeyAction, string | null][]) {
    if (bound != null && bound === norm) return action
  }
  return null
}

/* ---------- Reduce Only / Post Only 模式位（含"按住"临时激活语义） ---------- */

export type TradeModeFlags = {
  reduceOnly: boolean
  postOnly: boolean
  /** tempReduceOnly 按住语义：keydown 时记录激活前的值，keyup 还原，避免与 switch 语义互相踩踏 */
  tempReduceOnlyPrevValue: boolean | null
}

export function initialTradeModeFlags(): TradeModeFlags {
  return { reduceOnly: false, postOnly: false, tempReduceOnlyPrevValue: null }
}

/** switchReduceOnly：持续开关，直接取反 */
export function toggleReduceOnly(flags: TradeModeFlags): TradeModeFlags {
  return { ...flags, reduceOnly: !flags.reduceOnly }
}

/** switchPostOnly：持续开关，直接取反 */
export function togglePostOnly(flags: TradeModeFlags): TradeModeFlags {
  return { ...flags, postOnly: !flags.postOnly }
}

/**
 * tempReduceOnly 按下（keydown）：记录当前值用于 keyup 还原，然后强制置为 true。
 * 重复 keydown（浏览器按键重复触发）时不覆盖已记录的 prevValue，保持幂等。
 */
export function activateTempReduceOnly(flags: TradeModeFlags): TradeModeFlags {
  if (flags.tempReduceOnlyPrevValue !== null) return { ...flags, reduceOnly: true }
  return { ...flags, reduceOnly: true, tempReduceOnlyPrevValue: flags.reduceOnly }
}

/**
 * tempReduceOnly 松开（keyup）：还原为激活前记录的值。必须由 keyup 主动触发，
 * 不能超时自动恢复——这是文档验收标准 3 明确要求的语义。
 */
export function releaseTempReduceOnly(flags: TradeModeFlags): TradeModeFlags {
  if (flags.tempReduceOnlyPrevValue === null) return flags
  return { ...flags, reduceOnly: flags.tempReduceOnlyPrevValue, tempReduceOnlyPrevValue: null }
}
