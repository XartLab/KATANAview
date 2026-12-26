// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import {
  D,
  dec,
  exitLegOf,
  NOTE_SEPARATOR,
  parseDec,
  type Account,
  type ExitLegName,
  type Order,
} from '@katanaview/ledger'
import type { CloseLeg } from './position-book'
import type { LiveReplay } from './position-close'

// 保护仓位（#1732 F3）的纯逻辑：一条仓位能不能挂止盈止损、对话框里填的价换成网关的 setProtection 输入、距均价多少跳、保本价。
// 照 2026-10-17 TradingView Paper Trading 实测的 Protect Position（右侧面板 Exits：TP、SL 各一个开关 + 价格 + ticks + Confirm / Discard）；
// 「设为开仓价」是 ATAS 的 Breakeven（help.atas.net chart-trader-for-classical-markets，2026-11-10 读自 #1732 调研第 37 行），这里只改价格框，仍要确认。
// 下单只经执行客户端发给服务里的网关（setProtection：方向、数量、在最新价哪一边都由网关判）。

export type ProtectRequest = { accountId: string; instrument: string; leg?: 'net' | 'long' | 'short' }

export function asProtectRequest(value: unknown): ProtectRequest | null {
  if (typeof value !== 'object' || value === null) return null
  const item = value as { accountId?: unknown; instrument?: unknown; leg?: unknown }
  if (typeof item.accountId !== 'string' || typeof item.instrument !== 'string') return null
  const leg: Pick<ProtectRequest, 'leg'> = item.leg === 'long' || item.leg === 'short' ? { leg: item.leg } : {}
  return { accountId: item.accountId, instrument: item.instrument, ...leg }
}

export type ProtectAvailability = { ok: boolean; why: string }

/**
 * 这条仓位能不能挂保护单：能经网关下单的回放账户（回放没结束）与本机模拟盘（场所装配了）。手工 / 导入账户没有场所；
 * OKX 模拟盘的永续持仓（净持仓与分腿都行）；别的交易所账户、OKX 现货仍只能随开仓单带。
 * live 跟平仓同一份（position-close.ts 的 routeOf）：按来源分的路由两处一起改。
 */
export function protectAvailability(
  legs: readonly CloseLeg[],
  account: Account | undefined,
  live: LiveReplay,
): ProtectAvailability {
  if (legs.length !== 1) return { ok: false, why: t`一次只能保护一条仓位` }
  const [leg] = legs
  const okx = account?.source === 'sim' && account.external?.provider === 'okx'
  if (leg.leg !== 'net' && !okx) return { ok: false, why: t`对冲账户的分腿还不能单独挂止盈止损` }
  if (dec(leg.qty).isZero()) return { ok: false, why: t`没有仓位` }
  if (!account) return { ok: false, why: t`没有这个账户` }
  if (account.archivedAt !== null) return { ok: false, why: t`账户已归档` }
  switch (account.source) {
    case 'replay':
      return live.accountId === account.id
        ? { ok: true, why: '' }
        : { ok: false, why: t`回放已经结束或暂停，这个回放账户不能再下单` }
    case 'manual':
    case 'import':
      return { ok: false, why: t`手工 / 导入账户只记成交，没有场所挂止盈止损` }
    case 'sim':
      if (!okx) return { ok: false, why: t`交易所不支持给已有持仓单独加止盈止损，要随开仓单一起带` }
      if (!leg.instrument.includes('-PERP.'))
        return { ok: false, why: t`现在只能给 OKX 永续合约的持仓单独挂止盈止损，现货要随开仓单一起带` }
      return live.tradable?.(account) === true
        ? { ok: true, why: '' }
        : { ok: false, why: t`交易所账户没连上，现在不能下单` }
    // 本机服务的模拟盘（#1108）：保护单跟平仓一样经网关，以前落到 default 被当成实盘
    case 'paper':
      return live.tradable?.(account) === true
        ? { ok: true, why: '' }
        : { ok: false, why: t`本机服务没装模拟盘场所，现在不能下单` }
    default:
      return { ok: false, why: t`实盘账户的下单还没接` }
  }
}

/** 对话框里一边的状态：开没开、价格框里的字。 */
export type LegDraft = { on: boolean; price: string }
export type ProtectDraft = Record<ExitLegName, LegDraft>

/** 从现有的保护单起草：有价的那一边勾上并填它的价。 */
export const draftFrom = (current: { takeProfit: string | null; stopLoss: string | null }): ProtectDraft => ({
  takeProfit: { on: current.takeProfit !== null, price: current.takeProfit ?? '' },
  stopLoss: { on: current.stopLoss !== null, price: current.stopLoss ?? '' },
})

/** 价格框里的字能不能用：正数。返回错误说明，能用是 null。 */
export function priceError(text: string): string | null {
  const typed = text.trim()
  if (!/^\d*\.?\d+$/.test(typed)) return t`价格要填正数`
  return dec(typed).gt(0) ? null : t`价格要大于 0`
}

/**
 * 草稿 → setProtection 的输入：勾着、价变了的写价；原来有、现在取消勾选的写 null（撤掉那一边）；没变的不给（网关不动它）。
 * 有一边的价不合法，返回那个错误；什么都没变返回空对象。
 */
export function protectionChange(
  current: { takeProfit: string | null; stopLoss: string | null },
  draft: ProtectDraft,
): { change: { takeProfit?: string | null; stopLoss?: string | null } } | { error: string; leg: ExitLegName } {
  const change: { takeProfit?: string | null; stopLoss?: string | null } = {}
  for (const leg of ['takeProfit', 'stopLoss'] as const) {
    const now = current[leg]
    const next = draft[leg]
    if (!next.on) {
      if (now !== null) change[leg] = null
      continue
    }
    const problem = priceError(next.price)
    if (problem) return { error: problem, leg }
    const typed = dec(next.price.trim())
    if (now === null || !typed.eq(dec(now))) change[leg] = typed.toFixed()
  }
  return { change }
}

/**
 * 价离开仓均价多少跳（照 TradingView Exits 面板里价格旁的 ticks 读数）：（价 − 均价）÷ 最小价位，取到 0.1 跳；
 * 价、均价、最小价位任一读不出（最小价位是 0 表示不知道）是 null，不猜。符号就是价在均价上方（+）还是下方（−），不按多空翻。
 */
export function ticksFromAvg(price: string, avgPrice: string | null, tickSize: string | undefined): number | null {
  const typed = parseDec(price.trim())
  const avg = avgPrice === null ? null : parseDec(avgPrice)
  const tick = tickSize === undefined ? null : parseDec(tickSize)
  if (!typed || !avg || !tick || !tick.gt(0) || !typed.gt(0)) return null
  return typed.minus(avg).div(tick).decimalPlaces(1, D.ROUND_HALF_EVEN).toNumber()
}

/** 「距均价 +12 跳」这样的读数；算不出写「—」。 */
export function ticksText(ticks: number | null): string {
  if (ticks === null) return '—'
  const body = Math.abs(ticks).toLocaleString('en-US', { maximumFractionDigits: 1 })
  return ticks === 0 ? t`在均价上` : ticks > 0 ? t`距均价 +${body} 跳` : t`距均价 −${body} 跳`
}

/**
 * 保本价（ATAS Breakeven：把止损移到入场价）：开仓均价按最小价位取整（均价常常带出比价位更细的小数，网关会拒「不是价位的整数倍」）。
 * 多头往上取、空头往下取，保证取整后止损在均价上不亏的一边；最小价位不知道就原样用均价。
 */
export function breakevenPrice(avgPrice: string, qty: string, tickSize: string | undefined): string {
  const avg = dec(avgPrice)
  const tick = tickSize === undefined ? null : parseDec(tickSize)
  if (!tick || !tick.gt(0)) return avg.toFixed()
  const mode = dec(qty).gt(0) ? D.ROUND_CEIL : D.ROUND_FLOOR
  return avg.div(tick).integerValue(mode).times(tick).toFixed()
}

export type ProtectChange = { takeProfit?: string | null; stopLoss?: string | null }
export type LegReadback = { leg: ExitLegName; remove: boolean; state: 'pending' | 'done' | 'failed'; why: string }

/**
 * 交易所账户：提交返回不算数，看台账里由场所回报写进来的订单。before 是提交前各订单号的备注。
 * 挂上 = 有这条腿的活委托、价是要的价、带着交易所的委托号；撤掉 = 原来那张不再活着。
 */
export function protectionReadback(
  orders: readonly Order[],
  before: ReadonlyMap<string, string>,
  target: ProtectRequest & { side: 'buy' | 'sell' },
  change: ProtectChange,
): LegReadback[] {
  const own = orders.filter(
    (order) =>
      order.accountId === target.accountId && order.instrument === target.instrument && order.side === target.side,
  )
  return (['takeProfit', 'stopLoss'] as const).flatMap((leg): LegReadback[] => {
    const price = change[leg]
    if (price === undefined) return []
    const type = leg === 'takeProfit' ? 'limit' : 'stop'
    // 场所拒掉的单备注整个换成了原因，认不出是出场单，按「提交后新出现的同类单」认
    const mine = own.filter((order) => order.type === type && (exitLegOf(order)?.leg === leg || !before.has(order.id)))
    const live = mine.filter((order) => order.state === 'working' || order.state === 'partial')
    const result = (state: LegReadback['state'], why = '') => [{ leg, remove: price === null, state, why }]
    const complaint = live.find(
      (order) => order.comment !== before.get(order.id) && order.comment.includes(NOTE_SEPARATOR),
    )
    if (price === null) {
      if (!live.some((order) => before.has(order.id))) return result('done')
    } else if (
      live.some((order) => {
        const at = leg === 'takeProfit' ? order.price : order.stopPrice
        const ref = order.exchangeOrderId
        return at !== null && dec(at).eq(dec(price)) && ref !== null && !ref.includes(':')
      })
    )
      return result('done')
    if (complaint) return result('failed', complaint.comment.slice(complaint.comment.indexOf(NOTE_SEPARATOR) + 1))
    const rejected = mine.find((order) => !before.has(order.id) && order.state === 'rejected')
    return rejected ? result('failed', rejected.comment) : result('pending')
  })
}
