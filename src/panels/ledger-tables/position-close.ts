// SPDX-License-Identifier: AGPL-3.0-only
import type { ExecutionClient, ExecutionResult, FlattenResult } from '../../execution/client'
import { msg, plural, t } from '@lingui/core/macro'
import type { MessageDescriptor } from '@lingui/core'
import { canon, dec, type Account, type Side } from '@katanaview/ledger'
import { manualTradingBlocked, manualTradingText } from '../kit/manual-trading'
import type { CloseLeg } from './position-book'

// 仓位簿的平仓、反手、全平（#349 第 1 个 PR）的纯逻辑：一行（或选中的几行）底下的仓位，各自能不能平、怎么平。
// 能平的只有回放账户（回放没结束）：经执行客户端发给服务里的网关市价平，先撤这个品种的挂单（决策记录 0016）。
// 手工、导入账户没有场所、台账只记已经发生的成交，所以不下单：打开「补录成交」，预填反方向、同数量，价格由用户填实际成交价。
// 模拟盘账户（OKX）经网关发只减仓的市价单（#407）；实盘账户下单还没接，灰着写原因。
// 行为出处（读取日期 2026-10-17）：ATAS 仓位表行尾的 Close 链接（#232 实测）、平仓 = 平掉并撤这个品种的挂单（help.atas.net
// trading-from-chart / chart-trader-for-classical-markets）、反手 = 平掉再反向开同样多；TradingView 仓位页点 Close 平仓、
// 右键仓位选 Reverse Position（tradingview.com/charting-library-docs/latest/trading_terminal/trading-concepts/positions/）。
// 界面照 2026-10-17 TradingView Paper Trading 实测：行尾 ✎（保护）与 ×（平仓）；平仓框一行持仓摘要加「部分平仓」勾选；
// 反手框一句确认；确认开关是图表设置 › Trading 的 One-tap trading（默认关，即默认弹确认）。

export type CloseAction = 'close' | 'reverse'

/** 确认框要的：做什么、平哪几条。 */
export type CloseRequest = { action: CloseAction; legs: CloseLeg[] }

export function asCloseRequest(value: unknown): CloseRequest | null {
  if (typeof value !== 'object' || value === null) return null
  const item = value as { action?: unknown; legs?: unknown }
  if ((item.action !== 'close' && item.action !== 'reverse') || !Array.isArray(item.legs)) return null
  return { action: item.action, legs: item.legs as CloseLeg[] }
}
/** 动作的名字：消息描述符（显示处用 i18n._ 翻）。 */
export const ACTION_NAME: Record<CloseAction, MessageDescriptor> = { close: msg`平仓`, reverse: msg`反手` }

/** gateway：经服务里的网关下市价单；ledger：补录成交（不下单）；blocked：平不了，reason 说为什么。 */
export type CloseRoute = 'gateway' | 'ledger' | 'blocked'

export type PlannedLeg = {
  leg: CloseLeg
  accountName: string
  route: CloseRoute
  /** blocked 的原因；别的路线为空。 */
  reason: string
  /** 要下 / 要补录的方向（和持仓相反）与数量（反手是持仓的两倍）。 */
  side: Side
  qty: string
}

/** 现在能下单的回放账户（回放没结束）的 id；没有是 null。 */
export type LiveReplay = {
  accountId: string | null
  /** 交易所账户（模拟盘）现在能不能经网关下单（场所装配了、账户通道连着）；不给就都不能（#407）。 */
  tradable?: (account: Account) => boolean
}

function routeOf(account: Account | undefined, live: LiveReplay): { route: CloseRoute; reason: string } {
  if (!account) return { route: 'blocked', reason: t`没有这个账户` }
  if (account.archivedAt !== null) return { route: 'blocked', reason: t`账户已归档` }
  switch (account.source) {
    case 'replay':
      return live.accountId === account.id
        ? { route: 'gateway', reason: '' }
        : { route: 'blocked', reason: t`回放已经结束或暂停，这个回放账户不能再下单` }
    case 'manual':
    case 'import':
      return { route: 'ledger', reason: '' }
    case 'sim':
      return live.tradable?.(account) === true
        ? { route: 'gateway', reason: '' }
        : { route: 'blocked', reason: t`模拟盘账户没连上，现在不能下单` }
    default:
      return { route: 'blocked', reason: t`实盘账户的下单还没接` }
  }
}

/** 一条仓位的去向。对冲账户的分腿（多头腿、空头腿）Gateway 还不会分腿平，灰着。 */
export function planLeg(
  leg: CloseLeg,
  action: CloseAction,
  accounts: ReadonlyMap<string, Account>,
  live: LiveReplay,
): PlannedLeg {
  const account = accounts.get(leg.accountId)
  const held = dec(leg.qty)
  const size = held.abs()
  const planned = {
    leg,
    accountName: account?.name ?? leg.accountId,
    side: (held.gt(0) ? 'sell' : 'buy') as Side,
    qty: canon(action === 'reverse' ? size.times(2) : size),
  }
  if (leg.leg !== 'net') return { ...planned, route: 'blocked', reason: t`对冲账户的分腿还不能单独平` }
  if (held.isZero()) return { ...planned, route: 'blocked', reason: t`没有仓位` }
  const routed = routeOf(account, live)
  // A 股不做手动交易（#2396）：经网关平的路走不通（网关会拒），灰着写原因；手工、导入账户补录成交不是下单，照旧
  if (routed.route === 'gateway' && manualTradingBlocked(leg.instrument))
    return { ...planned, route: 'blocked', reason: manualTradingText() }
  return { ...planned, ...routed }
}

/** 同一条（账户，品种，腿）只留一份：选了分组行又选了它下面的子行时不会平两次。 */
export function uniqueLegs(legs: readonly CloseLeg[]): CloseLeg[] {
  const seen = new Set<string>()
  return legs.filter((leg) => {
    const key = `${leg.accountId}\u0000${leg.instrument}\u0000${leg.leg}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function planClose(
  legs: readonly CloseLeg[],
  action: CloseAction,
  accounts: ReadonlyMap<string, Account>,
  live: LiveReplay,
): PlannedLeg[] {
  return uniqueLegs(legs).map((leg) => planLeg(leg, action, accounts, live))
}

export type CloseAvailability = { ok: boolean; why: string }

/**
 * 这批仓位的「平仓」按钮能不能点：只要有一条能平（经 Gateway 或补录）就能点；全灰时写第一条的原因。
 * 反手只对恰好一条仓位有意义（多条的净方向不同、没法一起反手）。
 */
export function availability(plans: readonly PlannedLeg[], action: CloseAction): CloseAvailability {
  if (plans.length === 0) return { ok: false, why: t`没有仓位` }
  if (action === 'reverse' && plans.length > 1) return { ok: false, why: t`反手一次只能反一条仓位` }
  const open = plans.find((plan) => plan.route !== 'blocked')
  return open ? { ok: true, why: '' } : { ok: false, why: plans[0].reason }
}

/**
 * 把能经 Gateway 下的那几条交出去（锁、校验、撤单都在 Gateway 里）：平仓是一批一起全平，反手是单条。
 * 返回结果和已交出去的条数；ledger 与 blocked 的不在这里做，由界面告诉用户。
 */
export async function runClose(
  execution: ExecutionClient,
  action: CloseAction,
  plans: readonly PlannedLeg[],
): Promise<{ result: ExecutionResult; sent: number }> {
  const routed = plans.filter((plan) => plan.route === 'gateway')
  if (action === 'reverse') {
    const [only] = routed
    if (routed.length !== 1)
      return { result: { ok: false, code: 'invalid', message: t`反手一次只能反一条仓位` }, sent: 0 }
    const result = await execution.reverse(only.leg.accountId, only.leg.instrument)
    return { result, sent: result.ok ? 1 : 0 }
  }
  const result: FlattenResult = await execution.flatten(
    routed.map((plan) => ({ accountId: plan.leg.accountId, instrument: plan.leg.instrument })),
  )
  return { result, sent: (result.legs ?? []).filter((leg) => leg.ok).length }
}

/** 提交之后给用户看的一句话：市价单要等回放里的下一笔成交才成交，所以说「已提交」，不说「已平」。 */
export function sentText(action: CloseAction, sent: number, exchange = false): string {
  if (exchange)
    return action === 'reverse'
      ? t`反手单已提交，等交易所成交`
      : t`${plural(sent, { one: '平仓单已提交，等交易所成交', other: '# 条仓位的平仓单已提交，等交易所成交' })}`
  return action === 'reverse'
    ? t`反手单已提交，回放到下一笔成交时成交`
    : sent > 1
      ? t`${plural(sent, { other: '# 条仓位的平仓单已提交，回放到下一笔成交时成交' })}`
      : t`平仓单已提交，回放到下一笔成交时成交`
}

/** 部分平仓填的数量能不能用：必须是正数、小于持仓（等于持仓就是全平，不用勾部分平仓）。返回错误说明，合法返回 null。 */
export function partialError(held: string, text: string): string | null {
  const typed = text.trim()
  if (typed === '' || !/^\d*\.?\d+$/.test(typed)) return t`数量要填正数`
  const qty = dec(typed)
  if (qty.lte(0)) return t`数量要大于 0`
  if (qty.gte(dec(held).abs())) return t`部分平仓的数量要小于仓位；全平请取消勾选`
  return null
}

/** 部分平仓：下一张反向市价单，数量是填的那部分；不撤挂单（和 TradingView 的 Partial close 一样只减仓）。 */
export function runPartial(execution: ExecutionClient, plan: PlannedLeg, qty: string): Promise<ExecutionResult> {
  return execution.place({
    account: plan.leg.accountId,
    instrument: plan.leg.instrument,
    side: plan.side,
    type: 'market',
    qty: canon(dec(qty)),
    // 订单备注写进订单（数据），不随界面语言变：仍是中文字面量。
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 订单备注是写下去的数据，不翻
    comment: '部分平仓',
  })
}
