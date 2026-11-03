// SPDX-License-Identifier: AGPL-3.0-only
// 出场单的标记（持仓上的止盈止损、括号单里的出场腿）：Gateway 下单时把标记写进委托的备注（commentMark），图上认线（止盈、止损各画成什么）时读回来。
// 写与读都在这一个文件里，标记的写法改了只改这里。认线只看标记的 id：用户自己写的备注、旧台账里没有标记的委托都不是出场单。
import type { Message } from './types.ts'

/** 持仓上的保护单（setProtection 挂的）与括号单里的出场单，标记的种类。 */
export type LegTag = 'protection' | 'bracket'
export type ExitLegName = 'takeProfit' | 'stopLoss'

/** 出场腿的名字，如「止盈」。 */
export const EXIT_LEG_NAME: Record<ExitLegName, Message> = {
  takeProfit: /*i18n*/ { id: 'ledger.leg.takeProfit', message: '止盈' },
  stopLoss: /*i18n*/ { id: 'ledger.leg.stopLoss', message: '止损' },
}

const LEG_COMMENTS: Record<LegTag, Record<ExitLegName, Message>> = {
  protection: {
    takeProfit: /*i18n*/ { id: 'newdata.ledger.leg.protection.takeProfit', message: '保护单：止盈' },
    stopLoss: /*i18n*/ { id: 'newdata.ledger.leg.protection.stopLoss', message: '保护单：止损' },
  },
  bracket: {
    takeProfit: /*i18n*/ { id: 'newdata.ledger.leg.bracket.takeProfit', message: '括号单：止盈' },
    stopLoss: /*i18n*/ { id: 'newdata.ledger.leg.bracket.stopLoss', message: '括号单：止损' },
  },
}

/** 出场单的备注标记，如「保护单：止盈」；下单时当作 comment 交给台账。 */
export const legComment = (tag: LegTag, leg: ExitLegName): Message => LEG_COMMENTS[tag][leg]

/** 这张委托是不是出场单：是，哪一条腿、是不是持仓上的保护单（相对括号单）；不是 null。 */
export function exitLegOf(order: { commentMark?: Message }): { leg: ExitLegName; protection: boolean } | null {
  const id = order.commentMark?.id
  if (id === undefined) return null
  for (const tag of ['protection', 'bracket'] as const)
    for (const leg of ['takeProfit', 'stopLoss'] as const)
      if (id === LEG_COMMENTS[tag][leg].id) return { leg, protection: tag === 'protection' }
  return null
}
