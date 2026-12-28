// SPDX-License-Identifier: AGPL-3.0-only
// 每日存档的定时（#447）：服务开着就按交易日把按日取的数据集存下来（存档本身见 archive.ts）。
// - 每分钟看一次：最近 30 个自然日里已经定了（15:05 之后）的交易日，每个数据集存档里没有的就问一次上游、存下。
//   服务启动时的第一次就是补齐：上游只留约 30 天，关机那几天的数只要还在上游，开机就补回来。
// - 09:26–09:30 存一份昨日涨停池的快照：那时的价格是集合竞价的结果（09:25 撮合），开始连续竞价以后就再也拿不到了。
// - 09:15–09:25 每分钟存一份全市场快照（集合竞价的数只在这段时间给，auction.ts，#2166）；这一份不让位给前台请求，错过那一分钟补不回来。
// - 补存一次只问一个，前一个回来才问下一个（竞价那几分钟的快照另走一路，不等它）：上游的请求口本来就串行限频（http.ts），一次塞一堆会把用户自己的请求挤到队尾。
// - 存着的那份有毛病的（lack，比如股票池里有重复行）趁上游还留着重取覆盖，没修好过 30 分钟再试。
// - 上游说这一天没有数（超出保留期、那天不开市）就不再问；别的失败（超时、熔断）过 30 分钟再试。
// 定时用服务时钟的 every（ServiceClock），测试可以注入；不在这里另起 setInterval。

import { isTradingDay } from '@katanaview/market/rules'
import { WireError } from '@katanaview/market/wire/protocol'
import { type DatasetTable } from '@katanaview/market/wire/dataset'
import { type ServiceClock } from '@katanaview/market/wire/clock'
import { settledAt, type Archive } from './archive.ts'
import { beijingDate } from './periods.ts'
import { runInBackground } from '../../priority.ts'
import { hasTurnover } from '@katanaview/market/cn-auction'
import { AUCTION_FIRST, AUCTION_LAST, AUCTION_SNAPSHOT_PREFIX, auctionKey } from './auction.ts'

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
  /** 存着的那份哪里不好（不好才写）：每 30 分钟重取一次，直到好了或者过了上游的保留期。 */
  lack?: (table: DatasetTable) => string | undefined
  /** 上游只有最近一个交易日的：往日没存上就不再问。 */
  latestOnly?: boolean
  /**
   * 不让位给前台请求。页面跟存档共用同一次取数的要写：后台的取数排在所有前台请求后面，页面搭上它就一直等
   * （临近涨停，2026-12-25 实测等了两分半以上）。
   */
  urgent?: boolean
}

export type DailyOptions = {
  clock: ServiceClock
  archive: Archive
  jobs: readonly DailyJob[]
  /** 09:26 取昨日涨停池（不经存档：那时那天还没定）。 */
  auction?: (date: string) => Promise<DatasetTable>
  /** 09:15–09:25 每分钟取一份全市场快照存下（auction.ts，#2166）；核对行情时刻不过的抛错、不存。 */
  auctionSnapshot?: (date: string, minute: number) => Promise<DatasetTable>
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
  const running = new Set<() => Promise<void>>()

  async function attempt(
    date: string,
    key: string,
    run: () => Promise<unknown>,
    {
      urgent = false,
      lack = () => undefined,
      retryMs = RETRY_MS,
    }: Pick<DailyJob, 'urgent' | 'lack'> & { retryMs?: number } = {},
  ) {
    const id = `${date}/${key}`
    if ((settled.get(id) ?? -Infinity) > clock.now()) return
    try {
      const stored = await archive.read(date, key)
      let left = stored ? lack(stored) : undefined
      if (!stored || left) {
        // 存档是后台的事（priority.ts）：启动时要把最近 30 天补一遍，上百个请求走东方财富、同花顺各自的串行队列。
        // 不标后台的话，用户正在看的池子、板块、涨跌分布得跟它一个一个轮着排（2026-11-11 实测：板块行情从 86 秒拖到 150 秒）。
        // 竞价快照错过那一分钟就补不回来，不让位给前台请求（urgent）；别的存档都是后台的事。
        await (urgent ? run() : runInBackground(run))
        // 取到了不等于存下了（用了收盘前的缓存、写盘失败、表不全）：读回来有才算。
        const saved = await archive.read(date, key)
        if (!saved) throw new Error('取到了，但没有存下')
        left = lack(saved)
        log?.(
          `A 股存档：存下了 ${date} 的 ${key}${left ? `，还不好（${left}），${retryMs ? `过 ${retryMs / MINUTE} 分钟再取` : '下一分钟再取'}` : ''}`,
        )
      }
      settled.set(id, left ? clock.now() + retryMs : Infinity)
    } catch (error) {
      const gone =
        error instanceof WireError &&
        (error.reason?.code === 'non_trading_day' || error.reason?.code === 'source_unsupported')
      // retryMs 是 0 的（09:25 那份竞价结果，过了 09:30 就取不到）出错也下一分钟再取。
      settled.set(id, gone ? Infinity : clock.now() + (retryMs === 0 ? 0 : RETRY_MS))
      log?.(
        `A 股存档：${date} 的 ${key} 这次没存上${gone ? '，上游没有这一天，不再问' : retryMs === 0 ? '，下一分钟再试' : '，过 30 分钟再试'}`,
        error,
      )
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
    const days = recentTradingDays(today).filter((date) => at >= settledAt(date))
    for (const date of days) {
      for (const job of options.jobs)
        if (!job.latestOnly || date === days.at(-1)) await attempt(date, job.key, () => job.load(date), job)
    }
  }

  /** 竞价那几分钟的快照单独跑：刚启动要补 30 天的存档，得好几分钟，跟它排在一起就错过了，补不回来。 */
  async function auctionTick() {
    const at = clock.now()
    const today = beijingDate(at)
    if (options.auctionSnapshot && isTradingDay(today, 'cn')) {
      const local = new Date(at + BEIJING)
      const clockMinute = local.getUTCHours() * 60 + local.getUTCMinutes()
      if (clockMinute >= AUCTION_FIRST && clockMinute < AUCTION_UNTIL) {
        const snapshot = options.auctionSnapshot
        const key = `${AUCTION_SNAPSHOT_PREFIX}${auctionKey(Math.min(clockMinute, AUCTION_LAST))}`
        // 09:25 那一分钟头一次取到的成交额可能还全是 0（撮合结果没出）：接着每分钟取，取到真数换掉，09:30 开盘后不再取。
        const unmatched = (table: DatasetTable) =>
          // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 只进日志的原因
          clockMinute >= AUCTION_LAST && !table.rows.some(hasTurnover) ? '成交额还全是 0' : undefined
        await attempt(today, key, async () => archive.write(today, key, await snapshot(today, clockMinute)), {
          urgent: true,
          lack: unmatched,
          retryMs: 0,
        })
      }
    }
  }

  function run() {
    for (const job of [auctionTick, tick]) {
      if (running.has(job)) continue
      running.add(job)
      job()
        .catch((error: unknown) => log?.('A 股存档：这一轮出错', error))
        .finally(() => running.delete(job))
    }
  }

  run()
  return clock.every(MINUTE, run)
}
