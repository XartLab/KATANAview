// SPDX-License-Identifier: AGPL-3.0-only
import type { Account } from '@katanaview/ledger'
import type { Message, OrderRequest } from './types.ts'

// 打板草稿（#2453）进网关的判定，纯函数：只有人确认过的草稿、只有本机 A 股模拟账户、只收买入限价单。
// 判在网关里（gateway.ts 的 placeLimitUp 第一步），界面和服务上层漏判也过不去；之后照走 placeChecked（交易锁、账户限额、资金、A 股规则）。

/** 确认凭据：哪张草稿、人看的是第几版、什么时候点的。只有 limitup.confirm 那条路造它。 */
export type LimitUpApproval = { draft: string; version: number; confirmedAt: number }

export type LimitUpBlock = { code: 'actor' | 'account' | 'venue' | 'invalid'; rule: string; message: Message }

const confirmed = (approval: unknown): approval is LimitUpApproval => {
  if (typeof approval !== 'object' || approval === null) return false
  const { draft, version, confirmedAt } = approval as Partial<LimitUpApproval>
  return (
    typeof draft === 'string' &&
    draft.length > 0 &&
    Number.isInteger(version) &&
    version! >= 1 &&
    typeof confirmedAt === 'number' &&
    Number.isFinite(confirmedAt) &&
    confirmedAt > 0
  )
}

/** 拦下的原因；null 是放行。venue 是网关给这个账户找到的场所。 */
export function limitUpBlock(
  request: Partial<OrderRequest>,
  approval: unknown,
  account: Account | undefined,
  venue: { id: string; source: string; provider?: string } | undefined,
): LimitUpBlock | null {
  if (!confirmed(approval))
    return {
      code: 'actor',
      rule: 'limitup.unconfirmed',
      message: /*i18n*/ { id: 'execution.limitUp.unconfirmed', message: '这张打板草稿没有人确认，不下单' },
    }
  if (!account)
    return {
      code: 'account',
      rule: 'limitup.account',
      message: /*i18n*/ { id: 'execution.account.notFound', message: '没有这个账户' },
    }
  if (account.source !== 'paper' || account.paper?.market !== 'ashare' || account.external)
    return {
      code: 'account',
      rule: 'limitup.account',
      message: /*i18n*/ {
        id: 'execution.limitUp.paperOnly',
        message: '打板只进本机 A 股模拟账户，「{name}」不是，没有下单',
        values: { name: account.name },
      },
    }
  if (!venue || venue.id !== 'paper' || venue.source !== 'paper' || venue.provider !== undefined)
    return {
      code: 'venue',
      rule: 'limitup.venue',
      message: /*i18n*/ { id: 'execution.limitUp.venue', message: '本机模拟盘没有装配，没有下单' },
    }
  if (
    request.side !== 'buy' ||
    request.type !== 'limit' ||
    (request.tif !== undefined && request.tif !== 'GTC') ||
    request.reduceOnly === true
  )
    return {
      code: 'invalid',
      rule: 'limitup.order',
      message: /*i18n*/ { id: 'execution.limitUp.buyLimitOnly', message: '打板只下买入限价单' },
    }
  return null
}
