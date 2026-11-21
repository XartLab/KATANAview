// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetCell, DatasetRow } from './wire/dataset'

// A 股盘中异动的探测（#2236，接注意力路由 #2209）：从盘口异动（cn.changes）与板块行情（cn.boards）的相邻两次快照里认出「新发生的事」，
// 纯逻辑，不碰时钟与网络：调用方每隔一段时间取两张表，交给 poll，回来的是这一次之后新出现的事件。
// 认的五种：
// - limit_up 涨停：cn.changes 里的「封涨停」（limit_up_seal），这只今天还没打开过；
// - limit_broken 炸板：「打开涨停」（limit_up_open）；
// - resealed 回封：「封涨停」，这只今天打开过（先有 limit_up_open，后有 limit_up_seal）；
// - rocket 快速拉升：「火箭发射」（rocket_launch），上游自己的短时拉升口径（东方财富没写明几分钟涨多少，待核对），再要求涨幅不低于 ROCKET_MIN_PERCENT；
// - board 板块异动：cn.boards 里概念 / 行业板块的涨跌幅首次到 BOARD_SURGE_PERCENT，每个板块每天一次。
// 第一次 poll 只记下已有的、不出事件：服务晚开了，不能把早上的涨停当新消息一股脑推出来（跟注意力路由「每条事件都进收件箱」不冲突：那是对新发生的事）。
// 同一条异动按「类型、品种、时间」去重；上游一条异动在后面几次取到时位置会往下挪，但这三项不变。

/**
 * 快速拉升的当日涨幅下限（%）：起步值，待定（测量票 #2240：上游「火箭发射」自己的口径没写明，盘中一天有多少条、过滤后剩多少都没量过）。
 * 要的是别把涨了 1% 的也报成拉升；5 是起步的猜测，不是依据。
 */
export const ROCKET_MIN_PERCENT = 5

/** 板块异动的涨跌幅线（%）：起步值，待定（测量票 #2240：盘中板块涨幅的分布没量过，3% 一天会触发几个板块不知道）。 */
export const BOARD_SURGE_PERCENT = 3

/** 去重的键留多久（毫秒）：两天，足够跨一个收盘到次日；起步值，待定（#2240）。 */
const KEEP_MS = 2 * 86_400_000
const BEIJING = 8 * 3_600_000
const DAY = 86_400_000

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
const dateOf = (time: number) => new Date(time + BEIJING).toISOString().slice(0, 10)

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
  /** 已处理过的异动与板块事件的键 → 它的时刻（清理用）。 */
  const seen = new Map<string, number>()
  /** 今天打开过涨停的品种 → 打开的时刻。 */
  const opened = new Map<string, number>()
  let changesBaselined = false
  let boardsBaselined = false

  const forget = (now: number) => {
    for (const [key, at] of seen) if (at < now - KEEP_MS) seen.delete(key)
    for (const [ref, at] of opened) if (at < now - KEEP_MS) opened.delete(ref)
  }

  const fromChanges = (rows: readonly DatasetRow[], baseline: boolean): CnWatchEvent[] => {
    const events: CnWatchEvent[] = []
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
      if (seen.has(key)) continue
      seen.set(key, time)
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
    return events
  }

  const fromBoards = (rows: readonly DatasetRow[], now: number, baseline: boolean): CnWatchEvent[] => {
    const events: CnWatchEvent[] = []
    const date = dateOf(now)
    for (const row of rows) {
      const code = text(row.code)
      const change = num(row.changePercent)
      if (code === '' || change === null || change < BOARD_SURGE_PERCENT) continue
      const key = `board|${code}|${date}`
      if (seen.has(key)) continue
      seen.set(key, now)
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
      if (changes) {
        events.push(...fromChanges(changes, !changesBaselined))
        changesBaselined = true
      }
      if (boards) {
        events.push(...fromBoards(boards, now, !boardsBaselined))
        boardsBaselined = true
      }
      forget(now)
      return events.sort((a, b) => a.at - b.at)
    },
  }
}
