// SPDX-License-Identifier: AGPL-3.0-only
// 出场单的标记（持仓上的止盈止损、括号单里的出场腿）：Gateway 下单时写进委托的备注，图上认线（止盈、止损各画成什么）时读回来。
// 写与读都在这一个文件里，备注的写法改了只改这里。

import { D, dec, type Dec } from './num.ts'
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

/** 出场单的标记：哪一条腿、是不是持仓上的保护单（相对括号单）。 */
export type ExitMark = { leg: ExitLegName; protection: boolean }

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
  const match = /^(bracket|held|emul):(.+)$/.exec(order.exchangeOrderId ?? '')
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
