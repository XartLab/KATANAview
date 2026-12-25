// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'

// 下单策略实例的额度（#1479，ADR 0042 第 2、3 条）：最大仓位、单笔名义上限、回撤线，由本机服务存和校验，前端和引擎都不能自己改。
// 这里是纯函数（界面和服务共用，不碰 Node 与 DOM）：额度的形状、放宽的判定、改额度的结果（收紧立刻生效，放宽进冷却）、回撤的算法。
// 放宽与冷却完全照 0021（packages/execution/src/risk/relax.ts、actions.ts）：任何一项调高就是放宽（更大 = 更宽），收紧和新增立即生效；
// 放宽进待生效，旧额度继续管用，冷却后要用户再确认一次才换，过期作废；收紧时待生效的放宽作废，同一条再放宽时旧的作废、冷却重新计时。
// 冷却与作废的时间窗不在这里写：用 execution 的 relaxWindow、relaxPhase（0021 的那一份），由服务传进来（RelaxRules），只有一个出处。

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

/** 放宽的时间窗规则（execution 的 relaxWindow 与 relaxPhase，由服务传进来）。 */
export type RelaxRules = {
  span(now: number): { confirmableAt: number; expiresAt: number }
  phase(span: { confirmableAt: number; expiresAt: number }, now: number): 'cooling' | 'confirmable' | 'expired'
}

/** 待生效的放宽：旧额度继续管用，到 confirmableAt 用户再确认一次才换；expiresAt 过了作废。 */
export type PendingBudget = { budget: InstanceBudget; createdAt: number; confirmableAt: number; expiresAt: number }
export type BudgetRecord = { budget: InstanceBudget | null; pending: PendingBudget | null }
export const EMPTY_BUDGET: BudgetRecord = { budget: null, pending: null }

export type BudgetChange =
  | { ok: true; record: BudgetRecord; effect: 'applied' | 'pending'; pending?: PendingBudget }
  | { ok: false; message: string }

/** 过期的放宽作废（读之前先过一遍；服务每收到一帧也过一遍）。 */
export function settleBudget(record: BudgetRecord, now: number, rules: RelaxRules): BudgetRecord {
  const { pending } = record
  return pending && rules.phase(pending, now) === 'expired' ? { budget: record.budget, pending: null } : record
}

/**
 * 改额度：新增和收紧立刻生效（待生效的放宽作废）；放宽进待生效，旧额度继续管用，冷却后再确认一次才换（照 0021）；
 * 和现在一样的直接拒。
 */
export function applyBudgetChange(
  input: BudgetRecord,
  next: InstanceBudget,
  now: number,
  rules: RelaxRules,
): BudgetChange {
  const record = settleBudget(input, now, rules)
  const { budget } = record
  if (budget === null) return { ok: true, record: { budget: next, pending: null }, effect: 'applied' }
  if (sameBudget(budget, next))
    return { ok: false, message: 'the budget is the same as the current one; nothing to change' }
  if (!isLooseningBudget(budget, next)) return { ok: true, record: { budget: next, pending: null }, effect: 'applied' }
  const pending: PendingBudget = { budget: next, createdAt: now, ...rules.span(now) }
  return { ok: true, record: { budget, pending }, effect: 'pending', pending }
}

/** 确认待生效的放宽：冷却没到、已作废、没有待生效的都拒。 */
export function confirmBudgetChange(
  input: BudgetRecord,
  now: number,
  rules: RelaxRules,
): { ok: true; record: BudgetRecord } | { ok: false; message: string } {
  const { pending } = input
  if (!pending) return { ok: false, message: 'there is no pending loosening (it may have expired)' }
  const phase = rules.phase(pending, now)
  if (phase === 'expired') return { ok: false, message: 'the pending loosening has expired; set it again' }
  if (phase === 'cooling') return { ok: false, message: 'the cooldown has not ended yet' }
  return { ok: true, record: { budget: pending.budget, pending: null } }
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

type PnlFrame = {
  positions: readonly {
    strategyId: string
    instrumentId: string
    positionSide: string
    quantity: string
    realizedPnl: string | null
    unrealizedPnl: string | null
    tsOpened: number | null
  }[]
  fills: readonly {
    strategyId: string
    instrumentId: string
    tradeId: string
    orderSide: string
    lastQty: string
    commission: string | null
  }[]
}

/**
 * 量一个实例的累计盈亏：它名下（strategyId 等于实例 id）没平的仓位的已实现加浮动，加上量的这段时间里平掉的仓位。
 * 引擎的帧只带没平的仓位，平掉的一笔从帧里消失，所以这里记着它最后的盈亏，再减去平仓那几笔成交的手续费（价差最多差一帧，约半秒）。
 * 每帧按先后传进来，返回眼下的累计盈亏；从第一帧起算，不追溯。
 */
export function createPnlMeter(instanceId: string): (frame: PnlFrame) => string {
  type Leg = { openedAt: number | null; side: string; quantity: string; pnl: string; closed: boolean }
  const legs = new Map<string, Leg>()
  const seen = new Set<string>()
  let settled = '0'
  let first = true

  return ({ positions, fills }) => {
    const own = fills.filter((fill) => fill.strategyId === instanceId)
    const fresh = first ? [] : own.filter((fill) => !seen.has(fill.tradeId))
    first = false
    for (const fill of own) seen.add(fill.tradeId)
    /** 平掉这个仓位的新成交的手续费；没有这样的成交是 null（引擎刚重启、还没恢复仓位时，仓位也会消失一会儿）。 */
    const closingFee = (instrumentId: string, leg: Leg): string | null => {
      const side = leg.side === 'SHORT' ? 'BUY' : 'SELL'
      let filled = '0'
      let fee = '0'
      for (const fill of fresh) {
        if (fill.instrumentId !== instrumentId || fill.orderSide !== side) continue
        if (compareDecimal(filled, leg.quantity) >= 0) break // 够平掉了，后面的是反手开的新仓
        filled = addDecimal(filled, fill.lastQty)
        fee = addDecimal(fee, fill.commission ?? '0')
      }
      return filled === '0' ? null : fee
    }
    const settle = (instrumentId: string, leg: Leg) => {
      const fee = leg.closed ? null : closingFee(instrumentId, leg)
      if (fee === null) return
      leg.pnl = subtractDecimal(leg.pnl, fee)
      leg.closed = true
    }

    const present = new Set<string>()
    for (const position of positions) {
      if (position.strategyId !== instanceId) continue
      const key = `${position.instrumentId} ${position.positionSide}`
      present.add(key)
      const before = legs.get(key)
      if (before && before.openedAt !== position.tsOpened) {
        settle(position.instrumentId, before)
        // 没见过平仓的成交：还是原来那个仓位，引擎恢复时改了开仓时刻，换掉而不是再加一遍。
        if (before.closed) settled = addDecimal(settled, before.pnl)
      }
      legs.set(key, {
        openedAt: position.tsOpened,
        side: position.positionSide,
        quantity: position.quantity,
        pnl: addDecimal(position.realizedPnl ?? '0', position.unrealizedPnl ?? '0'),
        closed: false,
      })
    }
    let total = settled
    for (const [key, leg] of legs) {
      if (!present.has(key)) settle(key.slice(0, key.lastIndexOf(' ')), leg)
      total = addDecimal(total, leg.pnl)
    }
    return total
  }
}

// ---- 服务推给界面的 ----

/** 一个实例的额度状态（engine.watch 的 view.budgets 里，按实例 id）。 */
export type EngineBudgetState = {
  /** 生效的额度；没设过是 null。 */
  budget: InstanceBudget | null
  /** 待生效的放宽（冷却中）。 */
  pending: { budget: InstanceBudget; confirmableAt: number; expiresAt: number } | null
  /** 眼下的回撤；还没算过是 null。 */
  drawdown: string | null
  /** 服务因为回撤碰线把它暂停了（要人手动恢复）；没有是 null。 */
  riskPaused: { at: number; drawdown: string; line: string } | null
}

/** 改额度的结果。 */
export type EngineBudgetResult =
  | { ok: true; effect: 'applied' | 'pending'; confirmableAt?: number; expiresAt?: number }
  | { ok: false; message: string }
