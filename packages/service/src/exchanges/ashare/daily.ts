// SPDX-License-Identifier: AGPL-3.0-only
// 每日存档的定时（#447）：服务开着就按交易日把按日取的数据集存下来（存档本身见 archive.ts）。
// - 每分钟看一次：最近 30 个自然日里已经定了（15:05 之后）的交易日，每个数据集存档里没有的就问一次上游、存下。
//   服务启动时的第一次就是补齐：上游只留约 30 天，关机那几天的数只要还在上游，开机就补回来。
// - 09:26–09:30 存一份昨日涨停池的快照：那时的价格是集合竞价的结果（09:25 撮合），开始连续竞价以后就再也拿不到了。
// - 一次只问一个，前一个回来才问下一个：上游的请求口本来就串行限频（http.ts），一次塞一堆会把用户自己的请求挤到队尾。
// - 整轮是后台请求（priority.ts 的 runInBackground，同仓库回补）：各上游的请求口让用户正在看的格子先走（#1801）。
//   2026-11-12 实测启动补齐 30 天的四池要 77 秒以上，原先是前台请求，刚开的看板每个请求都可能排在一个存档请求后面（push2ex 一次连接超时就是 10 秒）。
// - 上游说这一天没有数（超出保留期、那天不开市）就不再问；别的失败（超时、熔断）过 30 分钟再试。
// 定时用服务时钟的 every（ServiceClock），测试可以注入；不在这里另起 setInterval。

import { isTradingDay } from '@katanaview/market'
import { WireError, type DatasetTable, type ServiceClock } from '@katanaview/market/wire'
import { runInBackground } from '../../priority.ts'
import { settledAt, type Archive } from './archive.ts'
import { beijingDate } from './periods.ts'

const DAY = 86_400_000
const BEIJING = 8 * 3_600_000
const MINUTE = 60_000
/** 上游大约留多少个自然日（#447 调研笔记第 3 节：约 29–30 天）。 */
export const KEEP_DAYS = 30
const RETRY_MS = 30 * MINUTE
const AUCTION_FROM = 9 * 60 + 26
const AUCTION_UNTIL = 9 * 60 + 30

/** 昨日涨停池在 09:26 的快照（集合竞价的结果）存在这个键下。 */
export const AUCTION_KEY = 'cn.prevLimitUp.auction'

export type DailyJob = {
  /** 存档里的键（数据集编号）。 */
  key: string
  /** 取那一天的表；要经过存档（archive.through），取到就存下了。 */
  load(date: string): Promise<DatasetTable>
}

export type DailyOptions = {
  clock: ServiceClock
  archive: Archive
  jobs: readonly DailyJob[]
  /** 09:26 取昨日涨停池（不经存档：那时那天还没定）。 */
  auction?: (date: string) => Promise<DatasetTable>
  log?: (message: string, error?: unknown) => void
}

/** 从 today 往前 KEEP_DAYS 个自然日里的交易日（含 today），从早到晚。 */
export function recentTradingDays(today: string): string[] {
  const days: string[] = []
  const end = Date.parse(`${today}T00:00:00Z`)
  for (let at = end - (KEEP_DAYS - 1) * DAY; at <= end; at += DAY) {
    const date = new Date(at).toISOString().slice(0, 10)
    if (isTradingDay(date, 'cn')) days.push(date)
  }
  return days
}

/** 开始定时存档；返回停止函数。 */
export function startDailyArchive(options: DailyOptions): () => void {
  const { clock, archive, log } = options
  /** 存好了或者不用再问的（日期/键）；值是下次再试的时刻，Infinity 是不再问。 */
  const settled = new Map<string, number>()
  let running = false

  async function attempt(date: string, key: string, run: () => Promise<unknown>) {
    const id = `${date}/${key}`
    if ((settled.get(id) ?? -Infinity) > clock.now()) return
    try {
      if (!(await archive.read(date, key))) {
        await run()
        log?.(`A 股存档：存下了 ${date} 的 ${key}`)
      }
      settled.set(id, Infinity)
    } catch (error) {
      const gone = error instanceof WireError && error.reason?.code === 'non_trading_day'
      settled.set(id, gone ? Infinity : clock.now() + RETRY_MS)
      log?.(`A 股存档：${date} 的 ${key} 这次没存上${gone ? '，上游没有这一天，不再问' : '，过 30 分钟再试'}`, error)
    }
  }

  async function tick() {
    const at = clock.now()
    const today = beijingDate(at)
    if (options.auction && isTradingDay(today, 'cn')) {
      const local = new Date(at + BEIJING)
      const clockMinute = local.getUTCHours() * 60 + local.getUTCMinutes()
      if (clockMinute >= AUCTION_FROM && clockMinute < AUCTION_UNTIL) {
        const auction = options.auction
        await attempt(today, AUCTION_KEY, async () => archive.write(today, AUCTION_KEY, await auction(today)))
      }
    }
    for (const date of recentTradingDays(today)) {
      if (at < settledAt(date)) continue
      for (const job of options.jobs) await attempt(date, job.key, () => job.load(date))
    }
  }

  function run() {
    if (running) return
    running = true
    runInBackground(tick)
      .catch((error: unknown) => log?.('A 股存档：这一轮出错', error))
      .finally(() => {
        running = false
      })
  }

  run()
  return clock.every(MINUTE, run)
}
