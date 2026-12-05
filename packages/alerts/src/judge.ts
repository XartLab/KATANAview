// SPDX-License-Identifier: AGPL-3.0-only
import { ALERT_WINDOWS, EVENTS, MINUTE, conditionKind } from './rules.ts'
import type { AlertRule, PriceAlert, Tick } from './types.ts'

// 告警的判定：一个品种的一串新价格里，哪些生效的告警触发了。现在由前端的 src/workspace/alert-monitor.ts 调用，
// 将来本机服务加载同一份（决策记录 0041）。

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
    while (lows.length && lows[lows.length - 1].price >= tick.price) lows.pop()
    lows.push(tick)
    while (highs.length && highs[highs.length - 1].price <= tick.price) highs.pop()
    highs.push(tick)
    while (lows[0].time < tick.time - ms) lows.shift()
    while (highs[0].time < tick.time - ms) highs.shift()
  }
}

/**
 * 分时均价（#2719）：每个 UTC 日清零的 Σ(成交价 × 成交量) ÷ Σ成交量，只有带量的逐笔才算得出（行情推送没有每笔的量，算不出就不判）。
 * A 股一个交易日在同一个 UTC 日内，跟图表包分时均价线的切法一样。穿越按已经走完的一分钟判（照 TSP 的盘中信号「基于已完成的一分钟 K」，
 * 操作说明书.md 第 719–740 行与 docs/features.md 第 116–121 行，读自 51f0929）：一分钟的最后一笔（收盘）≥ 那一刻的均价算上方，
 * 跟上一分钟比换了边就是穿越；逐笔判会在均价附近来回抖，几秒一次。一分钟走完要等下一分钟的第一笔来了才知道。
 * minute、close 是正在走的那一分钟与它到现在的最后一笔；side 是上一个走完的分钟在哪边，当天第一个走完的分钟之前为 null。
 * complete：当天的成交是不是从第一笔起都算进来了。订阅只推订阅之后的逐笔，盘中才开始盯时只有「开始盯以来的均价」，
 * 拿它判会误报漏报（#2725 评审），所以不完整时不判：判定那一侧用数据源的逐笔历史补齐当天（rebuildAverage）才算完整；
 * 补不了的，盯着跨过一个 UTC 日界以后，新的一天从第一笔起就是完整的。
 */
type Average = {
  day: number
  pv: number
  volume: number
  minute: number
  close: Tick | null
  side: boolean | null
  complete: boolean
}
/** 一次穿越：方向与走完的那一分钟的收盘（时刻与价）。 */
type Flip = { up: boolean; at: number; price: number }
const DAY = 86_400_000

/**
 * 判定一个品种时一路带着的：上一个价、窗口内的最值、各告警上一次看时成立不成立（状态类「每次」要看由不成立变成立）。
 * prevClose 是交易所口径的昨收（#2719，日涨跌幅类用），由判定那一侧从行情里放进来；没有就是 null，日涨跌幅类不判。
 */
export type Watch = {
  last: number | null
  trail: Trail
  held: Map<string, boolean>
  prevClose: number | null
  average: Average
}
export const createWatch = (): Watch => ({
  last: null,
  trail: createTrail(),
  held: new Map(),
  prevClose: null,
  average: emptyAverage(),
})

function emptyAverage(): Average {
  return { day: Number.NaN, pv: 0, volume: 0, minute: Number.NaN, close: null, side: null, complete: false }
}

/** 当日均价现在能不能判（当天的成交从第一笔起都算进来了）。 */
export const averageComplete = (watch: Watch) => watch.average.complete

/**
 * 用当天的逐笔历史补齐分时均价（#2725 评审）：day 是当天（UTC 日的序号，Math.floor(时刻 ÷ 一天)），history 是这一天开盘以来、
 * 开始补的那一刻之前的逐笔（升序），recent 是补的期间订阅推来的、那一刻以后的逐笔（升序）。complete 由调用方担保：
 * history 确实是当天从第一笔起的全部（数据源没截断）才传 true，否则传 false，均价照样算但不判。
 * 重放这些逐笔只用来定均价与上一分钟在哪边，不触发告警。
 */
export function rebuildAverage(
  watch: Watch,
  day: number,
  history: readonly Tick[],
  recent: readonly Tick[],
  complete: boolean,
): void {
  const average = emptyAverage()
  average.day = day
  average.complete = complete
  for (const tick of [...history, ...recent]) if (Math.floor(tick.time / DAY) === day) stepAverage(average, tick)
  watch.average = average
}

/**
 * 把这一笔算进分时均价；这一笔开了新的一分钟时，看刚走完的那一分钟有没有穿过均价（当天不完整时不报）。没有量的笔不算。
 * 跨过 UTC 日界：之前在盯着（day 有值），新的一天从第一笔起都看到了，算完整。
 */
function stepAverage(average: Average, tick: Tick): Flip | null {
  if (!(tick.size !== undefined && tick.size > 0)) return null
  const minute = Math.floor(tick.time / MINUTE)
  let flip: Flip | null = null
  if (average.close !== null && minute !== average.minute) {
    const above = average.close.price >= average.pv / average.volume
    if (average.complete && average.side !== null && average.side !== above)
      flip = { up: above, at: average.close.time, price: average.close.price }
    average.side = above
  }
  const day = Math.floor(tick.time / DAY)
  if (day !== average.day) {
    const watching = !Number.isNaN(average.day)
    Object.assign(average, { day, pv: 0, volume: 0, side: null, complete: average.complete || watching })
  }
  average.pv += tick.price * tick.size
  average.volume += tick.size
  average.minute = minute
  average.close = tick
  return flip
}

const changePct = (price: number, prevClose: number) => ((price - prevClose) / prevClose) * 100

const inside = (rule: AlertRule, price: number) => price >= rule.price && price <= rule.upper!

/** 一下子的事：从 before 到 after 有没有发生。flip 是这一笔带出的分时均价穿越（刚走完的那一分钟），prevClose 是昨收。 */
function happened(
  rule: AlertRule,
  before: number,
  after: number,
  flip: Flip | null,
  prevClose: number | null,
): boolean {
  switch (rule.condition) {
    case 'chgAbove':
    case 'chgBelow':
      return (
        prevClose !== null &&
        crossed(
          rule.condition === 'chgAbove' ? 'above' : 'below',
          rule.price,
          changePct(before, prevClose),
          changePct(after, prevClose),
        )
      )
    case 'avgAbove':
      return flip?.up === true
    case 'avgBelow':
      return flip?.up === false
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
function holds(rule: AlertRule, price: number, trail: Trail, prevClose: number | null): boolean {
  switch (rule.condition) {
    case 'chgGreater':
      return prevClose !== null && changePct(price, prevClose) > rule.price
    case 'chgLess':
      return prevClose !== null && changePct(price, prevClose) < rule.price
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
      const low = trail.get(rule.window!)!.lows[0].price
      return rule.condition === 'up' ? price - low >= rule.price : ((price - low) / low) * 100 >= rule.price
    }
    case 'down':
    case 'downPct': {
      const high = trail.get(rule.window!)!.highs[0].price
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
  const mine = alerts.filter((alert) => alert.status === 'active' && alert.symbol === symbol)
  // 成立与否按「告警 + 生效时刻」记：改过、恢复过的重新算，生效那一刻已经成立的照样触发。
  const key = (alert: PriceAlert) => `${alert.id}@${alert.armedAt}`
  for (const held of watch.held.keys()) if (!mine.some((alert) => key(alert) === held)) watch.held.delete(held)
  const prevClose = watch.prevClose !== null && watch.prevClose > 0 ? watch.prevClose : null
  for (const tick of ticks) {
    pushTrail(watch.trail, tick)
    const flip = stepAverage(watch.average, tick)
    for (const alert of mine) {
      // 生效与到期按事件发生的时刻比：分时均价类的穿越发生在走完的那一分钟的收盘（flip.at），不是带出它的下一笔（#2725 评审）。
      const at = flip && conditionKind(alert.condition) === 'average' ? flip.at : tick.time
      if (at < alert.armedAt || out.some((hit) => hit.id === alert.id)) continue
      if (alert.expiresAt !== null && at >= alert.expiresAt) continue
      const cooled = alert.triggeredAt === null || alert.triggeredAt < alert.armedAt || at - alert.triggeredAt >= MINUTE
      let fire: boolean
      if (EVENTS.has(alert.condition)) {
        fire =
          watch.last !== null &&
          happened(alert, watch.last, tick.price, flip, prevClose) &&
          (alert.repeat !== 'minute' || cooled)
      } else {
        const now = holds(alert, tick.price, watch.trail, prevClose)
        const before = watch.held.get(key(alert)) ?? false
        watch.held.set(key(alert), now)
        fire = now && (alert.repeat === 'every' ? !before : alert.repeat === 'minute' ? cooled : true)
      }
      // 分时均价类记的是走完的那一分钟的收盘，不是带出它的下一笔。
      if (fire)
        out.push(
          flip && conditionKind(alert.condition) === 'average'
            ? { id: alert.id, at: flip.at, last: flip.price }
            : { id: alert.id, at: tick.time, last: tick.price },
        )
    }
    watch.last = tick.price
  }
  return out
}
