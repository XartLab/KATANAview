// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { parseSymbolRef } from '@katanaview/market/catalog'
import type { DatasetRow, DatasetTable } from '@katanaview/market/wire/dataset'

// 新闻数据的读法（XartLab/KATANAview#2189）：新闻面板、K 线上的事件栏、品种详情、稿件的提示词共用。
// 数据只来自新闻包的数据集 news.feed / news.days / news.themes / news.meta（运行器 packages/service/example-packs/news）；
// 前端不直接连 newsnow（它只认本机，也不回 CORS 头）。格子只放标量，所以列表（标的、题材、同组来源）是「,」连起来的文本。

export type NewsDirection = 'positive' | 'negative' | 'neutral'
export type NewsMarket = 'cn' | 'us' | 'crypto'

/** 数据集里的一条新闻（news.feed 的一行读成有类型的样子）。 */
export type NewsRow = {
  /** 行的键：组的 groupId（没有就是 seq），翻页与刷新按它合并。 */
  key: string
  groupId: number | null
  /** 服务的入库顺序号（单调递增）。 */
  seq: number | null
  /** 排序时间（毫秒）：服务的 feedTs。 */
  time: number
  /** 服务第一次采到它的时间（毫秒）：time 可能是发布时间、早于首见；复盘要分清「发布」和「拿得到」。 */
  firstSeenAt: number | null
  /** time 是发布时间（published）还是首见时间（firstSeen）。 */
  timeBasis: string | null
  source: string
  sourceId: string
  title: string
  url: string | null
  sourcesCount: number
  memberSources: string[]
  category: string | null
  symbols: string[]
  reactionPercent?: number
  /** false 是还没标；true 是标过（impact、direction 各自仍可能缺）。 */
  tagged: boolean
  impact: string | null
  direction: NewsDirection | null
  gist: string | null
  /** null 是模型没给，[] 是给了但没有。 */
  themes: string[] | null
  market: string | null
  tradeDate: string | null
  /** pre / open / lunch / post / closed 之类，按市场（服务给什么就是什么）。 */
  session: string | null
}

const text = (cell: unknown): string | null => (typeof cell === 'string' && cell !== '' ? cell : null)
const list = (cell: unknown): string[] =>
  typeof cell === 'string' && cell !== '' ? cell.split(',').filter((item) => item !== '') : []

const isDirection = (cell: unknown): cell is NewsDirection =>
  cell === 'positive' || cell === 'negative' || cell === 'neutral'

/** 一行读成 NewsRow；缺键、缺时间、缺标题的不认（运行器已经丢过一遍，这里是第二道，不补假值）。 */
export function readNewsRow(row: DatasetRow): NewsRow | null {
  const key = row.key
  const title = text(row.title)
  if ((typeof key !== 'string' && typeof key !== 'number') || typeof row.time !== 'number' || title === null)
    return null
  return {
    key: String(key),
    groupId: typeof row.groupId === 'number' ? row.groupId : null,
    seq: typeof row.seq === 'number' ? row.seq : null,
    time: row.time,
    firstSeenAt: typeof row.firstSeenAt === 'number' ? row.firstSeenAt : null,
    timeBasis: text(row.timeBasis),
    source: text(row.source) ?? '',
    sourceId: text(row.sourceId) ?? '',
    title,
    url: text(row.url),
    sourcesCount: typeof row.sourcesCount === 'number' ? row.sourcesCount : 1,
    memberSources: list(row.memberSources),
    category: text(row.category),
    symbols: list(row.symbols),
    ...(typeof row.reactionPercent === 'number' && Number.isFinite(row.reactionPercent)
      ? { reactionPercent: row.reactionPercent }
      : {}),
    tagged: row.tagged === true,
    impact: text(row.impact),
    direction: isDirection(row.direction) ? row.direction : null,
    gist: text(row.gist),
    themes: row.themes === null || row.themes === undefined ? null : list(row.themes),
    market: text(row.market),
    tradeDate: text(row.tradeDate),
    session: text(row.session),
  }
}

/** 品种所属的新闻市场（按场所算，不靠服务推）；认不得的场所是 null。 */
export function newsMarketOf(symbol: string): NewsMarket | null {
  const venue = parseSymbolRef(symbol).venue?.id
  if (venue === undefined) return null
  if (venue === 'XSHG' || venue === 'XSHE' || venue === 'BJSE') return 'cn'
  if (venue === 'XNAS' || venue === 'XNYS' || venue === 'ARCX' || venue === 'XASE' || venue === 'BATS') return 'us'
  if (venue === 'BINANCE' || venue === 'SIM') return 'crypto'
  return null
}

/** 服务一页最多给多少行（server/feed/service.ts 的 MAX_LIMIT，eba18ff，2026-11-27 读）。 */
export const NEWS_PAGE = 200

export type NewsQuery = (dataset: string, params: Record<string, unknown>, signal: AbortSignal) => Promise<DatasetTable>

export type NewsPage = {
  rows: NewsRow[]
  /** 服务还有更多（最后一页的 nextCursor 不是空）。 */
  more: boolean
  /** 最后一页带的游标；没有更多是 null。 */
  cursor: string | null
  /** 数据集自己说这张表不全的原因（source.incomplete）。 */
  incomplete: string | null
}

/** 取一页：游标放在最后一行的 nextCursor 列（宿主只留 rows 与 source，运行器把游标写在这里）。 */
export async function fetchNewsPage(
  query: NewsQuery,
  params: Record<string, unknown>,
  signal: AbortSignal,
): Promise<NewsPage> {
  const table = await query('news.feed', { limit: NEWS_PAGE, ...params }, signal)
  const rows = table.rows.flatMap((row) => readNewsRow(row) ?? [])
  const cursor = text(table.rows.at(-1)?.nextCursor)
  return { rows, more: cursor !== null, cursor, incomplete: table.source.incomplete ?? null }
}

/** 顺着游标翻页取，最多取 maxRows 行；到了上限还有剩的，more 为真（调用方写「另有 N 条」，不悄悄丢）。 */
export async function fetchNewsRows(
  query: NewsQuery,
  params: Record<string, unknown>,
  signal: AbortSignal,
  maxRows: number,
): Promise<NewsPage> {
  const rows: NewsRow[] = []
  let cursor: string | null = null
  let incomplete: string | null = null
  for (;;) {
    const page: NewsPage = await fetchNewsPage(query, cursor === null ? params : { ...params, cursor }, signal)
    rows.push(...page.rows)
    incomplete = page.incomplete ?? incomplete
    cursor = page.cursor
    if (cursor === null || rows.length >= maxRows) break
  }
  return { rows: rows.slice(0, maxRows), more: cursor !== null || rows.length > maxRows, cursor, incomplete }
}

/** 过滤条件（K 线设置与事件栏共用）：影响类型、方向，逗号连起来给服务；空的不传。 */
export function filterParams(impact: readonly string[], direction: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {}
  if (impact.length > 0) out.impact = impact.join(',')
  if (direction.length > 0) out.direction = direction.join(',')
  return out
}

/** 时段的字（session 的取值见 newsnow 的 server/enrich/align.ts：pre / open / lunch / post / closed）；认不得的原样写。 */
export function sessionLabel(session: string): string {
  switch (session) {
    case 'pre':
      return t`盘前`
    case 'open':
      return t`盘中`
    case 'lunch':
      return t`午休`
    case 'post':
      return t`盘后`
    case 'closed':
      return t`休市`
    default:
      return session
  }
}

/** 方向的字：利好 / 利空 / 中性，没标写「未标」。界面上不写看涨、看跌（它们读起来像价格判断）。 */
export function directionLabel(direction: NewsDirection | null): string {
  switch (direction) {
    case 'positive':
      return t`利好`
    case 'negative':
      return t`利空`
    case 'neutral':
      return t`中性`
    default:
      return t`未标`
  }
}

/** 新闻原文链接只认 http(s)：来源是第三方内容，不让 javascript: 之类的地址进 href。 */
export const safeNewsUrl = (url: string | null): string | null =>
  url !== null && /^https?:\/\//i.test(url) ? url : null

/** 事件栏、区间栏最多载入多少行（同 news.themes 的 10 页 × 200，#2189 第 3 节）。 */
export const RAIL_MAX_ROWS = 2000

/**
 * 影响类型的名字（图表设置里「事件」页的多选项）：三个市场的分类表去重合并，「其他」排最后。名字由服务的分类表定
 * （newsnow 的 server/enrich/config/impact-types.json，eba18ff，2026-11-27 读），各市场不同；设置里按名字筛，选了别的市场才有的名字，这个市场就没有对得上的新闻。
 * 服务改了分类表，这里跟着改（认不得的名字只是选不到，不影响显示）。
 */
/* oxlint-disable katana-i18n/no-cjk-literal -- 服务分类表里的类型名（按名字匹配的数据标识），不是界面文案，不翻译 */
export const NEWS_IMPACT_NAMES: readonly string[] = [
  '公告',
  '政策与监管',
  '行业与题材',
  '公司经营',
  '外盘与宏观',
  '市场情绪',
  '财报与指引',
  '公司事件',
  '监管与诉讼',
  '宏观与央行',
  '分析师与评级',
  '项目与协议',
  '监管与合规',
  '交易所与托管',
  '链上与资金流',
  '宏观与跨市场',
  '其他',
]
/* oxlint-enable katana-i18n/no-cjk-literal */
