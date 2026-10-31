// SPDX-License-Identifier: AGPL-3.0-only
// 出场单的标记（持仓上的止盈止损、括号单里的出场腿）：Gateway 下单时写进委托的备注，图上认线（止盈、止损各画成什么）时读回来。
// 写与读都在这一个文件里，备注的写法改了只改这里。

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

/** 这张委托是不是出场单：是，哪一条腿、是不是持仓上的保护单（相对括号单）；不是 null。 */
export function exitLegOf(order: { comment: string }): { leg: ExitLegName; protection: boolean } | null {
  for (const tag of [PROTECTION_TAG, BRACKET_TAG] as const)
    for (const leg of ['takeProfit', 'stopLoss'] as const)
      if (order.comment === legComment(tag, leg)) return { leg, protection: tag === PROTECTION_TAG }
  return null
}
