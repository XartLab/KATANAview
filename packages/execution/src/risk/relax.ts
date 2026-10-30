// SPDX-License-Identifier: AGPL-3.0-only
import { dec } from '@katanaview/ledger'
import { COOLDOWN_MS, PENDING_TTL_MS, type Limit, type LimitAction } from './types.ts'

// 什么算「放宽」（决策记录 0021）：让交易更自由的任何改动。放宽要冷却，收紧和新增立即生效（照 RTS 12D：降低立即实施，调高要冷却）。
// 每个字段定好方向，只有「更大 = 更宽」一种：判不出方向的字段不存在，所以不会漏判。

const ACTION_RANK: Record<LimitAction, number> = { notify: 0, reduceOnly: 1, lock: 2 }
export const actionRank = (action: LimitAction): number => ACTION_RANK[action]

/**
 * 从 old 改成 next 是不是放宽：
 * - old 为 null 是新增，不算放宽（立即生效）；next 为 null 是删除，算放宽；
 * - 上限调高（日亏、日盈上限、连亏笔数、笔数、敞口、集中度，日盈上限调高也是放宽：更晚才锁住自己）、亏损阈值调高（更少的亏才算一次连亏）、
 *   动作变弱（锁定 → 只许减仓 → 仅通知）：任何一项成立就是放宽。
 */
export function isLoosening(old: Limit | null, next: Limit | null): boolean {
  if (old === null) return false
  if (next === null) return true
  if (old.kind !== next.kind || old.accountId !== next.accountId) return true
  if (dec(next.value).gt(dec(old.value))) return true
  if (actionRank(next.action) < actionRank(old.action)) return true
  return dec(next.lossThreshold ?? '0').gt(dec(old.lossThreshold ?? '0'))
}

/** 两条限额的内容一样（改了等于没改）。 */
export function sameLimit(a: Limit, b: Limit): boolean {
  return (
    a.kind === b.kind &&
    a.accountId === b.accountId &&
    dec(a.value).eq(dec(b.value)) &&
    a.action === b.action &&
    dec(a.lossThreshold ?? '0').eq(dec(b.lossThreshold ?? '0'))
  )
}

/** 一条放宽的时间窗：冷却到 confirmableAt 才能确认，expiresAt 过了作废（限额和实例额度共用这一处，决策记录 0021、0042）。 */
export type RelaxWindow = { confirmableAt: number; expiresAt: number }

export const relaxWindow = (now: number): RelaxWindow => ({
  confirmableAt: now + COOLDOWN_MS,
  expiresAt: now + PENDING_TTL_MS,
})

/** 待生效的放宽眼下处在哪一段：冷却中、可以确认、已作废。 */
export function relaxPhase(window: RelaxWindow, now: number): 'cooling' | 'confirmable' | 'expired' {
  if (window.expiresAt <= now) return 'expired'
  return now < window.confirmableAt ? 'cooling' : 'confirmable'
}
