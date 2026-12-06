// SPDX-License-Identifier: AGPL-3.0-only
import { isTradingDay, previousTradingDay } from './rules'

// A 股公告的两件纯逻辑（#2745，复盘吧 Z98「今日重要提醒」）：按标题归类，和「这次翻页取全了没有」。不碰网络与文件：
// 本机服务（巨潮资讯）与模拟源都调这里，两边同一套口径；金样例在 cn-announcements.vectors.json（生成与标注见 scripts/cn_announcements_vectors.py）。
//
// 归类只看标题：巨潮的类别码（announcementType，如 01010503||010112）分不出监管、停牌、复牌。一条只归一类，按 ANNOUNCEMENT_RULES 的次序取第一个对上的，
// 都对不上是 other。关键字与排除词逐条写了出处：都是巨潮上真实出现过的标题（公告编号 announcementId、披露日、代码），2026-12-06 从
// www.cninfo.com.cn/new/hisAnnouncement/query 读（2026-12-04、12-05 两天全量，加 2026-06-01~12-05 按关键字搜）。
// 异常波动与严重异常波动单列，口径同偏离异动（#2660）：交易所《交易规则》里 3 日累计偏离触发的是「异常波动」，10 日、30 日的是「严重异常波动」
// （tick-stock-panel backend/app/services/abnormal_moves.py 第 3–9 行，MIT，读自提交 51f09291b372f8da2b7e9549e5ebdc640a1d6cd8；只照口径）。
// 公告标题怎么写由上市公司定，归类是按常见写法定的，会有漏的和错的（如「增持北京控股股份」是公司对外买股，标题分不出，归进增减持）。

/* oxlint-disable katana-i18n/no-cjk-literal -- 关键字拿来对公告标题（上游数据），不是界面文案 */

/** 公告类别，次序也是界面分组与药丸的次序；other 不进「今日重要提醒」。 */
export const ANNOUNCEMENT_TYPES = [
  'severeAbnormal',
  'abnormal',
  'regulatory',
  'suspend',
  'resume',
  'holdings',
  'other',
] as const
export type AnnouncementType = (typeof ANNOUNCEMENT_TYPES)[number]

type Rule = {
  type: Exclude<AnnouncementType, 'other'>
  /** 标题含其中任何一个就对上。 */
  words: readonly string[]
  /** 标题含其中任何一个就不算这一类（再往下找别的类）。 */
  not?: readonly string[]
}

/**
 * 归类规则，按次序取第一个对上的。次序的理由：严重异常波动的标题也含「异常波动」，排最前；「停牌核查结果暨复牌」是复牌，复牌排在停牌前；
 * 「异常波动暨停牌核查」「严重异常波动暨退市风险」先按异常波动归；监管排在增减持前（「减持……暨收到警示函」先看监管）。
 * 每个词的出处（巨潮公告编号 · 披露日 · 代码 · 标题）：
 * - 严重异常波动：1225708771 · 2026-12-04 · 688489「关于股票交易严重异常波动的公告」。
 * - 异常波动：1225706308 · 2026-12-04 · 000536「股票交易异常波动公告」；1225710324 · 603169 大股东的回函「关于对《……股票交易异常波动的问询函》的回函」也归这里（先于监管的「问询函」）。
 * - 监管：
 *   问询函 1225710264 · 2026-12-04 · 603501「关于收到上海证券交易所关于购买资产相关事项的监管问询函的公告」；
 *   关注函 1225356378 · 2026-06-07 · 301319「关于对深圳证券交易所关注函回复的公告」；
 *   监管函 1225666576 · 2026-11-11 · 003036「……收到深交所监管函和浙江证监局警示函的公告」；
 *   警示函 1225709736 · 2026-12-04 · 300384「关于收到北京证监局警示函的公告」；
 *   监管措施 1225707970 · 2026-12-04 · 300294「关于收到江西证监局《行政监管措施决定书》的公告」；
 *   立案 1225704647 · 2026-12-01 · 920152「关于公司收到中国证券监督管理委员会立案告知书的公告」；
 *   行政处罚 1225710246 · 2026-12-04 · 920023「……收到……《行政处罚事先告知书》的公告」；
 *   公开谴责 1225412917 · 2026-07-07 · 002221「……收到深圳证券交易所公开谴责处分决定的关注公告」；
 *   风险警示 1225710241 · 2026-12-04 · 920023「关于公司股票被叠加实施退市风险警示的提示性公告」；
 *   终止上市 1225708686 · 2026-12-04 · 300152「关于公司股票可能被终止上市的第八次风险提示公告」。
 *   排除「审核问询函」：再融资、重组的审核问答，不是监管动作（1225707491 · 2026-12-04 · 301076「……申请向特定对象发行股票的审核问询函的回复」）；
 *   排除「最近五年」：再融资例行披露的「最近五年（未）被证券监管部门……采取监管措施」（1225709306 · 300267、1225706789 · 603969，均 2026-12-04）。
 *   不用单字「监管」：「募集资金三方监管协议」（1225709272 · 002858）、「海外监管公告」（1225706271 · 601992）、「董事任职资格获监管机构核准」（1225708243 · 600926）都不是。
 * - 停牌：1225710245 · 2026-12-04 · 920023「股票停牌一个交易日公告」。排除「停牌前一个交易日」：重组里的股东名单（1225709857 · 2026-12-05 · 688059）；
 *   排除「不停牌」「无需停牌」「不申请停牌」沿用 #2474（说的是没停牌）；2026-06-01~12-05 按「不停牌」搜是 0 条，没读到实例，待核对。
 * - 复牌：1225705459 · 2026-12-04 · 603030「关于股票复牌暨风险提示的公告」；1225706337 · 600180「关于股票交易停牌核查结果暨复牌的风险提示公告」。
 * - 增减持：增持 1225709730 · 2026-12-04 · 300922「关于控股股东、实际控制人增持公司股份计划实施完毕的公告」；
 *   减持 1225706323 · 2026-12-02 · 920189「持股 5%以上股东减持股份结果公告」。
 */
export const ANNOUNCEMENT_RULES: readonly Rule[] = [
  { type: 'severeAbnormal', words: ['严重异常波动'] },
  { type: 'abnormal', words: ['异常波动'] },
  { type: 'resume', words: ['复牌'] },
  { type: 'suspend', words: ['停牌'], not: ['不停牌', '无需停牌', '不申请停牌', '停牌前一个交易日'] },
  {
    type: 'regulatory',
    words: ['问询函', '关注函', '监管函', '警示函', '监管措施', '立案', '行政处罚', '公开谴责', '风险警示', '终止上市'],
    not: ['审核问询函', '最近五年'],
  },
  { type: 'holdings', words: ['增持', '减持'] },
]
/* oxlint-enable katana-i18n/no-cjk-literal */

/** 一条公告的标题 → 类别。空标题是 other。 */
export function classifyAnnouncement(title: string): AnnouncementType {
  for (const rule of ANNOUNCEMENT_RULES) {
    if (!rule.words.some((word) => title.includes(word))) continue
    if (rule.not?.some((word) => title.includes(word))) continue
    return rule.type
  }
  return 'other'
}

const BEIJING = 8 * 3_600_000
const DAY = 86_400_000
const CLOSE_MINUTE = 15 * 60

const beijingDate = (at: number) => new Date(at + BEIJING).toISOString().slice(0, 10)
/** 北京时间某日 00:00 的毫秒时刻。 */
const dayStart = (date: string) => Date.parse(`${date}T00:00:00Z`) - BEIJING
const nextDay = (date: string) => beijingDate(dayStart(date) + DAY)

/**
 * 一次取公告要覆盖的时间段 [from, to)（毫秒）与给上游的披露日区间（北京时间，含两头）。
 * - 不写日子：最近一次收盘（交易日 15:00）以来，到 to（最后一个披露日结束）。盘后看的是今天 15:00 以来，盘前与盘中看的是上一个交易日 15:00 以来；
 *   周末、假日打开是之前最近一个交易日 15:00 以来。
 * - 写了日子：那一天（北京时间）00:00 到次日 00:00 披露的全部；周末、假日也有公告，不要求是交易日。
 * 晚于今天的日子是 null（还没到）。
 */
export type AnnouncementWindow = { from: number; to: number; firstDate: string; lastDate: string; sinceClose: boolean }

export function announcementWindow(now: number, requested?: string): AnnouncementWindow | null {
  const today = beijingDate(now)
  if (requested !== undefined) {
    if (requested > today) return null
    return {
      from: dayStart(requested),
      to: dayStart(nextDay(requested)),
      firstDate: requested,
      lastDate: requested,
      sinceClose: false,
    }
  }
  const minute = Math.floor((now + BEIJING) / 60_000) % (24 * 60)
  const closedToday = isTradingDay(today, 'cn') && minute >= CLOSE_MINUTE
  // previousTradingDay 是严格早于：周末、假日从明天往前找，才找得到今天之前最近的一个。
  const since = closedToday ? today : previousTradingDay(isTradingDay(today, 'cn') ? today : nextDay(today), 'cn')
  return {
    from: dayStart(since) + CLOSE_MINUTE * 60_000,
    to: dayStart(nextDay(today)),
    firstDate: since,
    lastDate: today,
    sinceClose: true,
  }
}

/** 巨潮一页最多 30 条（给 100、200 也只回 30，2026-11-20 实测，见本机服务 cninfo.ts）；模拟源照同样的页大小翻。 */
export const ANNOUNCEMENT_PAGE_SIZE = 30

/**
 * 「全部」最多翻几页：100 页（3000 条）。依据（2026-12-06 实测巨潮全量）：2026-12-04（周五）这一天 1309 条（44 页），其中 1024 条只写了日子
 * （时刻是 00:00:00，排在当天带时刻的后面）；2026-12-05（周六）1604 条全是只写日子的（周五晚上披露的记到次日）。周一盘前「上一个交易日 15:00 以来」
 * 就是周五 15:00 以后的 277 条加周六 1604 条加周日的，约 1900 条（63 页），留五成余量取 100 页。年报、半年报截止日一天上万条，翻不完，
 * 照实写「取不全」（coverage.complete 为 false），不悄悄截断；高峰日实测与要不要按时间段分批取在测量票 #2751。
 */
export const ANNOUNCEMENT_MAX_PAGES = 100

/** 翻到的最后一页：这一页最早的一条的时刻（空页是 null），上游说后面还有没有。 */
export type ScanPage = { oldest: number | null; hasMore: boolean }

/**
 * 翻页取全了没有（新的在前地往后翻）：上游说没有下一页了，或这一页最早的一条已经早于 from（再往后都更早）。
 * 正好等于 from 不算：只写日子的公告时刻都是当天 00:00:00，同一刻的可能还在下一页（2026-12-04 一天 1024 条同一刻）。
 */
export function scanComplete(from: number, last: ScanPage): boolean {
  return !last.hasMore || (last.oldest !== null && last.oldest < from)
}

/**
 * 这次取数实际覆盖了哪一段（表头的 coverage，契约见 wire/cn/premarket.ts）：from、to 是要覆盖的段（to 不晚于读取时刻），
 * reached 是查到的最早一刻（取全时等于 from），complete 是取全了没有。
 */
export type AnnouncementCoverage = { from: number; to: number; reached: number; complete: boolean }

export function announcementCoverage(
  window: Pick<AnnouncementWindow, 'from' | 'to'>,
  readAt: number,
  scan: { complete: boolean; oldest: number | null },
): AnnouncementCoverage {
  const to = Math.min(window.to, readAt)
  const reached = scan.complete ? window.from : Math.max(window.from, Math.min(scan.oldest ?? to, to))
  return { from: window.from, to, reached, complete: scan.complete }
}

/** 一页上游的行（至少有 id 与 time）。 */
export type AnnouncementPageRow = { id: string; time: number }

/**
 * 新的在前地翻页，直到取全或翻到 maxPages：每一页去重（翻页期间新公告进来会把行往后挤，同一条可能出现两次）、只留 time ≥ from 的。
 * 每翻完一页调一次 onPage（本机服务拿它把翻到一半的结果先给出去）。fetchPage 的页码从 1 起。
 */
export async function scanAnnouncements<Row extends AnnouncementPageRow>(
  fetchPage: (page: number) => Promise<{ rows: Row[]; hasMore: boolean }>,
  from: number,
  maxPages: number,
  onPage?: (progress: ScanProgress<Row>) => void,
): Promise<ScanProgress<Row>> {
  const seen = new Set<string>()
  const rows: Row[] = []
  let oldest: number | null = null
  let progress: ScanProgress<Row> = { rows, pages: 0, complete: false, oldest }
  for (let page = 1; page <= maxPages; page++) {
    const result = await fetchPage(page)
    for (const row of result.rows) {
      oldest = oldest === null ? row.time : Math.min(oldest, row.time)
      if (row.time < from || seen.has(row.id)) continue
      seen.add(row.id)
      rows.push(row)
    }
    const last: ScanPage = {
      oldest: result.rows.length === 0 ? null : Math.min(...result.rows.map((row) => row.time)),
      hasMore: result.hasMore && result.rows.length > 0,
    }
    progress = { rows, pages: page, complete: scanComplete(from, last), oldest }
    onPage?.(progress)
    if (progress.complete) break
  }
  return progress
}

/** 翻到现在的结果：留下的行（按翻到的次序）、翻了几页、取全了没有、翻到的最早一刻（含早于 from 的）。 */
export type ScanProgress<Row> = { rows: Row[]; pages: number; complete: boolean; oldest: number | null }
