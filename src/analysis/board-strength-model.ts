// SPDX-License-Identifier: AGPL-3.0-only
import type { BoardMemberInput } from '@katanaview/market/cn-board-strength'
import type { DatasetRow } from '@katanaview/market/wire/dataset'

// 「概念强度」（#2856，TSP L13 / L14）取哪些板块、什么时候重取、成分行怎么换成算分的输入。算分本身只在市场包 cn-board-strength.ts 一处。
//
// 取数的量：每个板块一次 cn.boardMembers（新浪板块成分，packages/service/src/exchanges/ashare/board-members.ts）。那个数据集跟资金流向、
// 复权因子共用新浪一个请求口，服务端串行、每次至少隔 5 秒；一页 100 只，大板块要翻 2–4 页（2026-11-20 实测：玻璃行业 19 只、华为汽车 97 只、
// 融资融券 391 只）。所以全部板块（cn.fundFlow 的全部行，新浪的概念与行业各有几十上百个，具体数待核对）逐个取不现实，照对齐卡先按 cn.fundFlow
// 取前 N 个板块：
// - 每侧 6 个（涨幅最高 6 个、最低 6 个，加联动组里选着的那一个，最多 13 个）。推导：一轮取 B 个板块、平均 p 页，占新浪口 ≥ 5·B·p 秒；
//   想让这个工具在一个重取周期里最多占新浪口的三分之一（另外三分之二留给资金流向、复权因子与「板块成分」工具），5·B·p ≤ T / 3。
//   T 取 5 分钟（下面的 MEMBER_REFRESH_MS）、p 按 1.5 页估（上面三个实测板块的页数 1、1、4，样本少，待核对），B ≤ 13.3，取 13 = 6 × 2 + 1。
// - 并发 2：服务端本来就串行新浪的请求，客户端多开只会排进服务端的队列（第一次全取最长要 13 × 1.5 × 5 ≈ 100 秒，排在后面的请求会等很久），
//   不会更快；开 2 个是让命中服务端缓存（盘中 60 秒、盘后 10 分钟）的板块不用排在一个正在等上游的板块后面。
// - 两榜各 6 个（PULSE_SIZE）：TSP 是各 10 个，但我们最多只有 13 个板块，各 10 个会几乎全重叠；各 6 个正好把取到的板块分成两半。

/** 每侧取几个板块。依据见文件头。 */
export const MEMBER_BOARDS_PER_SIDE = 6
/** 同时取几个板块的成分。依据见文件头。 */
export const MEMBER_CONCURRENCY = 2
/** 成分多久重取一轮（毫秒，按资金流向表的数据时刻 asOf 算，回放时跟着回放的时钟走）。依据见文件头。 */
export const MEMBER_REFRESH_MS = 5 * 60_000
/** 领涨主线、领跌方向各列几个。依据见文件头。 */
export const PULSE_SIZE = 6

export type BoardType = 'concept' | 'industry'
export type Candidate = { code: string; name: string }

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/**
 * 要取成分的板块：cn.fundFlow 的行按涨跌幅从高到低，取头 n 个与尾 n 个（不重复），再加上联动组里选着的板块（在这张表里、还没取的话）。
 * 涨跌幅缺的板块排在最后，不进头部。行里的涨跌幅是不是换成了小数不影响（只比大小）。
 */
export function candidatesOf(
  rows: readonly Record<string, unknown>[],
  pinned: string | null,
  perSide = MEMBER_BOARDS_PER_SIDE,
): Candidate[] {
  const boards = rows
    .map((row) => ({ code: text(row.code), name: text(row.name), change: num(row.changePercent) }))
    .filter((board) => board.code !== '' && board.name !== '')
  const priced = boards.filter((board) => board.change !== null).sort((a, b) => b.change! - a.change!)
  const out: Candidate[] = []
  const add = (board: { code: string; name: string }) => {
    if (!out.some((item) => item.code === board.code)) out.push({ code: board.code, name: board.name })
  }
  for (const board of priced.slice(0, perSide)) add(board)
  for (const board of priced.slice(Math.max(perSide, priced.length - perSide))) add(board)
  const pin = pinned ? boards.find((board) => board.name === pinned || board.code === pinned) : undefined
  if (pin) add(pin)
  return out
}

/** 北京时间的日子（YYYY-MM-DD）。 */
const beijingDay = (time: number) => new Date(time + 8 * 3_600_000).toISOString().slice(0, 10)

/** 一轮：哪个板块类型、按哪个时刻的资金流向表定的。 */
export type Round = { id: number; type: BoardType; asOf: number | null }

/**
 * 该不该开新的一轮：还没有、换了板块类型、资金流向表换了一天（回放、拨时钟）、或离上一轮的数据时刻满 MEMBER_REFRESH_MS（往回拨也算）。
 * 只看数据时刻，不读墙钟（回放时按回放的时钟）。
 */
export function needsRound(round: Round | null, type: BoardType, asOf: number | null): boolean {
  if (round === null || round.type !== type) return true
  if (asOf === null || round.asOf === null) return asOf !== round.asOf
  return beijingDay(asOf) !== beijingDay(round.asOf) || Math.abs(asOf - round.asOf) >= MEMBER_REFRESH_MS
}

/** 涨停池（cn.limitUp）→ 代码 → 连板数。 */
export function streaksOf(rows: readonly DatasetRow[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const row of rows) {
    const streak = num(row.streak)
    if (typeof row.symbol === 'string' && streak !== null) out.set(row.symbol, streak)
  }
  return out
}

/**
 * cn.boardMembers 的行（数据集原来的单位：百分数）→ 算分的输入。连板数：今天在涨停池里的取涨停池的连板数（池里找不到是缺）；
 * 不在池里的是 0（知道的 0）；涨停标记是 null（服务端取不到涨停池）或这边没取到涨停池，是缺。量比数据集没有这一列，是缺；哪天有了照用。
 */
export function memberInputs(
  rows: readonly DatasetRow[],
  streaks: ReadonlyMap<string, number> | null,
): BoardMemberInput[] {
  return rows.map((row) => {
    const symbol = text(row.symbol)
    const limitUp = typeof row.limitUp === 'boolean' ? row.limitUp : null
    const streak = limitUp === false ? 0 : limitUp === true && streaks ? (streaks.get(symbol) ?? null) : null
    return {
      symbol,
      name: text(row.name) || symbol,
      changePercent: num(row.changePercent),
      turnoverRate: num(row.turnoverRate),
      amount: num(row.amount),
      floatMarketCap: num(row.floatMarketCap),
      marketCap: num(row.marketCap),
      volumeRatio: num(row.volumeRatio),
      streak,
      limitUp,
    }
  })
}

/** 一轮共用的限并发队列：push 进来的活排在一起，任何时候最多 limit 个在跑。 */
export type LimitedQueue<T> = { push: (items: readonly T[]) => void }

/**
 * 限并发队列（#2857 审阅：同一轮里联动组追加板块时不另起一条，免得在途请求超过 limit）。
 * work 不该抛错（抛了也只当这一个做完）；signal 中止后，还没发出去的全部丢掉，再 push 的也不收。
 */
export function limitedQueue<T>(limit: number, work: (item: T) => Promise<void>, signal: AbortSignal): LimitedQueue<T> {
  const waiting: T[] = []
  let active = 0
  const pump = () => {
    while (active < limit && waiting.length > 0 && !signal.aborted) {
      const item = waiting.shift()!
      active++
      const done = () => {
        active--
        pump()
      }
      work(item).then(done, done)
    }
  }
  signal.addEventListener('abort', () => (waiting.length = 0), { once: true })
  return {
    push(items) {
      if (signal.aborted) return
      waiting.push(...items)
      pump()
    },
  }
}
