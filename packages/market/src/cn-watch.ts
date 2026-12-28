// SPDX-License-Identifier: AGPL-3.0-only
import { isTradingDay, localClock, previousTradingDay } from './rules'
import type { DatasetCell, DatasetRow } from './wire/dataset'

// A 股盘中个股异动的探测（#2236，接注意力路由 #2209；#3038 起交给用户规则 cn-watch-rules.ts 去筛）：从盘口异动（cn.changes）的相邻两次快照里
// 认出「新发生的事」，纯逻辑，不碰时钟与网络：调用方每隔一段时间取一张表，交给 poll，回来的是这一次之后新出现的事件。
// 认的七种：
// - limit_up 涨停：cn.changes 里的「封涨停」（limit_up_seal），这只今天还没打开过；
// - limit_broken 炸板：「打开涨停」（limit_up_open）；
// - resealed 回封：「封涨停」，这只今天打开过（先有 limit_up_open，后有 limit_up_seal）；
// - limit_down 跌停：「封跌停」（limit_down_seal）；
// - limit_down_open 跌停翘板：「打开跌停」（limit_down_open）；
// - rocket 快速拉升：「火箭发射」（rocket_launch），上游自己的短时拉升口径（东方财富没写明几分钟涨多少，待核对）；
// - dive 快速下跌：「高台跳水」（high_dive）与「加速下跌」（accelerate_down），火箭发射的反面，口径同样是上游的（待核对）。
// 拉升、下跌的当日涨跌幅下限由规则定（cn-watch-rules.ts 的 rocketPercent、divePercent），这里不筛，原样带出涨跌幅。
// 板块异动不在这里：#3038 起由板块规则判（cn-watch-rules.ts，要看成分的有效性与动量窗口）。
// 第一次 poll 只记下已有的、不出事件：服务晚开了，不能把早上的涨停当新消息一股脑推出来（跟注意力路由「每条事件都进收件箱」不冲突：那是对新发生的事）。
// 同一条异动按「类型、品种、时间」去重；上游一条异动在后面几次取到时位置会往下挪，但这三项不变。
// 「当天」按交易日算，不按日历日（审阅 #2247）：上游在非交易日与 09:15 之前回的是上一个交易日的整张表（cn.changes 的 sessionDate 同口径），
// 那样的 poll 只记下、不出事件；个股异动的去重键留到上游不再给这一行为止（不按天数清）。
// 涨停、炸板、回封、跌停、翘板直接用上游的「封涨停 / 打开涨停 / 封跌停 / 打开跌停」，10%、20%、30%、ST 的分档由上游负责，这里不另按 rules.ts 的涨跌幅再判一遍。

const BEIJING = 8 * 3_600_000
const DAY = 86_400_000
const TIME_ZONE = 'Asia/Shanghai'
const CALENDAR = 'cn'
/** 上游开始给当天异动的时刻（cn.changes 的 sessionDate 用的 09:15，exchanges/ashare/changes.ts 的 SESSION_OPEN）。 */
const CHANGES_FROM = '09:15'
/** 板块行情、封板盘口开始是当天的数的时刻：09:30 连续竞价（rules-cn.ts 的 sessions）；集合竞价那几分钟东方财富给的可能还是昨天的（待核对）。 */
const BOARDS_FROM = '09:30'

/** 这一刻上游的当天异动是哪个交易日的：今天是交易日且到了 09:15 是今天，否则是上一个交易日（同 changes.ts 的 sessionDate）。 */
export function sessionDateOf(time: number): string {
  const { date, clock } = localClock(time, TIME_ZONE)
  return isTradingDay(date, CALENDAR) && clock >= CHANGES_FROM ? date : previousTradingDay(date, CALENDAR)
}

/**
 * 此刻要不要取异动（本机服务的轮询用）：交易日的 09:15–11:30、13:00–15:00，再多留 graceMs（收盘那一刻之后再取一两轮，别漏掉最后几秒的事）。
 * 时段照 rules-cn.ts 的沪深（开盘集合竞价 09:15 起、午休 11:30–13:00、收盘集合竞价到 15:00）；非交易日、午休、盘后不取：上游那时给的是上一段的同一张表。
 */
export function inCnWatchHours(time: number, graceMs: number): boolean {
  const { date, clock } = localClock(time, TIME_ZONE)
  if (!isTradingDay(date, CALENDAR)) return false
  if (clock >= CHANGES_FROM && time < Date.parse(`${date}T11:30:00+08:00`) + graceMs) return true
  return clock >= '13:00' && time < Date.parse(`${date}T15:00:00+08:00`) + graceMs
}

/** 此刻是交易日里的盘中（上游给的是今天的表）：非交易日与 09:15 前是 false。 */
const changesLive = (time: number): boolean => {
  const { date, clock } = localClock(time, TIME_ZONE)
  return isTradingDay(date, CALENDAR) && clock >= CHANGES_FROM
}
/**
 * 此刻板块行情与封板盘口是不是当天连续竞价里的数：交易日的 09:30–11:30、13:00–15:00（再多留 graceMs，同 inCnWatchHours）。
 * 集合竞价那几分钟、午休、收盘后给的是上一段的数，规则只记不判（cn-watch-rules.ts）。
 */
export function cnContinuousLive(time: number, graceMs = 0): boolean {
  const { date, clock } = localClock(time, TIME_ZONE)
  if (!isTradingDay(date, CALENDAR)) return false
  if (clock >= BOARDS_FROM && time < Date.parse(`${date}T11:30:00+08:00`) + graceMs) return true
  return clock >= '13:00' && time < Date.parse(`${date}T15:00:00+08:00`) + graceMs
}

export type CnWatchKind =
  | 'limit_up'
  | 'limit_broken'
  | 'resealed'
  | 'limit_down'
  | 'limit_down_open'
  | 'rocket'
  | 'dive'

export type CnWatchEvent = {
  kind: CnWatchKind
  /** 稳定的事件码（注意力路由按它记处理概率）：cn.limit_up 等。 */
  code: string
  /** 同一件事的键（去重用）。 */
  key: string
  /** 品种引用（600519.XSHG）。 */
  subject: string
  name: string
  /** 事件发生的时刻（毫秒）。 */
  at: number
  /** 当时的价格与涨跌幅（%）。 */
  price: number | null
  changePercent: number | null
}

/**
 * 事件码：个股异动七种，加上规则判出的两种（cn-watch-rules.ts）：board 板块异动、seal_up / seal_down 封单预警（涨停炸板预警、跌停翘板预警）。
 * 看板「监控通知」格与收件箱按它认类型（src/analysis/monitor-feed.ts）。
 */
export const CN_WATCH_CODES = {
  limit_up: 'cn.limit_up',
  limit_broken: 'cn.limit_broken',
  resealed: 'cn.resealed',
  limit_down: 'cn.limit_down',
  limit_down_open: 'cn.limit_down_open',
  rocket: 'cn.rocket',
  dive: 'cn.dive',
  board: 'cn.board',
  seal_up: 'cn.seal_up',
  seal_down: 'cn.seal_down',
} as const satisfies Readonly<Record<CnWatchKind | 'board' | 'seal_up' | 'seal_down', string>>

const num = (cell: DatasetCell | undefined): number | null =>
  typeof cell === 'number' && Number.isFinite(cell) ? cell : null
const text = (cell: DatasetCell | undefined): string => (typeof cell === 'string' ? cell : '')

/** 北京时间的第几天（日序号）：回封要求打开与封回在同一个交易日里。 */
const dayOf = (time: number) => Math.floor((time + BEIJING) / DAY)
/** 'YYYY-MM-DD' 的日序号（跟 dayOf 同一个刻度）。 */
const dateIndex = (date: string) => Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY)

export type CnWatchInput = {
  /** 此刻的 cn.changes（最新的在前，上游的顺序）；取不到传 null，这一轮不认个股异动。 */
  changes: readonly DatasetRow[] | null
  now: number
}

export type CnDetector = {
  /** 这一轮之后新出现的事件，按发生的先后排（先涨停、后炸板、再回封，次序就是它们发生的次序）。 */
  poll(input: CnWatchInput): CnWatchEvent[]
}

/** 探测要取的异动类型：只取这几类（不传 types 是全部 22 类、每页 5000 条最多翻 10 页）。 */
export const CN_WATCH_CHANGE_TYPES = [
  'limit_up_seal',
  'limit_up_open',
  'limit_down_seal',
  'limit_down_open',
  'rocket_launch',
  'high_dive',
  'accelerate_down',
] as const

export function createCnDetector(): CnDetector {
  /** 已处理过的个股异动的键 → 这一行的时刻：只在交易日变了、上游又不再给这一行时才清（周末与长假里上游还给着上一交易日的表）。 */
  const seenChanges = new Map<string, number>()
  /** 这个交易日里打开过涨停的品种 → 打开的时刻。 */
  const opened = new Map<string, number>()
  let changesBaselined = false

  /**
   * 清键：上一个交易日及更早的行，上游不再给了才清（上游换了新一天的表）。当天的键不清：盘中某一轮上游回空表（rc=0、data=null）
   * 或这一页翻丢了几行，下一轮同一张表回来不能整批重报（审阅 #2247 复审）。
   */
  const forget = (present: ReadonlySet<string>, now: number) => {
    const today = dateIndex(sessionDateOf(now))
    for (const [key, time] of seenChanges) if (dayOf(time) < today && !present.has(key)) seenChanges.delete(key)
  }

  const fromChanges = (rows: readonly DatasetRow[], baseline: boolean, now: number): CnWatchEvent[] => {
    const events: CnWatchEvent[] = []
    const present = new Set<string>()
    const ordered = rows
      .flatMap((row) => {
        const time = num(row.time)
        const symbol = text(row.symbol)
        return time === null || symbol === '' ? [] : [{ row, time, symbol }]
      })
      .sort((a, b) => a.time - b.time)
    for (const { row, time, symbol } of ordered) {
      const type = text(row.type)
      const key = `${type}|${symbol}|${time}`
      present.add(key)
      if (seenChanges.has(key)) continue
      seenChanges.set(key, time)
      const kind = ((): CnWatchKind | null => {
        if (type === 'limit_up_open') {
          opened.set(symbol, time)
          return 'limit_broken'
        }
        if (type === 'limit_up_seal') {
          const openedAt = opened.get(symbol)
          if (openedAt !== undefined && dayOf(openedAt) === dayOf(time)) {
            opened.delete(symbol)
            return 'resealed'
          }
          return 'limit_up'
        }
        if (type === 'limit_down_seal') return 'limit_down'
        if (type === 'limit_down_open') return 'limit_down_open'
        if (type === 'rocket_launch') return 'rocket'
        if (type === 'high_dive' || type === 'accelerate_down') return 'dive'
        return null
      })()
      if (kind === null || baseline) continue
      events.push({
        kind,
        code: CN_WATCH_CODES[kind],
        key: `cn.${kind}:${symbol}:${time}`,
        subject: symbol,
        name: text(row.name) || symbol,
        at: time,
        price: num(row.price),
        changePercent: num(row.changePercent),
      })
    }
    forget(present, now)
    return events
  }

  return {
    poll({ changes, now }) {
      const events: CnWatchEvent[] = []
      const date = sessionDateOf(now)
      for (const [symbol, at] of opened) if (dayOf(at) < dateIndex(date)) opened.delete(symbol)
      if (changes) {
        // 盘外上游给的是上一交易日的表：记下、不出事件（跟第一次取到一样当基线）。
        events.push(...fromChanges(changes, !changesBaselined || !changesLive(now), now))
        changesBaselined = true
      }
      return events.sort((a, b) => a.at - b.at)
    },
  }
}
