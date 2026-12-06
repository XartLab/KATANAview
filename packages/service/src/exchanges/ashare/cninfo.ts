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
// - 只写了日子的公告 announcementTime 是那天 00:00:00（2026-12-04 一天 1309 条里 1024 条），排在当天带时刻的后面；晚上披露的记到次日
//   （2026-12-05 周六 1604 条全是 00:00）。所以「全部」不能只看最新几页：按页翻到时间段的开头为止（#2745，判定与上限在市场包 cn-announcements.ts）。
// 标题是上市公司写的文字，Agent 读到按外部内容对待（前端 agent-trust.ts）。

import {
  ANNOUNCEMENT_MAX_PAGES,
  ANNOUNCEMENT_PAGE_SIZE,
  announcementCoverage,
  announcementWindow,
  classifyAnnouncement,
  scanAnnouncements,
  type AnnouncementWindow,
  type ScanProgress,
} from '@katanaview/market/cn-announcements'
import { CN_ANNOUNCEMENTS, type CnAnnouncementsCoverage } from '@katanaview/market/wire/cn/premarket'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { decodeJson, UpstreamError, type Provider } from '../http.ts'
import { PoolUnavailableError, stockRef } from './pools.ts'

export const CNINFO_QUERY_URL = 'http://www.cninfo.com.cn/new/hisAnnouncement/query'
export const CNINFO_FILE_URL = 'http://static.cninfo.com.cn/'
const BEIJING = 8 * 3_600_000
/** 「增减持」要把股权变动类翻完再按标题筛：2026-11-19 一天 128 条（5 页），留到 10 页（300 条）的余量；自定。 */
const HOLDINGS_PAGES = 10
const HOLDINGS_CATEGORY = 'category_gqbd_szsh;'
const HOLDINGS_TITLE = /增持|减持/
/**
 * 取全以后隔多久从头重翻：5 分钟，待定（测量票 #2751）。一次全翻按每秒一页要 45–63 秒（2026-12-04、12-05 实测 44、54 页），一分钟一翻等于一直在翻；
 * 同一刻（00:00）那一大块里新公告插在哪没量清，做不了只翻新的增量。两次重翻之间给的是上一次的结果，读取时刻（availableAt）照实写那一次。
 */
const RESCAN_MS = 5 * 60_000
/**
 * 第一次取（手里还没有翻完的一份）最多等多久就先把翻到的给出去：8 秒。依据：前端取数 10 秒转琥珀条加重试（ui/Loading，#1234），留 2 秒；
 * 没翻完的写 complete false 与查到哪一刻，后台接着翻，下一次刷新拿到更多。真实网络下能翻几页在测量票 #2751。
 */
const FIRST_WAIT_MS = 8_000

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
type Page = { rows: Row[]; hasMore: boolean }

/** 一页响应 → 行（带按标题归的类别 type）。announcements 是 null（那一天没有）是空页；不是数组、条目缺字段是格式变了。 */
export function parseAnnouncements(payload: unknown): Page {
  const body = payload as { announcements?: unknown; hasMore?: unknown } | null
  if (!body || typeof body !== 'object') throw changed()
  if (body.announcements === null) return { rows: [], hasMore: false }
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
  return { rows, hasMore: body.hasMore === true }
}

/** 一次翻页：翻到哪了（每页更新）、什么时候读的最后一页、翻完了没有（取全或到上限）、出错的原因。 */
type Scan = {
  window: AnnouncementWindow
  progress: ScanProgress<Row>
  readAt: number
  finished: boolean
  error: unknown
  run: Promise<void>
}

/** 北京时间「月-日 时:分」（MM-DD HH:mm），写进 source.incomplete。 */
const clock = (at: number) => new Date(at + BEIJING).toISOString().slice(5, 16).replace('T', ' ')

export function createCninfo(
  provider: Provider,
  options: { url?: string; now?: () => number; firstWaitMs?: number } = {},
) {
  const now = options.now ?? Date.now
  const url = options.url ?? CNINFO_QUERY_URL
  const firstWait = options.firstWaitMs ?? FIRST_WAIT_MS
  /** 每个时间段（范围 + 披露日区间）：上一次翻完的一份（latest）与正在翻的一份（running）。 */
  // failed：上一次重翻出错、手里只有旧的一份时记下原因，直到下一次翻成功。期间照原因报错，不悄悄给旧表（#2754 Codex 意见）：
  // 前端 query 出错时自己留着上一次的数并写「停更」（src/analysis/functions.ts），旧表是空的也不会被说成「这段时间没有提醒」。
  const scans = new Map<string, { latest: Scan | null; running: Scan | null; failed: unknown }>()

  const page = (pageNum: number, range: string, category: string): Promise<Page> =>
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
        seDate: range,
        sortName: '',
        sortType: '',
        isHLtitle: 'false',
      }).toString(),
    })

  const start = (kind: 'all' | 'holdings', window: AnnouncementWindow): Scan => {
    const scan: Scan = {
      window,
      progress: { rows: [], pages: 0, complete: false, oldest: null },
      readAt: now(),
      finished: false,
      error: null,
      run: Promise.resolve(),
    }
    const range = `${window.firstDate}~${window.lastDate}`
    const category = kind === 'holdings' ? HOLDINGS_CATEGORY : ''
    const limit = kind === 'holdings' ? HOLDINGS_PAGES : ANNOUNCEMENT_MAX_PAGES
    // 不把调用方的取消传给上游：几个格子共用一次翻页，一个格子关了不能让翻页停下（同 table-cache.ts）。
    scan.run = scanAnnouncements(
      (n) => page(n, range, category),
      window.from,
      limit,
      (progress) => {
        scan.progress = progress
        scan.readAt = now()
      },
    ).then(
      () => {
        scan.finished = true
      },
      (error: unknown) => {
        scan.error = error
        scan.finished = true
      },
    )
    return scan
  }

  const table = (kind: 'all' | 'holdings', scan: Scan): DatasetTable => {
    const { progress, window, readAt } = scan
    const rows = progress.rows
      .filter((row) => kind !== 'holdings' || HOLDINGS_TITLE.test(String(row.title)))
      .sort((a, b) => b.time - a.time)
    const coverage = announcementCoverage(window, readAt, progress)
    const limit = kind === 'holdings' ? HOLDINGS_PAGES : ANNOUNCEMENT_MAX_PAGES
    // 给只认通用字段的读者（Agent、原数）：英文，同 dragon-tiger.ts 的 incomplete；界面按 coverage 自己写。
    const span = `checked back to ${clock(coverage.reached)} Beijing time, not to ${clock(window.from)}`
    const incomplete = coverage.complete
      ? undefined
      : scan.error
        ? `Page ${progress.pages + 1} failed (${scan.error instanceof Error ? scan.error.message : 'unknown error'}); ${span}`
        : progress.pages >= limit
          ? `Stopped at the ${limit}-page limit (${limit * ANNOUNCEMENT_PAGE_SIZE} rows); ${span}`
          : `Still paging (${progress.pages} pages so far); ${span}`
    const out: DatasetTable & { coverage: CnAnnouncementsCoverage } = {
      dataset: CN_ANNOUNCEMENTS.id,
      asOf: Math.min(readAt, rows[0]?.time ?? readAt),
      availableAt: readAt,
      source: { provider: 'cninfo', fallback: false, ...(incomplete ? { incomplete } : {}) },
      coverage,
      rows,
    }
    return out
  }

  return {
    async query(kind: 'all' | 'holdings', requested: string | undefined): Promise<DatasetTable> {
      const window = announcementWindow(now(), requested)
      if (window === null) throw new PoolUnavailableError('not_ready', `${requested} 还没到，没有这一天的公告`)
      const mode = window.sinceClose ? 'since' : 'day'
      const key = `${kind}/${mode}/${window.firstDate}~${window.lastDate}`
      // 「收盘以来」换了一段（过了 15:00、换了天），旧的那段不会再有人问，丢掉；写了日子的留着（往回翻日子还会用）。
      if (window.sinceClose)
        for (const old of scans.keys()) if (old.startsWith(`${kind}/since/`) && old !== key) scans.delete(old)
      const state = scans.get(key) ?? { latest: null, running: null, failed: null }
      scans.set(key, state)
      if (state.running === null && (state.latest === null || now() - state.latest.readAt >= RESCAN_MS))
        state.running = start(kind, window)
      const running = state.running
      if (running && state.latest === null && !running.finished) {
        let timer: ReturnType<typeof setTimeout> | undefined
        await Promise.race([running.run, new Promise<void>((resolve) => (timer = setTimeout(resolve, firstWait)))])
        clearTimeout(timer)
      }
      if (running?.finished) {
        state.running = null
        // 一页都没取到就出错：没有可给的，照上游的原因报（下一次再从头翻）。
        if (running.error !== null && running.progress.pages === 0) {
          if (state.latest) state.failed = running.error
          throw running.error
        }
        // 翻到一半出错：有旧结果就记下失败并报错（同上）；没有旧的就给翻到的那部分（写明没取全）。
        if (running.error !== null && state.latest !== null) state.failed = running.error
        else {
          state.latest = running
          state.failed = null
        }
      }
      if (state.failed !== null) throw state.failed
      return table(kind, state.latest ?? running!)
    },
  }
}
