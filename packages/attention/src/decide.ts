// SPDX-License-Identifier: AGPL-3.0-only
// 决策（0057 第 1、2 节）：对每条渠道算期望净收益
//   U(a|e,c) = p · V(e) · g(a,c) · 2^(−Δt_a / 半衰期_k) − C(a,c)，C = c_a · m(c) · (1 + β·n_t)，
// 打断再减该桶的门槛价 λ（每小时打断预算的对偶变量），取最大。打断成本与「晚知道的损失」的写法是 Horvitz 等的
// 注意力感知系统（Microsoft Research 的 Priorities、Notification Platform）：打断的收益是价值 × 现在就知道的必要，代价是此刻被打断的成本。
// 安全类不进这个优化，写死必推。纯函数：时钟（ctx.now）从外面传，这一步不采样，不用随机数。
import { countInterrupts, bucketOf, processProbability } from './state.ts'
import {
  CHANNELS,
  type AttentionContext,
  type AttentionEvent,
  type AttentionParams,
  type AttentionState,
  type Channel,
  type Decision,
  type Reason,
} from './types.ts'

/**
 * 安全类事件码的起步名单（0057 第 2 节第 1 条）。改这份名单要改 0057。
 * 以后的保证金 / 强平风险、网关断开，事件码定下来再加，不在这里先猜名字。
 * `estop.done` 不在名单里：急停是人自己按的，只进收件箱、不推手机（#1991，monitor/service.ts），放进安全类会推翻那条决定。
 */
export const SAFETY_CODES: readonly string[] = [
  'link.down',
  'instance.error',
  'instance.riskPaused',
  'instance.unsynced',
]

/**
 * 用户自己建的规则触发的事件码（价格告警、监控规则）：照用户建的时候选的渠道推，不进模型（0057 第 2 节第 2 条）。
 * 跟安全类一样不受预算管、不记进预算；静默照样能压住（静默由调用方在 decide 之前处理）。改这份名单要改 0057。
 */
export const USER_RULE_CODES: readonly string[] = ['alert.price', 'alert.health']

/** 只有跟持仓或运行中实例有关（敞口不为 0）才算安全类的事件码：断线与我无关就不必打断。 */
const SAFETY_NEEDS_EXPOSURE: readonly string[] = ['link.down']

/** 敞口收成 0 到 1 的有限数：脏数据按「无关」算，不让 NaN 流进打分。 */
const exposureOf = (event: AttentionEvent) =>
  Number.isFinite(event.exposure) && event.exposure > 0 ? Math.min(1, event.exposure) : 0

export function isSafety(event: AttentionEvent): boolean {
  return SAFETY_CODES.includes(event.code) && (!SAFETY_NEEDS_EXPOSURE.includes(event.code) || exposureOf(event) > 0)
}

export const isUserRule = (event: AttentionEvent): boolean => USER_RULE_CODES.includes(event.code)

/** 处理的价值 V：没有持仓关联取基础值，有就按敞口加（同一个尺度：占账户权益的比例），算出来，不学。 */
const valueOf = (event: AttentionEvent, params: AttentionParams) =>
  params.baseValue[event.tier] + params.exposureValue * exposureOf(event)

/** 不带打断门槛价的四条渠道效用；activity 可以换成别的状态，查「换个状态会不会推」用。 */
function score(
  event: AttentionEvent,
  ctx: AttentionContext,
  state: AttentionState,
  params: AttentionParams,
  activity: AttentionContext['activity'],
  p: number,
  value: number,
): Record<Channel, number> {
  const halfLife = params.halfLifeMs[event.code] ?? params.defaultHalfLifeMs
  const tired = 1 + params.fatigue * countInterrupts(state, ctx.now, params.windowMs)
  const utility = (channel: Channel) =>
    p * value * params.visibility[channel][activity] * 2 ** (-params.delayMs[channel] / halfLife) -
    params.baseCost[channel] * params.activityCost[activity] * tired
  return { log: utility('log'), digest: utility('digest'), badge: utility('badge'), interrupt: utility('interrupt') }
}

export function decide(
  event: AttentionEvent,
  ctx: AttentionContext,
  state: AttentionState,
  params: AttentionParams,
): Decision {
  const bucket = bucketOf(ctx)
  const p = processProbability(state, event.code, bucket, event.tier, params)
  const value = valueOf(event, params)
  const raw = score(event, ctx, state, params, ctx.activity, p, value)
  const utilities: Record<Channel, number> = { ...raw, interrupt: raw.interrupt - state.lambda[ctx.session] }

  if (isSafety(event)) return { channel: 'interrupt', utilities, reason: 'safety', propensity: 1, p, value }
  if (isUserRule(event)) return { channel: 'interrupt', utilities, reason: 'user', propensity: 1, p, value }

  // 严格大于才换：平手取更安静的（CHANNELS 从安静排到吵）。
  let channel: Channel = 'log'
  for (const next of CHANNELS) if (utilities[next] > utilities[channel]) channel = next

  return {
    channel,
    utilities,
    reason: why(event, ctx, state, params, p, value, raw, utilities, channel),
    propensity: 1,
    p,
    value,
  }
}

/** 没选打断时的原因：先看是不是预算抬高的门槛，再看是不是用户正忙（换成空闲就会推），再看是不是跟持仓无关。 */
function why(
  event: AttentionEvent,
  ctx: AttentionContext,
  state: AttentionState,
  params: AttentionParams,
  p: number,
  value: number,
  raw: Record<Channel, number>,
  net: Record<Channel, number>,
  channel: Channel,
): Reason {
  if (channel === 'interrupt') return 'best'
  if (raw.interrupt > net[channel]) return 'budget'
  if (
    ctx.activity !== 'idle' &&
    score(event, ctx, state, params, 'idle', p, value).interrupt - state.lambda[ctx.session] > net[channel]
  ) {
    return 'busy'
  }
  return exposureOf(event) === 0 ? 'unrelated' : 'best'
}
