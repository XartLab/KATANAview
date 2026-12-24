// SPDX-License-Identifier: AGPL-3.0-only
// 上市公司公告 cn.announcements（#2166，标准定义在 market wire/cn/premarket.ts）：巨潮资讯（cninfo，证监会指定披露网站）的公告查询，
// 2026-11-20 从本机实测、照事实自己写：
// - POST www.cninfo.com.cn/new/hisAnnouncement/query，表单 pageNum、pageSize（上限 30，给 100、200 也只回 30）、column=szse（沪深京都在里面：
//   同一页里有 000、300、600、688 开头的）、tabName=fulltext、category（类别，空是全部）、seDate=起~止（YYYY-MM-DD，按披露日、北京时间）、
//   isHLtitle=false（不然标题里的搜索词会被包上 <em>）。新的在前。
// - 响应 UTF-8 JSON：announcements[]、hasMore、totalAnnouncement。一条：secCode、secName、announcementId、announcementTitle、
//   announcementTime（毫秒 epoch）、adjunctUrl（相对路径，前面加 static.cninfo.com.cn/）、announcementType（类别码，用 || 连起来，原文留着）。
// - 增减持：没有单独的「增减持」类别；增持减持的公告在「股权变动」类别 category_gqbd_szsh 里（2026-11-19 一天 128 条，含回购、权益变动这些），
//   所以这里取这个类别再按标题含「增持」或「减持」筛。类别名对应的是 AKShare 的 stock_zh_a_disclosure_report_cninfo 的写法（待核对：没有上游文档）。
// - 只写了日子的公告 announcementTime 是那天 00:00:00，排在当天带时刻的后面；晚上披露的记到次日（2026-12-22 00:23 读：12-22 的 1261 条全是 00:00）。
//   所以「全部」不能只看最新几页，要翻到时间段的开头，并且多问一天明天的（#2745，判定在市场包 cn-announcements.ts）。
// - 一次查询最多翻得出 100 页，再往后回的还是第 100 页（2026-12-22 实测，见市场包的 ANNOUNCEMENT_MAX_PAGES），所以一天一天地问。
// - 同一刻的按编号从大到小排，新来的在最前（2026-12-22 实测 1449 条只写日子的，一处例外都没有）；totalAnnouncement 等于翻完去重后的条数。
//   所以翻完一遍以后只看最前面几页，按总数核对接没接严（refreshAnnouncements），不用每次从头翻。
// 公告只在这里取：「今日重要提醒」「公告与增减持」查 query，重点资讯（key-news.ts）拿 latest，同一天共用一次翻页。
// 标题是上市公司写的文字，Agent 读到按外部内容对待（前端 agent-trust.ts）。

import {
  ANNOUNCEMENT_MAX_PAGES,
  ANNOUNCEMENT_PAGE_SIZE,
  announcementWindow,
  classifyAnnouncement,
  mergeAnnouncementDays,
  refreshAnnouncements,
  scanAnnouncements,
  type AnnouncementPage,
  type AnnouncementScan,
} from '@katanaview/market/cn-announcements'
import {
  CN_ANNOUNCEMENTS,
  type CN_ANNOUNCEMENT_KINDS,
  type CnAnnouncementsCoverage,
} from '@katanaview/market/wire/cn/premarket'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { decodeJson, UpstreamError, type Provider } from '../http.ts'
import { beijingDate } from './periods.ts'
import { PoolUnavailableError, stockRef } from './pools.ts'

export const CNINFO_QUERY_URL = 'http://www.cninfo.com.cn/new/hisAnnouncement/query'
export const CNINFO_FILE_URL = 'http://static.cninfo.com.cn/'
const BEIJING = 8 * 3_600_000
const HOLDINGS_CATEGORY = 'category_gqbd_szsh;'
const HOLDINGS_TITLE = /增持|减持/
/** 今天与明天的隔多久看一次有没有新公告：同数据集的定时（announcementsSpec，60 秒）。 */
const TTL = 60_000
/** 过去的日子隔多久看一次：5 分钟。那天过完以后很少再进公告，长假里一次要看十来天，跟着一分钟一次等于一直在问。自定。 */
const PAST_TTL = 5 * 60_000
/** 新的接不严时隔多久才从头重翻一遍：5 分钟。两天 58 页实测约 100 秒（2026-12-22，一页中位 1.2 秒），每分钟重翻等于一直在翻。 */
const RESCAN_MS = 5 * 60_000
/** 第一遍还没翻完，最多等多久就先把翻到的给出去：8 秒。前端取数 10 秒转琥珀条加重试（ui/Loading，#1234），留 2 秒。后台接着翻，下次刷新拿到更多。 */
const FIRST_WAIT_MS = 8_000
/** 重点资讯拿最新几条：90，跟原来固定翻 3 页时一样多，归并结果不因为公告翻全了而变。 */
const LATEST_ROWS = 90

export const announcementsSpec = (): DatasetSpec =>
  describeDataset(CN_ANNOUNCEMENTS, {
    refresh: { kind: 'interval', seconds: 60 },
    origin: {
      provider: 'cninfo',
      official: true,
      note: 'CNINFO disclosure site (public web data); titles are written by the listed companies',
    },
  })

const changed = () => new UpstreamError('巨潮资讯公告的格式不对，接口可能变了', 'format_changed')

type Row = DatasetRow & { id: string; time: number }
type Page = AnnouncementPage<Row>
type Kind = (typeof CN_ANNOUNCEMENT_KINDS)[number]

/** 一页响应 → 行（带按标题归的类别 type）。announcements 是 null（那一天没有）是空页；不是数组、条目缺字段是格式变了。 */
export function parseAnnouncements(payload: unknown): Page {
  const body = payload as { announcements?: unknown; hasMore?: unknown; totalAnnouncement?: unknown } | null
  if (!body || typeof body !== 'object') throw changed()
  const total = typeof body.totalAnnouncement === 'number' ? body.totalAnnouncement : null
  if (body.announcements === null) return { rows: [], hasMore: false, total }
  if (!Array.isArray(body.announcements)) throw changed()
  const rows = body.announcements.map((item: unknown): Row => {
    const record = item as Record<string, unknown> | null
    if (!record || typeof record !== 'object') throw changed()
    const { secCode, secName, announcementId, announcementTitle, announcementTime, adjunctUrl, announcementType } =
      record
    if (
      typeof secCode !== 'string' ||
      typeof announcementTitle !== 'string' ||
      typeof announcementTime !== 'number' ||
      (typeof announcementId !== 'string' && typeof announcementId !== 'number')
    )
      throw changed()
    const title = announcementTitle.trim()
    return {
      id: String(announcementId),
      time: announcementTime,
      // 认得出交易所的写成 600519.XSHG（点一行能联动到品种）；认不出的（B 股、基金、债券）留上游的代码原文。
      symbol: stockRef(secCode) ?? secCode,
      name: typeof secName === 'string' ? secName : '',
      title,
      category: typeof announcementType === 'string' ? announcementType : null,
      type: classifyAnnouncement(title),
      url: typeof adjunctUrl === 'string' && adjunctUrl !== '' ? `${CNINFO_FILE_URL}${adjunctUrl}` : null,
    }
  })
  return { rows, hasMore: body.hasMore === true, total }
}

/** 一个披露日（北京时间）的公告：手里的一份，和正在做的取数。 */
type Feed = {
  date: string
  category: string
  from: number
  /** 手里的一份：第一遍翻到哪算哪，翻完以后是接上了新公告的。 */
  scan: AnnouncementScan<Row> | null
  /** scan 是哪一刻核对过的。 */
  readAt: number
  /** 第一遍翻完了（取全、到上限、或翻到一半出错），以后只接新的。 */
  scanned: boolean
  /** 上一次从头翻是什么时候开始的。 */
  scannedAt: number
  /** 第一遍翻到一半出错的原因：翻到的照给，写明没取全。 */
  partial: string | null
  /**
   * 翻过一遍以后又取不到：一直照这个原因报错，直到下一次取成。不悄悄给旧表（#2754 Codex 意见）：
   * 前端查询出错时自己留着上一次的数写「停更」（src/analysis/functions.ts），旧表是空的也不会被说成「没有重要提醒」。
   */
  error: unknown
  scanning: Promise<void> | null
  refreshing: Promise<void> | null
  /** 第一遍每翻完一页叫一声。 */
  waiters: Set<() => void>
}

/** 最多留几天的：长假里不写日子要十来天，全部与增减持各一份，再加最近翻看过的几天；再多丢最久没用的。自定。 */
const MAX_FEEDS = 40

/** 北京时间「月-日 时:分」（MM-DD HH:mm），写进 source.incomplete。 */
const clock = (at: number) => new Date(at + BEIJING).toISOString().slice(5, 16).replace('T', ' ')
const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function createCninfo(
  provider: Provider,
  options: { url?: string; now?: () => number; firstWaitMs?: number } = {},
) {
  const now = options.now ?? Date.now
  const url = options.url ?? CNINFO_QUERY_URL
  const firstWait = options.firstWaitMs ?? FIRST_WAIT_MS
  const feeds = new Map<string, Feed>()

  const pagesOf =
    ({ date, category }: Feed) =>
    (pageNum: number): Promise<Page> =>
      provider.request(url, (body) => parseAnnouncements(decodeJson(body)), {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
        body: new URLSearchParams({
          pageNum: String(pageNum),
          pageSize: String(ANNOUNCEMENT_PAGE_SIZE),
          column: 'szse',
          tabName: 'fulltext',
          plate: '',
          stock: '',
          searchkey: '',
          secid: '',
          category,
          trade: '',
          seDate: `${date}~${date}`,
          sortName: '',
          sortType: '',
          isHLtitle: 'false',
        }).toString(),
      })

  /** from 只在收盘那天有用（翻到 15:00 就停）；别的日子整天都要。 */
  function feedOf(category: string, date: string, windowFrom: number): Feed {
    const from = Math.max(windowFrom, Date.parse(`${date}T00:00:00Z`) - BEIJING)
    const key = `${category}/${date}/${from}`
    const feed: Feed = feeds.get(key) ?? {
      date,
      category,
      from,
      scan: null,
      readAt: now(),
      scanned: false,
      scannedAt: 0,
      partial: null,
      error: null,
      scanning: null,
      refreshing: null,
      waiters: new Set(),
    }
    // 重新放到最后：Map 按放进去的次序排，最前面的就是最久没用的。
    feeds.delete(key)
    feeds.set(key, feed)
    if (feeds.size > MAX_FEEDS) feeds.delete(feeds.keys().next().value!)
    return feed
  }

  // 取数不接调用方的取消：几个格子共用一次翻页，一个格子关了不能让翻页停下（同 table-cache.ts）。

  /** 从头翻一遍。第一遍边翻边给；重翻的翻完才换上，之前手里还是上一份。读取时刻是第一页那一刻：之后新来的，下一次接新的时才补上。 */
  async function scanAll(feed: Feed): Promise<void> {
    const first = !feed.scanned
    let readAt = now()
    feed.scannedAt = readAt
    try {
      const scan = await scanAnnouncements(pagesOf(feed), feed.from, ANNOUNCEMENT_MAX_PAGES, (progress) => {
        if (progress.pages === 1) readAt = now()
        if (!first) return
        feed.scan = progress
        feed.readAt = readAt
        for (const wake of feed.waiters) wake()
      })
      feed.scan = scan
      feed.readAt = readAt
      feed.scanned = true
      feed.partial = null
      feed.error = null
    } catch (error) {
      // 第一遍翻到一半出错：翻到的照给，写明没取全。一页都没取到、或者手里的是旧的：照原因报。
      if (first && feed.scan) {
        feed.scanned = true
        feed.partial = reasonOf(error)
      } else feed.error = error
    }
  }

  function startScan(feed: Feed): void {
    feed.scanning ??= scanAll(feed).finally(() => {
      feed.scanning = null
    })
  }

  /** 接上新来的。接不严就在后台从头重翻（离上一遍满 RESCAN_MS 才翻），翻完之前手里还是核对过的那一份，读取时刻不动。 */
  async function refresh(feed: Feed, base: AnnouncementScan<Row>): Promise<void> {
    const at = now()
    try {
      const scan = feed.partial
        ? null
        : await refreshAnnouncements(pagesOf(feed), base, feed.from, ANNOUNCEMENT_MAX_PAGES)
      feed.error = null
      if (scan) {
        feed.scan = scan
        feed.readAt = at
      } else if (feed.partial || at - feed.scannedAt >= RESCAN_MS) startScan(feed)
    } catch (error) {
      feed.error = error
    }
  }

  const ttlOf = (feed: Feed) => (feed.date < beijingDate(now()) ? PAST_TTL : TTL)

  /** 把一天取到手：到点了接新的；第一遍还在翻就等到有 enough 条、翻完、或等满 firstWait。 */
  async function load(feed: Feed, enough = Infinity): Promise<Feed> {
    if (feed.scanned) {
      if (!feed.scanning && (feed.error !== null || now() - feed.readAt >= ttlOf(feed)))
        feed.refreshing ??= refresh(feed, feed.scan!).finally(() => {
          feed.refreshing = null
        })
      await feed.refreshing
    } else {
      feed.error = null
      startScan(feed)
      const scanning = feed.scanning!
      await new Promise<void>((resolve) => {
        const timer = setTimeout(done, firstWait)
        const check = () => {
          if (feed.scan && feed.scan.rows.length >= enough) done()
        }
        function done() {
          clearTimeout(timer)
          feed.waiters.delete(check)
          resolve()
        }
        feed.waiters.add(check)
        void scanning.then(done)
        check()
      })
    }
    if (feed.error !== null) throw feed.error
    return feed
  }

  /** 没取全时给只认通用字段的读者（Agent、原数）的一句：英文，同 dragon-tiger.ts 的 incomplete；界面按 coverage 自己写。 */
  function incompleteOf(days: readonly Feed[], coverage: CnAnnouncementsCoverage): string | undefined {
    if (coverage.complete) return undefined
    const span = `checked back to ${clock(coverage.reached)} Beijing time, not to ${clock(coverage.from)}`
    const failed = days.find((feed) => feed.partial !== null)
    if (failed) return `${failed.date} page ${failed.scan!.pages + 1} failed (${failed.partial}); ${span}`
    if (days.some((feed) => !feed.scanned)) return `Still paging; ${span}`
    return `Stopped at the source's ${ANNOUNCEMENT_MAX_PAGES}-page limit for one day; ${span}`
  }

  return {
    async query(kind: Kind, requested: string | undefined): Promise<DatasetTable> {
      const window = announcementWindow(now(), requested)
      if (window === null) throw new PoolUnavailableError('not_ready', `${requested} 还没到，没有这一天的公告`)
      const category = kind === 'holdings' ? HOLDINGS_CATEGORY : ''
      const days = await Promise.all(window.dates.map((date) => load(feedOf(category, date, window.from))))
      // 读取时刻是今天（或写的那天）那一份的：过去的日子 PAST_TTL 里核对过就算数，不拿它们把时刻往回拖。
      const readAt = Math.min(...days.filter((_, i) => i < 2).map((feed) => feed.readAt))
      const { rows: all, coverage } = mergeAnnouncementDays(
        window,
        readAt,
        days.map((feed) => feed.scan),
      )
      const rows =
        kind === 'all'
          ? all
          : all.filter((row) => (kind === 'reminders' ? row.type !== 'other' : HOLDINGS_TITLE.test(String(row.title))))
      const incomplete = incompleteOf(days, coverage)
      const table: DatasetTable & { coverage: CnAnnouncementsCoverage } = {
        dataset: CN_ANNOUNCEMENTS.id,
        asOf: Math.min(readAt, rows[0]?.time ?? readAt),
        availableAt: readAt,
        source: { provider: 'cninfo', fallback: false, ...(incomplete ? { incomplete } : {}) },
        coverage,
        rows,
      }
      return table
    },

    /** 最近一次收盘以来到此刻最新的 LATEST_ROWS 条，给重点资讯归并：从今天往前一天天凑，凑够就给，不等翻完，也不含记到明天的。 */
    async latest(): Promise<DatasetTable> {
      const window = announcementWindow(now())!
      const dates = window.dates.slice(1)
      const days: Feed[] = []
      const rows: Row[] = []
      let readAt: number | null = null
      for (const date of dates) {
        const feed = await load(feedOf('', date, window.from), LATEST_ROWS - rows.length)
        days.push(feed)
        rows.push(...(feed.scan?.rows ?? []))
        // 今天那一份的读取时刻，同 query。
        readAt ??= feed.readAt
        if (rows.length >= LATEST_ROWS) break
      }
      // 一页都没等到：不能当成「没有公告」，照实报没取到，重点资讯写明缺这一路。
      if (days.every((feed) => feed.scan === null))
        throw new PoolUnavailableError('not_ready', '公告还在取，第一页还没回来')
      rows.sort((a, b) => b.time - a.time)
      const availableAt = readAt ?? now()
      // 凑够 90 条就是最新的 90 条；不够又没翻到收盘那一刻，写明只看到哪里。
      const incomplete =
        rows.length < LATEST_ROWS
          ? incompleteOf(
              days,
              mergeAnnouncementDays(
                { ...window, dates },
                availableAt,
                days.map((feed) => feed.scan),
              ).coverage,
            )
          : undefined
      return {
        dataset: CN_ANNOUNCEMENTS.id,
        asOf: Math.min(availableAt, rows[0]?.time ?? availableAt),
        availableAt,
        source: { provider: 'cninfo', fallback: false, ...(incomplete ? { incomplete } : {}) },
        rows: rows.slice(0, LATEST_ROWS),
      }
    },
  }
}
