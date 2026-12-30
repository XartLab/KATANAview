// SPDX-License-Identifier: AGPL-3.0-only
// 出场单的标记（持仓上的止盈止损、括号单里的出场腿）：Gateway 下单时写进委托的备注，图上认线（止盈、止损各画成什么）时读回来。
// 写与读都在这一个文件里，备注的写法改了只改这里。

import { D, dec, parseDec, type Dec } from './num.ts'
import type { Order } from './types.ts'

/** 持仓上的保护单（setProtection 挂的）与括号单里的出场单，备注的前缀。 */
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 写进订单备注的存档标记，读回时按全等认线，不随界面语言变
export const PROTECTION_TAG = '保护单' as const
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
export const BRACKET_TAG = '括号单' as const

export type ExitLegName = 'takeProfit' | 'stopLoss'
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上，是备注的一部分
export const EXIT_LEG_TEXT: Record<ExitLegName, string> = { takeProfit: '止盈', stopLoss: '止损' }

/** 出场单的备注，如「保护单：止盈」。 */
export const legComment = (tag: typeof PROTECTION_TAG | typeof BRACKET_TAG, leg: ExitLegName): string =>
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上，是备注的一部分
  `${tag}：${EXIT_LEG_TEXT[leg]}`

/** 服务重启后没能接着撮合、被撤掉的单，备注都以这句开头；界面据此提醒哪个仓位没有止损了。 */
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 订单备注是存档文字，不随界面语言变
export const RESTART_LOST = '服务重启后'

/** 保护单触发参考价模式（ATAS #843）：最新成交价、标记价或买卖一价。 */
export type ProtectionWatchMode = 'last' | 'mark' | 'bid_ask'
export const PROTECTION_WATCH_MODES: readonly ProtectionWatchMode[] = ['last', 'mark', 'bid_ask']

/** 出场单的标记：哪一条腿、是不是持仓上的保护单（相对括号单），以及可选的触发监控价模式。 */
export type AutoStop = {
  trailing?: { unit: 'ticks' | 'percent'; distance: string; step: string } | undefined
  breakeven?: { unit: 'ticks' | 'percent'; after: string; offset: string } | undefined
}
export function validAutoStop(value: unknown): value is AutoStop {
  if (!value || typeof value !== 'object') return false
  const { trailing: t, breakeven: b } = value as AutoStop
  function valid(unit: unknown, raw: unknown, zero = false) {
    const n = typeof raw === 'string' ? parseDec(raw) : null
    return !!n && (zero ? n.gte(0) : n.gt(0)) && (unit === 'ticks' ? n.isInteger() : unit === 'percent' && n.lt(100))
  }
  if (t !== undefined && (!valid(t?.unit, t?.distance) || !valid(t?.unit, t?.step))) return false
  if (
    b !== undefined &&
    (!valid(b?.unit, b?.after) || !valid(b?.unit, b?.offset, true) || parseDec(b.offset)!.gte(b.after))
  )
    return false
  return !!(t || b)
}
export type ExitMark = {
  leg: ExitLegName
  protection: boolean
  watchMode?: ProtectionWatchMode
  auto?: AutoStop
  breakevenDone?: boolean
  /** 移动止损的起点：开仓均价（开规则时已经走完的格子不算，起点往前挪）和当时的止损价。 */
  trailFrom?: { price: string; stop: string }
  /** 手动改过这组保护单，暂停自动规则并保留参数。 */
  watching?: boolean
  /** 自动改单被场所拒绝的原因。 */
  fault?: string
}

/**
 * 这张委托是不是出场单：不是 null。只认下单时写的标记（Order.exit）。没有标记的旧单才看备注，而且只看网关自己下的
 * （没有意图）：用户自己在备注里填「保护单：止损」不算。
 */
export function exitLegOf(order: Pick<Order, 'comment'> & Partial<Pick<Order, 'exit' | 'intentId'>>): ExitMark | null {
  if (order.exit) return order.exit
  if (order.intentId) return null
  for (const tag of [PROTECTION_TAG, BRACKET_TAG] as const)
    for (const leg of ['takeProfit', 'stopLoss'] as const)
      if (order.comment === legComment(tag, leg)) return { leg, protection: tag === PROTECTION_TAG }
  return null
}

/**
 * 括号单的腿（入场单上的止盈止损）指着的入场单：网关把腿的委托号记成 bracket:<入场单>（场所认的），或 held: / emul:<入场单>（网关代管）。
 * 认腿按委托号的前缀，不按备注（结束的腿备注会被写成撤单理由）。不是括号单的腿是 null。
 */
export function bracketEntryOf(order: { exchangeOrderId: string | null; parentId?: string | null }): string | null {
  const match = /^(bracket|held|emul):(.+?)(?:#\d+)?$/.exec(order.exchangeOrderId ?? '')
  return match ? (order.parentId ?? match[2] ?? null) : null
}

/**
 * 这张出场单现在真的护着多少仓位：剩余量；入场单带的止盈止损只护住入场单成交了的部分（没成交的买单，它的止损护不住原有的仓位）。
 * parent 是 parentId 指着的那张单。
 */
export function guardedQty(
  order: Pick<Order, 'side' | 'qty' | 'filledQty'>,
  parent: Pick<Order, 'side' | 'filledQty'> | undefined,
): Dec {
  const left = dec(order.qty).minus(dec(order.filledQty))
  return parent && parent.side !== order.side ? D.min(left, dec(parent.filledQty)) : left
}

/** 这张单是不是护着这个仓位的止损：止损类、同品种、方向与仓位相反。只看这几样，手动另下的止损、在交易所那边下的也算。 */
export function stopGuards(
  order: { instrument: string; side: string; type: string },
  position: { instrument: string; leg: string; qty: string },
): boolean {
  const short = position.leg === 'short' || position.qty.startsWith('-')
  return (
    (order.type === 'stop' || order.type === 'stop_limit') &&
    order.instrument === position.instrument &&
    order.side === (short ? 'buy' : 'sell')
  )
}

type Hanging = {
  id: string
  instrument: string
  side: string
  qty: string
  filledQty: string
  exchangeOrderId?: string | null
}

/**
 * 一张没确认只减仓的挂单，照眼下的仓位，成交后最多会反向（没有仓位时是新）开出多少；不会超过仓位是 '0'。
 * 按最坏的算：同方向的别的挂单先成交、先占掉仓位；二选一的一组（bracket:、oco:）只算一张。双向持仓认不出它平的是哪条腿，按整张算。
 */
export function reverseQty(
  order: Hanging,
  live: readonly Hanging[],
  positions: readonly { instrument: string; leg: string; qty: string }[],
): string {
  const rest = (item: Hanging) => dec(item.qty).minus(item.filledQty)
  const rows = positions.filter((row) => row.instrument === order.instrument && !dec(row.qty).isZero())
  if (rows.some((row) => row.leg !== 'net')) return rest(order).toFixed()
  const net = rows.reduce((sum, row) => sum.plus(row.qty), dec('0'))
  const closable = D.max(0, order.side === 'sell' ? net : net.negated())
  const groupOf = (item: Hanging) => {
    const tag = item.exchangeOrderId ?? ''
    // OCO 的第一张没有标记，别的指着它
    return tag.startsWith('oco:') ? tag.slice(4) : tag.startsWith('bracket:') ? tag : item.id
  }
  const others = new Map<string, Dec>()
  for (const item of live)
    if (item.instrument === order.instrument && item.side === order.side && groupOf(item) !== groupOf(order))
      others.set(groupOf(item), D.max(others.get(groupOf(item)) ?? 0, rest(item)))
  const total = [...others.values()].reduce((sum, qty) => sum.plus(qty), rest(order))
  return D.max(0, D.min(rest(order), total.minus(closable))).toFixed()
}

/** 交易所算法单拆出来、已经挂到父单名下的子单。算在途、占用和可撤时只看父单，不能两边都算。 */
export const isSliceChild = (order: Pick<Order, 'algoId' | 'parentId'>) => !!order.algoId && !!order.parentId
