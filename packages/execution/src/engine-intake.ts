// SPDX-License-Identifier: AGPL-3.0-only
import { dec, type Dec, type Side } from '@katanaview/ledger'
import { increasesPosition } from './risk/evaluate.ts'

// 引擎（Nautilus 下单策略）的下单意图在网关里多过的一关：实例额度和实例状态（#1490，ADR 0042 第 1 条）。
// 交易锁、0021 的账户限额照旧先过（gateway.ts），这里是新加的第三步。纯函数：数据由网关从台账取了传进来。

/** 拦下的是哪一项（给引擎回的 reject 帧的 check 就按它分）。 */
export type EngineRule = 'instance' | 'instance_state' | 'reduce_only' | 'max_position' | 'max_order_notional'

/** 网关收到的引擎调用方信息：服务从最近一帧快照和额度取的（不信引擎帧里自报的）。 */
export type EngineCall = {
  /** 实例编号；不带就拒（台账里每张引擎的单都要追得到是哪个实例下的）。 */
  instance?: string
  /** 实例眼下的状态；服务把「引擎说 paused 但服务记了回撤暂停」的写成 risk_paused，引擎还没报账户的写成 no_account。 */
  state?: string
  /** 实例额度里网关要用的两项；没设额度是 null（只查状态）。 */
  limits?: { maxPosition?: string | undefined; maxOrderNotional?: string | undefined } | null
  /** 引擎自己的委托号（台账 clientId）：重复来同一个号当作同一张单，不重复下。 */
  clientOrderId?: string
  /** 引擎声明这张单只减仓：会加仓就拒。 */
  reduceOnly?: boolean
  /** 本机模拟策略按账户成交收口，外部引擎仍独立记账。 */
  paperStrategy?: boolean
  protection?: 'takeProfit' | 'stopLoss'
}

/** 拦下了：哪一项，和给人看的原因要用的数（文字在 gateway.ts 里拼，界面文案的中文只放在那里）。 */
export type EngineBlock = {
  rule: EngineRule
  /** instance_state：实例的状态；max_position：成交后的仓位绝对值；max_order_notional：这张单的名义价值（算不出是 null）。 */
  value: string | null
  /** 额度里的上限（max_position、max_order_notional）。 */
  limit: string | null
}

/** 只有 running 能开仓；其余（暂停、风控暂停、只停开仓、已停、出错）只放行减仓。 */
export const entriesAllowed = (state: string | undefined): boolean => state === 'running'

export type EngineOrderFacts = {
  side: Side
  qty: Dec
  /** 参照价：限价单是限价，止损单是触发价，市价单是最新价；没有是 null。 */
  price: string | null
  contractSize: Dec
  /** 这个实例在这个品种上已有的净持仓（有符号）和还挂着的同向委托剩余量。 */
  net: Dec
  resting: Dec
  withinOriginal?: boolean
  shrinking?: boolean
}

/**
 * 实例这一关：reduce_only 声明、实例状态、最大仓位、单笔名义上限，依次判，第一项不过就返回。
 * 减仓的单永远放行（状态再差也要让它出场；单笔名义和仓位上限只管会加仓的单）。
 */
export function checkEngineOrder(call: EngineCall, facts: EngineOrderFacts): EngineBlock | null {
  const increases = increasesPosition(facts, facts.net, facts.resting)
  if (!increases) return null
  if (call.reduceOnly === true) return { rule: 'reduce_only', value: null, limit: null }
  if (!facts.shrinking && !entriesAllowed(call.state))
    return { rule: 'instance_state', value: call.state ?? null, limit: null }
  const limits = call.limits
  if (!limits || facts.withinOriginal) return null
  const signed = facts.side === 'buy' ? facts.qty : facts.qty.negated()
  const worst = facts.net.plus(facts.side === 'buy' ? facts.resting : facts.resting.negated()).plus(signed)
  if (limits.maxPosition !== undefined && worst.abs().gt(dec(limits.maxPosition)))
    return { rule: 'max_position', value: worst.abs().toFixed(), limit: limits.maxPosition }
  if (limits.maxOrderNotional === undefined) return null
  if (facts.price === null) return { rule: 'max_order_notional', value: null, limit: limits.maxOrderNotional }
  const notional = facts.qty.times(dec(facts.price)).times(facts.contractSize)
  if (notional.gt(dec(limits.maxOrderNotional)))
    return { rule: 'max_order_notional', value: notional.toFixed(), limit: limits.maxOrderNotional }
  return null
}
