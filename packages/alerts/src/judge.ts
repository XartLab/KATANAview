// SPDX-License-Identifier: AGPL-3.0-only
import { ALERT_WINDOWS, EVENTS, MINUTE, conditionKind } from './rules.ts'
import type { AlertCondition, AlertHit, AlertRule, PriceAlert, Tick } from './types.ts'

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

/** 逐笔判的几类；日涨跌幅类走 findChangeTriggers，分时均价类走 average.ts 的 findAverageTriggers。 */
const BY_PRICE = new Set(['level', 'channel', 'move'])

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
): AlertHit[] {
  const out: AlertHit[] = []
  const mine = alerts.filter(
    (alert) => alert.status === 'active' && alert.symbol === symbol && BY_PRICE.has(conditionKind(alert.condition)),
  )
  // 成立与否按「告警 + 生效时刻」记：改过、恢复过的重新算，生效那一刻已经成立的照样触发。
  const key = (alert: PriceAlert) => `${alert.id}@${alert.armedAt}`
  for (const held of watch.held.keys()) if (!mine.some((alert) => key(alert) === held)) watch.held.delete(held)
  for (const tick of ticks) {
    pushTrail(watch.trail, tick)
    for (const alert of mine) {
      if (tick.time < alert.armedAt || out.some((hit) => hit.id === alert.id)) continue
      if (alert.expiresAt !== null && tick.time >= alert.expiresAt) continue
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

/** 日涨跌幅类对应的价位类：把「价」换成涨跌幅，判法一样。 */
const CHANGE_AS_LEVEL: Partial<Record<AlertCondition, AlertCondition>> = {
  chgAbove: 'above',
  chgBelow: 'below',
  chgGreater: 'greater',
  chgLess: 'less',
}

/** 相对昨收的涨跌幅（%）。取到 1e-6：浮点减法会把正好 3% 算成 2.9999999999999996，漏掉「到了 3%」。 */
export const changePercent = (price: number, prevClose: number) =>
  Math.round(((price - prevClose) / prevClose) * 1e8) / 1e6

/**
 * 判日涨跌幅用的一条行情。day 是它属于哪个交易日（交易所时区）；opened 是那天开没开市：true 开过了，行情就是当天的；
 * false 还没开，行情是上一个交易日的（day 也是上一个）；null 不知道交易时段。
 */
export type ChangeQuote = Tick & { prevClose?: number; day: string; opened: boolean | null }

/** 判日涨跌幅时带着的：正在看的交易日、昨收、最近一个价，与价位类同一套的判定状态。 */
export type ChangeWatch = { day: string | null; prevClose: number; price: number; watch: Watch }
export const createChangeWatch = (): ChangeWatch => ({ day: null, prevClose: 0, price: 0, watch: createWatch() })

/** 这条行情要不要从头看（reset）、接着看（keep），还是先不判（skip）。 */
function changeStep(state: ChangeWatch, quote: ChangeQuote & { prevClose: number }): 'reset' | 'keep' | 'skip' {
  if (state.day === null) return 'reset'
  const samePrevClose = state.prevClose === quote.prevClose
  if (state.day === quote.day) {
    if (samePrevClose) return 'keep'
    // 开市前数据源先把昨收换成了当天的：还没有当天的价，等开市。开市以后变的是数据源更正，从头看。
    return quote.opened === false ? 'skip' : 'reset'
  }
  // 不知道几点开市的场所，过了零点推来的还是昨天那一条，等它动了才算新的一天。
  return quote.opened === null && samePrevClose && state.price === quote.price ? 'keep' : 'reset'
}

/**
 * 日涨跌幅类告警（TSP 的「价格/涨跌监控」）：价与昨收要来自同一条行情，不拿逐笔的价配另一条推送里的昨收——换日那几秒两边对不上。
 * 新的交易日从头看，第一条只当起点：昨天收在 +5%、今天开在 +1%，不算「下穿 3%」。换日按交易日认，不看昨收变没变：前一天平收时昨收不变。
 * 没有昨收、价不是正数的行情不判。
 */
export function findChangeTriggers(
  alerts: readonly PriceAlert[],
  symbol: string,
  state: ChangeWatch,
  quote: ChangeQuote,
): AlertHit[] {
  const { prevClose, price, time } = quote
  if (prevClose === undefined || !(prevClose > 0) || !(price > 0)) return []
  const step = changeStep(state, { ...quote, prevClose })
  if (step === 'skip') return []
  if (step === 'reset') Object.assign(state, { day: quote.day, prevClose, watch: createWatch() })
  state.price = price
  const levels = alerts.flatMap((alert) => {
    const condition = CHANGE_AS_LEVEL[alert.condition]
    return condition ? [{ ...alert, condition }] : []
  })
  const change = changePercent(price, prevClose)
  return findTriggers(levels, symbol, state.watch, [{ time, price: change }]).map(({ id, at }) => ({
    id,
    at,
    last: price,
    reading: change,
  }))
}
