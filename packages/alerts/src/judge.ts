// SPDX-License-Identifier: AGPL-3.0-only
import { ALERT_WINDOWS, EVENTS, MINUTE } from './rules.ts'
import type { AlertRule, PriceAlert, Tick } from './types.ts'

// 告警的判定：一个品种的一串新价格里，哪些生效的告警触发了。由本机服务（packages/service/src/monitor/service.ts）调用（决策记录 0041）。

/** 价格从 before 走到 after，有没有朝这个方向穿过这个价（碰到也算）。跳空直接越过的也算：只看前后两个价在线的哪一边。 */
export function crossed(direction: 'above' | 'below', level: number, before: number, after: number): boolean {
  return direction === 'above' ? before < level && after >= level : before > level && after <= level
}

/**
 * 移动类要的窗口内最高最低：每个窗口一对单调队列（滑动窗口最值的老办法，每笔摊下来是常数），所以一天的窗口也不用存一天的逐笔。
 * 一个品种一份，从开始盯这个品种起算（页面开着才判断，之前的走势不知道）。
 */
export type Trail = Map<number, { lows: Tick[]; highs: Tick[] }>
export const createTrail = (): Trail => new Map(ALERT_WINDOWS.map((ms) => [ms, { lows: [], highs: [] }]))

function pushTrail(trail: Trail, tick: Tick) {
  for (const [ms, { lows, highs }] of trail) {
    for (let last = lows.at(-1); last && last.price >= tick.price; last = lows.at(-1)) lows.pop()
    lows.push(tick)
    for (let last = highs.at(-1); last && last.price <= tick.price; last = highs.at(-1)) highs.pop()
    highs.push(tick)
    for (let first = lows[0]; first && first.time < tick.time - ms; first = lows[0]) lows.shift()
    for (let first = highs[0]; first && first.time < tick.time - ms; first = highs[0]) highs.shift()
  }
}

/** 判定一个品种时一路带着的：上一个价、窗口内的最值、各告警上一次看时成立不成立（状态类「每次」要看由不成立变成立）。 */
export type Watch = { last: number | null; trail: Trail; held: Map<string, boolean> }
export const createWatch = (): Watch => ({ last: null, trail: createTrail(), held: new Map() })

const inside = (rule: AlertRule, price: number) => price >= rule.price && price <= rule.upper!

/** 一下子的事：从 before 到 after 有没有发生。 */
function happened(rule: AlertRule, before: number, after: number): boolean {
  switch (rule.condition) {
    case 'cross':
      return crossed('above', rule.price, before, after) || crossed('below', rule.price, before, after)
    case 'above':
    case 'below':
      return crossed(rule.condition, rule.price, before, after)
    case 'enter':
      return !inside(rule, before) && inside(rule, after)
    case 'exit':
      return inside(rule, before) && !inside(rule, after)
    default:
      return false
  }
}

/** 状态：在 price 这一刻成不成立。移动类比的是窗口内的最低（涨）或最高（跌），含这一笔。 */
function holds(rule: AlertRule, price: number, trail: Trail): boolean {
  switch (rule.condition) {
    case 'greater':
      return price > rule.price
    case 'less':
      return price < rule.price
    case 'atLeast':
      return price >= rule.price
    case 'atMost':
      return price <= rule.price
    case 'inside':
      return inside(rule, price)
    case 'outside':
      return !inside(rule, price)
    case 'up':
    case 'upPct': {
      const low = trail.get(rule.window!)?.lows[0]?.price
      if (low === undefined) return false
      return rule.condition === 'up' ? price - low >= rule.price : ((price - low) / low) * 100 >= rule.price
    }
    case 'down':
    case 'downPct': {
      const high = trail.get(rule.window!)?.highs[0]?.price
      if (high === undefined) return false
      return rule.condition === 'down' ? high - price >= rule.price : ((high - price) / high) * 100 >= rule.price
    }
    default:
      return false
  }
}

/**
 * 一个品种的一串新价格（按时间先后，例如一批逐笔）：哪些生效的告警触发了，各记一次（同一批里来回几次也只记第一次），
 * 带触发的那一笔的价与时刻。watch.last 是这一串之前的最后一个价；没有（刚开始看）就从第一个价起算，第一个价本身不算穿过。
 * 状态类照 TradingView：生效时已经成立就触发；「每次」是每次由不成立变成成立；「每分钟」是成立期间离上次触发满一分钟。
 * 一批里可能有告警生效之前的成交（页面在后台时定时器被放慢，一批能攒一分钟）：那些只当起点，不触发；到期以后的不看。
 * watch 跟着这一串往前走（上一个价、窗口、成立与否）。
 */
export function findTriggers(
  alerts: readonly PriceAlert[],
  symbol: string,
  watch: Watch,
  ticks: readonly Tick[],
): { id: string; at: number; last: number }[] {
  const out: { id: string; at: number; last: number }[] = []
  const mine = alerts.filter((alert) => alert.status === 'active' && alert.symbol === symbol && !alert.watch)
  // 成立与否按「告警 + 生效时刻」记：改过、恢复过的重新算，生效那一刻已经成立的照样触发。
  const key = (alert: PriceAlert) => `${alert.id}@${alert.armedAt}`
  for (const held of watch.held.keys()) if (!mine.some((alert) => key(alert) === held)) watch.held.delete(held)
  for (const tick of ticks) {
    pushTrail(watch.trail, tick)
    for (const alert of mine) {
      if (tick.time < alert.armedAt || out.some((hit) => hit.id === alert.id)) continue
      if (alert.expiresAt !== null && tick.time >= alert.expiresAt) continue
      // 持仓提醒（#3067）：停牌、没开盘的行情把缺的价给成 0，不能当成跌破止损。
      if (alert.lot && !(tick.price > 0)) continue
      const cooled =
        alert.triggeredAt === null || alert.triggeredAt < alert.armedAt || tick.time - alert.triggeredAt >= MINUTE
      let fire: boolean
      if (EVENTS.has(alert.condition)) {
        fire = watch.last !== null && happened(alert, watch.last, tick.price) && (alert.repeat !== 'minute' || cooled)
      } else {
        const now = holds(alert, tick.price, watch.trail)
        const before = watch.held.get(key(alert)) ?? false
        watch.held.set(key(alert), now)
        fire = now && (alert.repeat === 'every' ? !before : alert.repeat === 'minute' ? cooled : true)
      }
      if (fire) out.push({ id: alert.id, at: tick.time, last: tick.price })
    }
    watch.last = tick.price
  }
  return out
}
