// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'

// 下单策略实例的额度（#1479，ADR 0042 第 2、3 条）：最大仓位、单笔名义上限、回撤线，由本机服务存和校验，前端和引擎都不能自己改。
// 这里是纯函数（界面和服务共用，不碰 Node 与 DOM）：额度的形状、放宽的判定、改额度的结果（收紧立刻生效，放宽进冷却）、回撤的算法。
// 放宽与冷却照 0021（packages/execution/src/risk/relax.ts、actions.ts）：任何一项调高就是放宽（更大 = 更宽），放宽要冷却，收紧和新增立即生效，
// 收紧时待生效的放宽作废，同一条再放宽时旧的作废、冷却重新计时。冷却的时长不在这里写：用 execution 里的 COOLDOWN_MS，由服务传进来（只有一个出处）。
// 和 0021 的两处不同（#1479 的 PR 里写了）：冷却到点后自动生效，不再要求第二次确认；没有「7 天不确认就作废」，因为不需要确认。

const DECIMAL = /^(0|[1-9]\d{0,17})(\.\d{1,18})?$/

/** 正的十进制字符串（同台账：金额与数量都是字符串，不经浮点）。 */
const positive = z
  .string()
  .regex(DECIMAL, 'must be a decimal number')
  .refine((text) => /[1-9]/.test(text), 'must be greater than 0')

export const instanceBudgetSchema = z
  .object({
    /** 最大仓位（数量）。 */
    maxPosition: positive,
    /** 单笔名义上限（账户币种）。 */
    maxOrderNotional: positive,
    /** 回撤线（账户币种）：实例的回撤（盈亏从高点回落了多少）碰到它就暂停。 */
    drawdownStop: positive,
  })
  .strict()

export type InstanceBudget = z.output<typeof instanceBudgetSchema>
export const BUDGET_FIELDS = ['maxPosition', 'maxOrderNotional', 'drawdownStop'] as const

// ---- 十进制算术（BigInt 放大，不经浮点；桥上的数是 Nautilus 写的十进制，形如 -12.30） ----

const places = (text: string) => (text.includes('.') ? text.length - text.indexOf('.') - 1 : 0)

function scaled(text: string, scale: number): bigint {
  const negative = text.startsWith('-')
  const [whole = '0', fraction = ''] = (negative ? text.slice(1) : text).split('.')
  const digits = BigInt(`${whole}${fraction.padEnd(scale, '0')}`)
  return negative ? -digits : digits
}

function written(value: bigint, scale: number): string {
  const sign = value < 0n ? '-' : ''
  const digits = (value < 0n ? -value : value).toString().padStart(scale + 1, '0')
  if (scale === 0) return `${sign}${digits}`
  const fraction = digits.slice(-scale).replace(/0+$/, '')
  return `${sign}${digits.slice(0, -scale)}${fraction ? `.${fraction}` : ''}`
}

/** 十进制字符串比较：-1、0、1。读不出的（不是十进制）当 0。 */
export function compareDecimal(a: string, b: string): -1 | 0 | 1 {
  if (!/^-?\d+(\.\d+)?$/.test(a) || !/^-?\d+(\.\d+)?$/.test(b)) return 0
  const scale = Math.max(places(a), places(b))
  const diff = scaled(a, scale) - scaled(b, scale)
  return diff < 0n ? -1 : diff > 0n ? 1 : 0
}

function combine(a: string, b: string, sign: 1n | -1n): string {
  const scale = Math.max(places(a), places(b))
  return written(scaled(a, scale) + sign * scaled(b, scale), scale)
}
export const addDecimal = (a: string, b: string): string => combine(a, b, 1n)
export const subtractDecimal = (a: string, b: string): string => combine(a, b, -1n)

/** 额度是否一样。 */
export const sameBudget = (a: InstanceBudget, b: InstanceBudget): boolean =>
  BUDGET_FIELDS.every((field) => compareDecimal(a[field], b[field]) === 0)

/** 从 old 改成 next 是不是放宽：old 为 null 是新增，不算放宽；任何一项调高就是放宽（照 0021 的 isLoosening：只有「更大 = 更宽」一种方向）。 */
export function isLooseningBudget(old: InstanceBudget | null, next: InstanceBudget): boolean {
  if (old === null) return false
  return BUDGET_FIELDS.some((field) => compareDecimal(next[field], old[field]) > 0)
}

// ---- 改额度 ----

/** 待生效的放宽：旧额度继续管用，到 effectiveAt 才换。 */
export type PendingBudget = { budget: InstanceBudget; createdAt: number; effectiveAt: number }
export type BudgetRecord = { budget: InstanceBudget | null; pending: PendingBudget | null }
export const EMPTY_BUDGET: BudgetRecord = { budget: null, pending: null }

export type BudgetChange =
  | { ok: true; record: BudgetRecord; effect: 'applied' | 'pending'; effectiveAt?: number }
  | { ok: false; message: string }

/** 到点的放宽换上去（读之前先过一遍；服务每收到一帧也过一遍）。 */
export function settleBudget(record: BudgetRecord, now: number): BudgetRecord {
  const { pending } = record
  return pending && now >= pending.effectiveAt ? { budget: pending.budget, pending: null } : record
}

/**
 * 改额度：新增和收紧立刻生效（待生效的放宽作废）；放宽进待生效，冷却 cooldownMs 后自动生效（旧额度继续管用）；
 * 和现在一样的不算改动（只是顺手取消待生效的放宽的话，也要有变化才行，所以直接拒）。
 */
export function applyBudgetChange(
  input: BudgetRecord,
  next: InstanceBudget,
  now: number,
  cooldownMs: number,
): BudgetChange {
  const record = settleBudget(input, now)
  const { budget } = record
  if (budget === null) return { ok: true, record: { budget: next, pending: null }, effect: 'applied' }
  if (sameBudget(budget, next))
    return { ok: false, message: 'the budget is the same as the current one; nothing to change' }
  if (!isLooseningBudget(budget, next)) return { ok: true, record: { budget: next, pending: null }, effect: 'applied' }
  const effectiveAt = now + cooldownMs
  return {
    ok: true,
    record: { budget, pending: { budget: next, createdAt: now, effectiveAt } },
    effect: 'pending',
    effectiveAt,
  }
}

// ---- 回撤 ----

/** 实例的盈亏高点；null 是还没见过（下一帧起算：从恢复或服务启动那一刻起量，不追溯）。 */
export type DrawdownTrack = { peak: string }

/**
 * 回撤 = 盈亏的高点减当前盈亏（不小于 0）。每帧传入当前盈亏（已实现加浮动），返回新的高点和回撤。
 * 高点从第一次见到这个实例（或恢复后第一帧）起算。
 */
export function stepDrawdown(track: DrawdownTrack | null, pnl: string): { track: DrawdownTrack; drawdown: string } {
  const peak = track === null || compareDecimal(pnl, track.peak) > 0 ? pnl : track.peak
  return { track: { peak }, drawdown: subtractDecimal(peak, pnl) }
}

/** 一个实例的盈亏：它名下（strategyId 等于实例 id）所有持仓的已实现加浮动，没写的当 0。 */
export function instancePnl(
  positions: readonly { strategyId: string; realizedPnl: string | null; unrealizedPnl: string | null }[],
  instanceId: string,
): string {
  let total = '0'
  for (const position of positions) {
    if (position.strategyId !== instanceId) continue
    total = addDecimal(addDecimal(total, position.realizedPnl ?? '0'), position.unrealizedPnl ?? '0')
  }
  return total
}

// ---- 服务推给界面的 ----

/** 一个实例的额度状态（engine.watch 的 view.budgets 里，按实例 id）。 */
export type EngineBudgetState = {
  /** 生效的额度；没设过是 null。 */
  budget: InstanceBudget | null
  /** 待生效的放宽（冷却中）。 */
  pending: { budget: InstanceBudget; effectiveAt: number } | null
  /** 眼下的回撤；还没算过是 null。 */
  drawdown: string | null
  /** 服务因为回撤碰线把它暂停了（要人手动恢复）；没有是 null。 */
  riskPaused: { at: number; drawdown: string; line: string } | null
}

/** 改额度的结果。 */
export type EngineBudgetResult =
  | { ok: true; effect: 'applied' | 'pending'; effectiveAt?: number }
  | { ok: false; message: string }
