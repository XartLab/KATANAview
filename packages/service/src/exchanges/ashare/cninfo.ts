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
// 标题是上市公司写的文字，Agent 读到按外部内容对待（前端 agent-trust.ts）。

import { CN_ANNOUNCEMENTS } from '@katanaview/market/wire/cn/premarket'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { isTradingDay, previousTradingDay } from '@katanaview/market/rules'
import { decodeJson, UpstreamError, type Provider } from '../http.ts'
import { beijingDate } from './periods.ts'
import { PoolUnavailableError, stockRef } from './pools.ts'
import { createTableCache } from './table-cache.ts'

export const CNINFO_QUERY_URL = 'http://www.cninfo.com.cn/new/hisAnnouncement/query'
export const CNINFO_FILE_URL = 'http://static.cninfo.com.cn/'
const BEIJING = 8 * 3_600_000
const CLOSE_MINUTE = 15 * 60
/** 一页最多 30 条（上游的上限）。 */
const PAGE_SIZE = 30
/** 「全部」只取最新的 3 页（90 条）：一天上千条，看板一格放不下，要全的用「增减持」或写日子；自定。 */
const ALL_PAGES = 3
/** 「增减持」要把股权变动类翻完再按标题筛：2026-11-19 一天 128 条（5 页），留到 10 页（300 条）的余量；自定。 */
const HOLDINGS_PAGES = 10
const HOLDINGS_CATEGORY = 'category_gqbd_szsh;'
const HOLDINGS_TITLE = /增持|减持/
const TTL = 60_000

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

type Page = { rows: DatasetRow[]; hasMore: boolean }

/** 一页响应 → 行。announcements 是 null（那一天没有）是空页；不是数组、条目缺字段是格式变了。 */
export function parseAnnouncements(payload: unknown): Page {
  const body = payload as { announcements?: unknown; hasMore?: unknown } | null
  if (!body || typeof body !== 'object') throw changed()
  if (body.announcements === null) return { rows: [], hasMore: false }
  if (!Array.isArray(body.announcements)) throw changed()
  const rows = body.announcements.map((item: unknown): DatasetRow => {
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
    return {
      id: String(announcementId),
      time: announcementTime,
      // 认得出交易所的写成 600519.XSHG（点一行能联动到品种）；认不出的（B 股、基金、债券）留上游的代码原文。
      symbol: stockRef(secCode) ?? secCode,
      name: typeof secName === 'string' ? secName : '',
      title: announcementTitle.trim(),
      category: typeof announcementType === 'string' ? announcementType : null,
      url: typeof adjunctUrl === 'string' && adjunctUrl !== '' ? `${CNINFO_FILE_URL}${adjunctUrl}` : null,
    }
  })
  return { rows, hasMore: body.hasMore === true }
}

export function createCninfo(provider: Provider, options: { url?: string; now?: () => number } = {}) {
  const now = options.now ?? Date.now
  const url = options.url ?? CNINFO_QUERY_URL
  const cache = createTableCache(now)

  const page = (pageNum: number, range: string, category: string): Promise<Page> =>
    provider.request(url, (body) => parseAnnouncements(decodeJson(body)), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body: new URLSearchParams({
        pageNum: String(pageNum),
        pageSize: String(PAGE_SIZE),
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

  return {
    async query(kind: 'all' | 'holdings', requested: string | undefined): Promise<DatasetTable> {
      const at = now()
      const today = beijingDate(at)
      if (requested !== undefined && requested > today)
        throw new PoolUnavailableError('not_ready', `${requested} 还没到，没有这一天的公告`)
      // 不写日子：最近一次收盘（15:00）以来；写了日子：那一天披露的（周末、假日也有公告，不要求是交易日）。
      const local = new Date(at + BEIJING)
      const closed = isTradingDay(today, 'cn') && local.getUTCHours() * 60 + local.getUTCMinutes() >= CLOSE_MINUTE
      const since =
        requested !== undefined
          ? null
          : closed
            ? today
            : previousTradingDay(isTradingDay(today, 'cn') ? today : nextDay(today), 'cn')
      const from = requested ?? since!
      const to = requested ?? today
      const cutoff = since === null ? -Infinity : Date.parse(`${since}T00:00:00Z`) - BEIJING + CLOSE_MINUTE * 60_000
      return cache(`${CN_ANNOUNCEMENTS.id}/${kind}/${from}~${to}`, TTL, async () => {
        const category = kind === 'holdings' ? HOLDINGS_CATEGORY : ''
        const limit = kind === 'holdings' ? HOLDINGS_PAGES : ALL_PAGES
        const rows: DatasetRow[] = []
        for (let pageNum = 1; pageNum <= limit; pageNum++) {
          const result = await page(pageNum, `${from}~${to}`, category)
          rows.push(...result.rows)
          if (!result.hasMore || result.rows.length === 0) break
          // 新的在前：这一页最后一条已经早于收盘时刻，后面的都不用翻了。
          if (cutoff > -Infinity && (result.rows.at(-1)!.time as number) < cutoff) break
        }
        const kept = rows
          .filter((row) => (row.time as number) >= cutoff)
          .filter((row) => kind !== 'holdings' || HOLDINGS_TITLE.test(String(row.title)))
          .sort((a, b) => (b.time as number) - (a.time as number))
        const fetchedAt = now()
        return {
          dataset: CN_ANNOUNCEMENTS.id,
          asOf: Math.min(fetchedAt, (kept[0]?.time as number) ?? fetchedAt),
          availableAt: fetchedAt,
          source: { provider: 'cninfo', fallback: false },
          rows: kept,
        }
      })
    },
  }
}

/** 周末、假日打开：「上一个交易日」要从明天往前找才包含今天之前最近的一个（previousTradingDay 是严格早于）。 */
function nextDay(date: string): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
}
