// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import type { LaunchRecord } from './engine-launch.ts'
import type { EngineLimitGap } from './engine.ts'

// 下单策略实例的额度（#1479，ADR 0042 第 2、3 条）：回撤线，由本机服务存和校验（单笔与持仓名义上限归引擎，见 engine.ts 的 instance.limits），前端和引擎都不能自己改。
// 这里是纯函数（界面和服务共用，不碰 Node 与 DOM）：额度的形状、放宽的判定、改额度的结果（收紧立刻生效，放宽进冷却）、回撤的算法。
// 放宽与冷却完全照 0021（packages/execution/src/risk/relax.ts、actions.ts）：任何一项调高或去掉就是放宽（更大 = 更宽），收紧和新增立即生效；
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
    /** 回撤线（账户币种）：实例的回撤（盈亏从高点回落了多少）碰到它就暂停。 */
    drawdownStop: positive,
  })
  .strict()

export type InstanceBudget = z.output<typeof instanceBudgetSchema>
export const BUDGET_FIELDS = ['drawdownStop'] as const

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

export const multiplyDecimal = (a: string, b: string): string =>
  written(scaled(a, places(a)) * scaled(b, places(b)), places(a) + places(b))
/** 除法留 18 位小数，后面的截掉；除数是 0 得 0。 */
const RATIO_SCALE = 18
function divide(a: string, b: string): string {
  const scale = Math.max(places(a), places(b))
  const by = scaled(b, scale)
  return by === 0n ? '0' : written((scaled(a, scale) * 10n ** BigInt(RATIO_SCALE)) / by, RATIO_SCALE)
}

/** 没设就是没有上限：两边都没设算一样，从有到没有算调高，从没有到有算收紧。 */
function compareLimit(next: string | undefined, old: string | undefined): -1 | 0 | 1 {
  if (next === undefined) return old === undefined ? 0 : 1
  return old === undefined ? -1 : compareDecimal(next, old)
}

/** 额度是否一样。 */
export const sameBudget = (a: InstanceBudget, b: InstanceBudget): boolean =>
  BUDGET_FIELDS.every((field) => compareLimit(a[field], b[field]) === 0)

/** 从 old 改成 next 是不是放宽：old 为 null 是新增，不算放宽；任何一项调高或去掉就是放宽（照 0021 的 isLoosening：只有「更大 = 更宽」一种方向）。 */
export function isLooseningBudget(old: InstanceBudget | null, next: InstanceBudget): boolean {
  if (old === null) return false
  return BUDGET_FIELDS.some((field) => compareLimit(next[field], old[field]) > 0)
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

/** 服务判回撤碰线的唯一一处：回撤不小于线（十进制精确比较）。服务暂停实例、界面的当前判断和滑杆假设都走它。 */
export const drawdownReached = (drawdown: string, stop: string): boolean => compareDecimal(drawdown, stop) >= 0

/** 服务看回撤线、碰线就叫停的实例状态：在交易的，和状态不认识的（可能还在交易）。别的状态下单不了。 */
export const isWatchedState = (state: string): boolean =>
  state === 'running' || state === 'entries_stopped' || state === 'unknown'

/** 实例的盈亏高点；null 是还没见过（下一帧起算：从恢复或服务启动那一刻起量，不追溯）。 */
export type DrawdownTrack = { peak: string }

/**
 * 回撤 = 盈亏的高点减当前盈亏（不小于 0）。每帧传入当前盈亏（已实现加浮动），返回新的高点和回撤。
 * 高点从第一次见到这个实例（或恢复后第一帧）起算。盈亏没量全的帧（complete 为 false）照样算回撤，只是不抬高高点。
 */
export function stepDrawdown(
  track: DrawdownTrack | null,
  pnl: string,
  complete = true,
): { track: DrawdownTrack; drawdown: string } {
  const above = track === null || compareDecimal(pnl, track.peak) > 0
  const peak = track === null || (above && complete) ? pnl : track.peak
  return { track: { peak }, drawdown: above ? '0' : subtractDecimal(peak, pnl) }
}

type PnlFrame = {
  instruments: readonly { instrumentId: string; multiplier: string; priceIncrement: string }[]
  positions: readonly {
    strategyId: string
    instrumentId: string
    positionSide: string
    quantity: string
    avgPxOpen: string | null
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
    lastPx: string
    commission: string | null
    tsEvent: number | null
  }[]
}
type PnlFill = PnlFrame['fills'][number]

/** 四舍五入到 12 位小数：均价除不尽时，算出的盈亏不带一串尾巴。 */
function rounded(text: string): string {
  const drop = places(text) - 12
  if (drop <= 0) return text
  const unit = 10n ** BigInt(drop)
  const value = scaled(text, places(text))
  return written((value + ((value < 0n ? -1n : 1n) * unit) / 2n) / unit, 12)
}

/** 一个品种上没平的仓位：realized 是已实现（含手续费），floating 是最后一帧的浮动。 */
type Leg = {
  openedAt: number | null
  long: boolean
  quantity: string
  average: string | null
  realized: string
  floating: string
  /** 第一帧就在、还没见过浮动盈亏：头一个数当起点，不算进这段时间的盈亏。 */
  unanchored: boolean
}

/** 把新成交逐笔加到仓位上（没有仓位是 null）；返回剩下的仓位、这段时间里平光的各笔盈亏合计，turned 是平光过或新开过。 */
function replayFills(before: Leg | null, fills: readonly PnlFill[], multiplier: string | undefined) {
  let leg = before && { ...before }
  let closed = '0'
  let turned = false
  for (const fill of fills) {
    const long = fill.orderSide === 'BUY'
    const fee = fill.commission ?? '0'
    let rest = fill.lastQty
    let restFee = fee
    if (leg && leg.long !== long) {
      const all: boolean = compareDecimal(rest, leg.quantity) >= 0
      const closing: string = all ? leg.quantity : rest
      const share = divide(multiplyDecimal(leg.floating, closing), leg.quantity)
      const move: string | null = leg.average && subtractDecimal(fill.lastPx, leg.average)
      // 没有均价或乘数就算不出价差，退回最后一帧的浮动。
      const gain =
        move && multiplier
          ? multiplyDecimal(multiplyDecimal(leg.long ? move : subtractDecimal('0', move), closing), multiplier)
          : share
      // 一笔成交先平后反手：手续费按数量分给两边。
      const closingFee = all ? divide(multiplyDecimal(fee, closing), rest) : fee
      leg.realized = subtractDecimal(addDecimal(leg.realized, gain), closingFee)
      leg.floating = subtractDecimal(leg.floating, share)
      leg.quantity = subtractDecimal(leg.quantity, closing)
      rest = subtractDecimal(rest, closing)
      restFee = subtractDecimal(fee, closingFee)
      if (all) {
        closed = addDecimal(closed, rounded(leg.realized))
        leg = null
        turned = true
      }
    }
    if (compareDecimal(rest, '0') <= 0) continue
    if (!leg) {
      turned = true
      leg = {
        openedAt: fill.tsEvent,
        long,
        quantity: rest,
        average: fill.lastPx,
        realized: subtractDecimal('0', restFee),
        floating: '0',
        unanchored: false,
      }
      continue
    }
    const quantity: string = addDecimal(leg.quantity, rest)
    leg.average =
      leg.average &&
      divide(addDecimal(multiplyDecimal(leg.average, leg.quantity), multiplyDecimal(fill.lastPx, rest)), quantity)
    leg.quantity = quantity
    leg.realized = subtractDecimal(leg.realized, restFee)
  }
  return { leg, closed, turned }
}

type FramePosition = PnlFrame['positions'][number]

/** 同一个均价吗：引擎重启会把均价取整，差一个最小价位以内算一样；没有价位信息按万分之一。 */
function sameAverage(a: string | null, b: string | null, tick: string | undefined): boolean {
  if (a === null || b === null) return false
  const gap = subtractDecimal(a, b)
  return compareDecimal(gap.replace('-', ''), tick ?? multiplyDecimal(a, '0.0001')) <= 0
}

/** 帧里的仓位还是 leg 这一个吗：开仓时刻没变；或者引擎重启改了开仓时刻，但方向、数量和均价没变。 */
function samePosition(leg: Leg, position: FramePosition, tick: string | undefined): boolean {
  if (leg.long !== (position.positionSide !== 'SHORT')) return false
  if (leg.openedAt !== null && leg.openedAt === position.tsOpened) return true
  return compareDecimal(leg.quantity, position.quantity) === 0 && sameAverage(leg.average, position.avgPxOpen, tick)
}

/** 收到的成交是不是正好走到帧里的仓位（没有仓位就是都平光了）。 */
function reaches(
  { leg, turned }: ReturnType<typeof replayFills>,
  position: FramePosition | undefined,
  tick: string | undefined,
): boolean {
  if (!leg || !position) return !leg && !position
  if (leg.long !== (position.positionSide !== 'SHORT') || compareDecimal(leg.quantity, position.quantity) !== 0)
    return false
  return turned || samePosition(leg, position, tick)
}

/** 两帧里的仓位没变过。 */
function sameFrame(a: FramePosition | undefined, b: FramePosition | undefined): boolean {
  if (!a || !b) return !a && !b
  return a.tsOpened === b.tsOpened && a.positionSide === b.positionSide && a.quantity === b.quantity
}

/** 没换过仓位时，成交算出的已实现跟帧里的对得上吗：均价可能取整，差一个最小价位乘以数量以内算一样。 */
function sameRealized(
  { leg, turned }: ReturnType<typeof replayFills>,
  position: FramePosition | undefined,
  fills: readonly PnlFill[],
  spec: PnlFrame['instruments'][number] | undefined,
): boolean {
  if (!leg || !position || turned || !spec || position.realizedPnl === null) return true
  const quantity = fills.reduce((sum, fill) => addDecimal(sum, fill.lastQty), '0')
  const allowed = multiplyDecimal(multiplyDecimal(spec.priceIncrement, quantity), spec.multiplier)
  return compareDecimal(subtractDecimal(leg.realized, position.realizedPnl).replace('-', ''), allowed) <= 0
}

/** 帧里还有仓位时，这一帧要结掉多少：先看是不是还是同一个仓位，再看收到的成交能不能解释它。 */
function settlement(
  before: Leg | undefined,
  { leg, closed, turned }: ReturnType<typeof replayFills>,
  position: FramePosition,
  tick: string | undefined,
): string {
  const long = position.positionSide !== 'SHORT'
  if (before && before.openedAt !== null && before.openedAt === position.tsOpened && before.long === long) return '0'
  if (!before && !turned) return '0'
  if (turned && leg && leg.long === long && compareDecimal(leg.quantity, position.quantity) === 0) return closed
  // 引擎重启过的同一个仓位：已实现盈亏可能从 0 重新记，少掉的（或多出的）补回来，不然部分平仓的亏损就丢了。
  if (!turned && leg && samePosition(leg, position, tick))
    return subtractDecimal(leg.realized, position.realizedPnl ?? leg.realized)
  // 成交丢了：原来那个仓位按最后一帧的盈亏和成交算出来的取更差的留，都是赚的算 0（宁可多停）。
  const last = before ? addDecimal(before.realized, before.floating) : '0'
  return [last, closed].reduce((worst, value) => (compareDecimal(value, worst) < 0 ? value : worst), '0')
}

/**
 * 量一个实例的累计盈亏：它名下（strategyId 等于实例 id）没平的仓位的已实现加浮动，加上量的这段时间里平掉的仓位。
 * 引擎的帧只带没平的仓位，平掉的一笔从帧里消失，所以这里逐笔走新成交，用成交价、开仓均价和合约乘数自己结：
 * 断线、跳空、开平都落在两帧之间的也不漏。还开着的以帧里的数为准。成交丢了、对不上帧里的仓位时，原来的亏损留着。
 * 引擎按净持仓记账，一个实例在一个品种上只有一个仓位；乘数按 U 本位算（引擎的策略不做币本位合约）。
 * 每帧按先后传进来，返回眼下的累计盈亏；从第一帧起算，不追溯。
 *
 * 成交可能比持仓晚到：仓位变了、收到的成交却说不通时，先照丢了成交结，同时记下变之前的仓位；
 * 之后补来的成交从变之前的仓位走起，走得通就换成按成交结的数，不再加到已经变过的仓位上。
 * 欠着成交时仓位又变了好几次、成交再一次补齐的，中间各步分不开，按丢了成交算。
 *
 * 有的仓位暂时没有浮动盈亏（引擎还没收到报价），列在 unpriced 里，别的仓位照常量：
 * - 见过数的沿用上一次的（引擎重启后也认得出是同一个仓位），没见过的先按 0 算。
 * - 量的时候新开的仓位，有数以后从开仓价起全算。
 * - 第一帧就在的仓位不知道以前亏了多少，头一个数当起点。取舍：等数的那一小会儿里的亏损不算；
 *   等过了头（overdue）就不当起点了，有数以后从开仓价起全算，宁可多停。
 */
export function createPnlMeter(
  instanceId: string,
): (frame: PnlFrame, overdue?: boolean) => { pnl: string; unpriced: string[] } {
  const legs = new Map<string, Leg>()
  const seen = new Set<string>()
  /** 还欠着成交的品种：变之前的仓位、已经收到的成交、先结了多少、变之后帧里的仓位。 */
  const owing = new Map<
    string,
    { from: Leg | undefined; fills: PnlFill[]; settled: string; position: FramePosition | undefined }
  >()
  /** 每个品种已经见过的最晚一笔成交的时刻。 */
  const latest = new Map<string, number>()
  let settled = '0'
  let first = true

  return ({ instruments, positions, fills }, overdue = false) => {
    const held = new Map(
      positions
        .filter((position) => position.strategyId === instanceId)
        .map((position) => [position.instrumentId, position] as const),
    )
    const own = fills.filter((fill) => fill.strategyId === instanceId)
    const fresh = first ? [] : own.filter((fill) => !seen.has(fill.tradeId))
    fresh.sort((a, b) => (a.tsEvent ?? 0) - (b.tsEvent ?? 0))
    for (const fill of own) seen.add(fill.tradeId)
    const unpriced: string[] = []
    let total = '0'
    for (const id of new Set([...legs.keys(), ...held.keys(), ...fresh.map((fill) => fill.instrumentId)])) {
      let before = legs.get(id)
      const spec = instruments.find((item) => item.instrumentId === id)
      const tick = spec?.priceIncrement
      const position = held.get(id)
      // 早于开仓时刻的（空仓时是早于见过的最晚一笔的）是补来的旧成交，跟眼下的盈亏无关。
      const owed = owing.get(id)
      const oldest = owed ? owed.from : before
      const since = (oldest ? oldest.openedAt : latest.get(id)) ?? 0
      let mine = fresh.filter((fill) => fill.instrumentId === id && (fill.tsEvent ?? Infinity) >= since)
      if (owed && mine.length === 0 && !sameFrame(owed.position, position)) owing.delete(id)
      if (owed && mine.length > 0) {
        const all = [...owed.fills, ...mine]
        const late = replayFills(owed.from ?? null, all, spec?.multiplier)
        // 数量碰巧一样时看均价：补来的可能只走到上一步。
        const lands =
          reaches(late, position, tick) &&
          (sameFrame(owed.position, position) ||
            !reaches(late, owed.position, tick) ||
            sameAverage(late.leg?.average ?? null, position?.avgPxOpen ?? null, tick))
        if (lands) {
          // 欠的都补齐了，正好是眼下的仓位。
          settled = subtractDecimal(settled, owed.settled)
          before = owed.from && { ...owed.from, unanchored: owed.from.unanchored && (before?.unanchored ?? true) }
          mine = all
        } else if (reaches(late, owed.position, tick) && sameRealized(late, owed.position, all, spec)) {
          // 补来的只是上一次欠的：那一步按成交重新结，眼下这一步接着欠。
          const paid = owed.position ? settlement(owed.from, late, owed.position, tick) : late.closed
          settled = addDecimal(subtractDecimal(settled, owed.settled), paid)
          if (!owed.position) before = undefined
          mine = []
        }
        owing.delete(id)
      }
      const replayed = replayFills(before ?? null, mine, spec?.multiplier)
      const paid = position ? settlement(before, replayed, position, tick) : replayed.closed
      if (!first && !owing.has(id) && !reaches(replayed, position, tick))
        owing.set(id, { from: before, fills: mine, settled: paid, position })
      settled = addDecimal(settled, paid)
      if (!position) {
        // 帧里没有、成交也没说平光（引擎刚重启、还没恢复仓位）：按最后知道的留着。
        if (replayed.leg) legs.set(id, replayed.leg)
        else legs.delete(id)
      } else {
        const known = replayed.leg && samePosition(replayed.leg, position, tick) ? replayed.leg : null
        const unanchored = (first || (known?.unanchored ?? false)) && !overdue
        if (position.unrealizedPnl === null) unpriced.push(id)
        else if (!first && unanchored) settled = subtractDecimal(settled, position.unrealizedPnl)
        legs.set(id, {
          openedAt: position.tsOpened,
          long: position.positionSide !== 'SHORT',
          quantity: position.quantity,
          average: position.avgPxOpen,
          realized: position.realizedPnl ?? '0',
          floating: position.unrealizedPnl ?? known?.floating ?? '0',
          unanchored: unanchored && position.unrealizedPnl === null,
        })
      }
      const leg = legs.get(id)
      if (leg) total = addDecimal(total, addDecimal(leg.realized, leg.floating))
    }
    for (const { instrumentId, tsEvent } of own)
      if (tsEvent !== null) latest.set(instrumentId, Math.max(tsEvent, latest.get(instrumentId) ?? tsEvent))
    first = false
    return { pnl: addDecimal(settled, total), unpriced }
  }
}

// ---- 服务推给界面的 ----

/** 一个实例的额度状态（engine.watch 的 view.budgets 里，按实例 id）。 */
export type EngineBudgetState = {
  /**
   * 不知道这个实例该用哪份记录，下面几项是空的不等于没设：account 这条连接上引擎还没报过账户编号（记录按账户分开存），
   * archive 存档读不出来。界面写不知道，不写「没设」。
   */
  unknown?: 'account' | 'archive'
  /** 启动时要求的限额眼下没到位的几项；都到位、没要求过的不带。 */
  limitsMissing?: EngineLimitGap[]
  /** 生效的额度；没设过是 null。 */
  budget: InstanceBudget | null
  /** 待生效的放宽（冷却中）。 */
  pending: { budget: InstanceBudget; confirmableAt: number; expiresAt: number } | null
  /** 眼下的回撤；还没算过是 null。 */
  drawdown: string | null
  /** 服务因为回撤碰线把它暂停了（要人手动恢复）；没有是 null。 */
  riskPaused: { at: number; drawdown: string; line: string } | null
  /** 超过十秒没有浮动盈亏的品种：回撤先按 0 或上一次的数算，暂时量不全。都有数时是空的。 */
  unpriced: string[]
  /** 启动时的回测凭据；null 是没有（不是从回测启动的）。存档读不出来时不带，不知道有没有。 */
  launch?: LaunchRecord | null
}

/** 改额度的结果。 */
export type EngineBudgetResult =
  | { ok: true; effect: 'applied' | 'pending'; confirmableAt?: number; expiresAt?: number }
  | { ok: false; message: string }
