// SPDX-License-Identifier: AGPL-3.0-only
import { isTradingDay, localClock, previousTradingDay } from './rules'
import type { DatasetCell, DatasetRow } from './wire/dataset'

// A 股盘中异动的探测（#2236，接注意力路由 #2209）：从盘口异动（cn.changes）与板块行情（cn.boards）的相邻两次快照里认出「新发生的事」，
// 纯逻辑，不碰时钟与网络：调用方每隔一段时间取两张表，交给 poll，回来的是这一次之后新出现的事件。
// 认的五种：
// - limit_up 涨停：cn.changes 里的「封涨停」（limit_up_seal），这只今天还没打开过；
// - limit_broken 炸板：「打开涨停」（limit_up_open）；
// - resealed 回封：「封涨停」，这只今天打开过（先有 limit_up_open，后有 limit_up_seal）；
// - rocket 快速拉升：「火箭发射」（rocket_launch），上游自己的短时拉升口径（东方财富没写明几分钟涨多少，待核对），再要求涨幅不低于 ROCKET_MIN_PERCENT；
// - board 板块异动：cn.boards 里概念 / 行业板块的涨幅（只认上涨）首次到 BOARD_SURGE_PERCENT，每个板块每个交易日一次。
// 第一次 poll 只记下已有的、不出事件：服务晚开了，不能把早上的涨停当新消息一股脑推出来（跟注意力路由「每条事件都进收件箱」不冲突：那是对新发生的事）。
// 同一条异动按「类型、品种、时间」去重；上游一条异动在后面几次取到时位置会往下挪，但这三项不变。
// 「当天」按交易日算，不按日历日（审阅 #2247）：上游在非交易日与 09:15 之前回的是上一个交易日的整张表（cn.changes 的 sessionDate 同口径，
// 板块行情给的是上一交易日收盘的涨幅），那样的 poll 只记下、不出事件；个股异动的去重键留到上游不再给这一行为止（不按天数清），
// 板块的键带交易日。板块行情在 09:30 连续竞价起才认作当天的（集合竞价那几分钟还可能是昨天的数）。
// 涨停、炸板、回封直接用上游的「封涨停 / 打开涨停」，10%、20%、30%、ST 的分档由上游负责，这里不另按 rules.ts 的涨跌幅再判一遍。

/**
 * 快速拉升的当日涨幅下限（%）：起步值，待定（测量票 #2240：上游「火箭发射」自己的口径没写明，盘中一天有多少条、过滤后剩多少都没量过）。
 * 要的是别把涨了 1% 的也报成拉升；5 是起步的猜测，不是依据。
 */
export const ROCKET_MIN_PERCENT = 5

/** 板块异动的涨跌幅线（%）：起步值，待定（测量票 #2240：盘中板块涨幅的分布没量过，3% 一天会触发几个板块不知道）。 */
export const BOARD_SURGE_PERCENT = 3

const BEIJING = 8 * 3_600_000
const DAY = 86_400_000
const TIME_ZONE = 'Asia/Shanghai'
const CALENDAR = 'cn'
/** 上游开始给当天异动的时刻（cn.changes 的 sessionDate 用的 09:15，exchanges/ashare/changes.ts 的 SESSION_OPEN）。 */
const CHANGES_FROM = '09:15'
/** 板块行情开始是当天的数的时刻：09:30 连续竞价（rules-cn.ts 的 sessions）；集合竞价那几分钟东方财富给的可能还是昨天的（待核对）。 */
const BOARDS_FROM = '09:30'

/** 这一刻上游的当天异动是哪个交易日的：今天是交易日且到了 09:15 是今天，否则是上一个交易日（同 changes.ts 的 sessionDate）。 */
function sessionDateOf(time: number): string {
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
  if (clock >= CHANGES_FROM && clock < '11:30') return true
  return clock >= '13:00' && time < Date.parse(`${date}T15:00:00+08:00`) + graceMs
}

/** 此刻是交易日里的盘中（上游给的是今天的表）：非交易日与 09:15 前是 false。 */
const changesLive = (time: number): boolean => {
  const { date, clock } = localClock(time, TIME_ZONE)
  return isTradingDay(date, CALENDAR) && clock >= CHANGES_FROM
}
const boardsLive = (time: number): boolean => {
  const { date, clock } = localClock(time, TIME_ZONE)
  return isTradingDay(date, CALENDAR) && clock >= BOARDS_FROM
}
/** 此刻板块行情是哪个交易日的数：09:30 起的交易日是今天，其余（非交易日、开盘前）是上一个交易日收盘的。 */
const boardsDateOf = (time: number): string =>
  boardsLive(time) ? localClock(time, TIME_ZONE).date : previousTradingDay(localClock(time, TIME_ZONE).date, CALENDAR)

export type CnWatchKind = 'limit_up' | 'limit_broken' | 'resealed' | 'rocket' | 'board'

export type CnWatchEvent = {
  kind: CnWatchKind
  /** 稳定的事件码（注意力路由按它记处理概率）：cn.limit_up 等。 */
  code: string
  /** 同一件事的键（去重用）。 */
  key: string
  /** 品种引用（600519.XSHG）；板块事件是板块代码（BK0475）。 */
  subject: string
  name: string
  /** 事件发生的时刻（毫秒）；板块事件是探测到的时刻。 */
  at: number
  /** 当时的价格与涨跌幅（%）；板块事件没有价格。 */
  price: number | null
  changePercent: number | null
}

export const CN_WATCH_CODES: Readonly<Record<CnWatchKind, string>> = {
  limit_up: 'cn.limit_up',
  limit_broken: 'cn.limit_broken',
  resealed: 'cn.resealed',
  rocket: 'cn.rocket',
  board: 'cn.board',
}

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
  /** 此刻的 cn.boards（概念与行业各一张，合在一起给）；取不到传 null。 */
  boards: readonly DatasetRow[] | null
  now: number
}

export type CnDetector = {
  /** 这一轮之后新出现的事件，按发生的先后排（先涨停、后炸板、再回封，次序就是它们发生的次序）。 */
  poll(input: CnWatchInput): CnWatchEvent[]
}

export function createCnDetector(): CnDetector {
  /** 已处理过的个股异动的键 → 这一行的时刻：只在交易日变了、上游又不再给这一行时才清（周末与长假里上游还给着上一交易日的表）。 */
  const seenChanges = new Map<string, number>()
  /** 已出过的板块事件的键（板块代码|交易日）→ 交易日；交易日过去了才清。 */
  const seenBoards = new Map<string, string>()
  /** 这个交易日里打开过涨停的品种 → 打开的时刻。 */
  const opened = new Map<string, number>()
  let changesBaselined = false
  let boardsBaselined = false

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
        if (type === 'rocket_launch')
          return (num(row.changePercent) ?? -Infinity) >= ROCKET_MIN_PERCENT ? 'rocket' : null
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

  const fromBoards = (rows: readonly DatasetRow[], now: number, baseline: boolean): CnWatchEvent[] => {
    const events: CnWatchEvent[] = []
    const date = boardsDateOf(now)
    for (const [key, keyDate] of seenBoards) if (keyDate < date) seenBoards.delete(key)
    for (const row of rows) {
      const code = text(row.code)
      const change = num(row.changePercent)
      if (code === '' || change === null || change < BOARD_SURGE_PERCENT) continue
      const key = `board|${code}|${date}`
      if (seenBoards.has(key)) continue
      seenBoards.set(key, date)
      if (baseline) continue
      events.push({
        kind: 'board',
        code: CN_WATCH_CODES.board,
        key: `cn.board:${code}:${date}`,
        subject: code,
        name: text(row.name) || code,
        at: now,
        price: null,
        changePercent: change,
      })
    }
    return events
  }

  return {
    poll({ changes, boards, now }) {
      const events: CnWatchEvent[] = []
      const date = sessionDateOf(now)
      for (const [symbol, at] of opened) if (dayOf(at) < dateIndex(date)) opened.delete(symbol)
      if (changes) {
        // 盘外上游给的是上一交易日的表：记下、不出事件（跟第一次取到一样当基线）。
        events.push(...fromChanges(changes, !changesBaselined || !changesLive(now), now))
        changesBaselined = true
      }
      if (boards) {
        events.push(...fromBoards(boards, now, !boardsBaselined || !boardsLive(now)))
        boardsBaselined = true
      }
      return events.sort((a, b) => a.at - b.at)
    },
  }
}
