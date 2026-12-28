// SPDX-License-Identifier: AGPL-3.0-only
import { isTradingDay, previousTradingDay } from './rules'
import type { CN_ANNOUNCEMENT_TYPES, CnAnnouncementsCoverage } from './wire/cn/premarket'

// A 股公告的纯逻辑（#2745，复盘吧 Z98「今日重要提醒」）：按标题归类、取数的时间段、「这次翻页取全了没有」。不碰网络与文件：
// 本机服务（巨潮资讯）与模拟源都调这里，两边同一套口径；金样例在 cn-announcements.vectors.json（生成与标注见 scripts/cn_announcements_vectors.py）。
//
// 归类只看标题：巨潮的类别码（announcementType，如 01010503||010112）分不出监管、停牌、复牌。一条只归一类，按 ANNOUNCEMENT_RULES 的次序取第一个对上的，
// 都对不上是 other。关键字与排除词逐条写了出处，都是巨潮上真实的标题（公告编号 · 代码），从 www.cninfo.com.cn/new/hisAnnouncement/query 读：
// 2026-12-06 读 12-04、12-05 两天全量；2026-12-22 读 12-18~12-22、10-31（三季报截止日）全量，加 2026-06-22~12-22 按关键字搜。
// 异常波动与严重异常波动单列，口径同偏离异动（#2660）：交易所《交易规则》里 3 日累计偏离触发的是「异常波动」，10 日、30 日的是「严重异常波动」
// （tick-stock-panel backend/app/services/abnormal_moves.py 第 3–9 行，MIT，读自提交 51f09291b372f8da2b7e9549e5ebdc640a1d6cd8；只照口径）。
// 标题怎么写由上市公司定，归类会有漏的和错的。已知不收的：标题没写增还是减的「权益变动」（1225736499 · 600810）。

/** 公告类别（契约 CN_ANNOUNCEMENT_TYPES）；other 不进「今日重要提醒」。 */
export type AnnouncementType = (typeof CN_ANNOUNCEMENT_TYPES)[number]
/** 进提醒的类别。 */
export type ReminderType = Exclude<AnnouncementType, 'other'>

type Rule = {
  type: ReminderType
  match: RegExp
  /** 对上了就不算这一条规则（再往下找别的）。 */
  not?: RegExp
}

/**
 * 归类规则，按次序取第一个对上的。次序的理由：严重异常波动的标题也含「异常波动」，排最前；「撤销退市风险警示暨停牌」是好消息，排在退市与停牌前；
 * 「实施其他风险警示暨停牌」「异常波动暨将被终止上市」要紧的是退市那一半，退市排在异常波动、停牌前；「停牌核查结果暨复牌」是复牌，复牌排在停牌前；
 * 「异常波动问询函的回函」跟异常波动走，排在监管前。
 */
export const ANNOUNCEMENT_RULES: readonly Rule[] = [
  // 1225708771 · 688489「关于股票交易严重异常波动的公告」。排除转债：1225719602 · 300881「可转债交易严重异常波动公告」说的不是股票。
  { type: 'severeAbnormal', match: /严重异常波动/, not: /转债/ },
  // 撤销风险警示 1225697897 · 300366；申请撤销 1225735852 · 002689；撤销退市但仍是 ST 1225722908 · 002305；
  // 解除留置 1225733004 · 300276「关于公司董事解除留置的公告」。
  { type: 'cleared', match: /撤销.*风险警示|解除留置/ },
  // 风险警示（实施、叠加、进展）1225710241 · 920023、1225737099 · 603360；终止上市 1225737656 · 002024「可能因股价低于面值被终止上市」；
  // 强制退市 1225734309 · 688130；退市整理期 1225607489 · 002731。
  { type: 'delisting', match: /风险警示|终止上市|退市/ },
  // 异常波动 1225706308 · 000536；股价异常波动 1225737466 · 002269；大股东回函 1225710324 · 603169「关于对《……股票交易异常波动的问询函》的回函」。
  { type: 'abnormal', match: /异常波动/, not: /转债/ },
  // 复牌 1225705459 · 603030；1225706337 · 600180「停牌核查结果暨复牌」。排除转股的停复牌：转债改转股价时停的是转股（1225730076 · 603568）。
  { type: 'resume', match: /复牌/, not: /转股.*复牌/ },
  // 停牌 1225735565 · 600491。排除：停牌前一个交易日的股东名单（1225709857 · 688059）、停牌前的股价波动说明（1225563572 · 002870）、
  // 转股停牌（1225722463 · 601012、1225579962 · 688300「可转债转股连续停牌」）、转债停牌（1225547327 · 002998）、优先股停牌（1225694356 · 600000）；
  // 「不停牌」「无需停牌」「不申请停牌」沿用 #2474，半年里没搜到实例，待核对。
  { type: 'suspend', match: /停牌/, not: /停牌前|转股.*停牌|转债停牌|优先股|不停牌|无需停牌|不申请停牌/ },
  // 立案 1225704647 · 920152、立案告知书 1225599517 · 600576、立案调查进展 1225703444 · 688130。
  // 排除法院立案：「买卖合同纠纷案立案受理」1225614705 · 600114、「上诉案件受理立案」1225413886 · 688184。
  { type: 'regulatory', match: /立案/, not: /立案受理|受理立案/ },
  // 问询函 1225735538 · 920575；关注函 1225356378 · 301319；监管函 1225666576 · 003036；监管工作函 1225671109 · 603289；警示函 1225737300 · 002663；
  // 监管措施 1225736014 · 603360；监管谈话 1225734473 · 300745；责令改正 1225710451 · 000921；行政处罚 1225737465 · 300872；公开谴责 1225412917 · 002221；
  // 留置 1225710147 · 002531。「通报批评」「纪律处分」是交易所《纪律处分实施办法》的另两种，半年标题里没搜到，待核对。
  // 排除：审核问询函（再融资、重组的审核问答，1225737329 · 688295）；最近五年、近三年（再融资例行披露，1225737507 · 603228）；
  // 承诺函（1225417976 · 301362「关于行政处罚、诉讼、仲裁及诚信情况的承诺函」）。不用单字「监管」：募集资金三方监管协议（1225736038 · 301661）、
  // 《上市公司监管指引第7号》（1225737352 · 300424）、海外监管公告（1225706271 · 601992）都不是监管动作。
  {
    type: 'regulatory',
    match: /问询函|关注函|监管函|监管工作函|警示函|监管措施|监管谈话|责令改正|行政处罚|公开谴责|通报批评|纪律处分|留置/,
    not: /审核问询函|近[三五]年|承诺函/,
  },
  // 承诺不减持 1225729943 · 301262；未减持 1225735843 · 603059；未实施减持 1225735469 · 603039；提前终止减持 1225737562 · 301220：
  // 都是少了一份卖压，跟增持放一类，不算减持的风险。
  {
    type: 'increase',
    match: /不减持|不(通过|以|会)[^，。]*减持|未减持|未实施减持|终止减持|减持(股份)?(计划)?.*终止/,
  },
  // 减持 1225736749 · 920083、被动减持 1225670547 · 600545、拟减持预披露 1225677716 · 920247。
  // 排除只讲承诺条款的（1225730838 · 300437「离任董事持股及减持承诺事项的说明」）。
  { type: 'decrease', match: /减持/, not: /减持承诺|减持事项相关承诺/ },
  // 增持 1225737718 · 600606、增持专项贷款承诺函 1225727312 · 600079。排除公司对外买股权（1225734919 · 301007「关于增持参股公司股权暨关联交易」）；
  // 写成「增持北京控股股份」的标题分不出（1225705317 · 000987），已知误归。
  { type: 'increase', match: /增持/, not: /增持[^，。]{0,6}股权/ },
  // 股票交易风险提示：连涨以后公司自己提示炒作风险，跟异常波动一类（1225736811 · 688030、1225717962 · 603360「股票交易风险的提示性公告」）。
  { type: 'abnormal', match: /股票交易(的)?风险(的)?提示/ },
]

/** 一条公告的标题 → 类别。空标题是 other。 */
export function classifyAnnouncement(title: string): AnnouncementType {
  return ANNOUNCEMENT_RULES.find((rule) => rule.match.test(title) && !rule.not?.test(title))?.type ?? 'other'
}

/**
 * 类别的层级：risk 是要当心的（退市、监管、严重异常波动、减持），relief 是松一口气的（风险解除、复牌、增持与承诺不减持），其余 plain。
 * 只管排版与图标，不是买卖判断，也不用涨跌色画。次序是界面分组与药丸的次序：要当心的在前。
 */
export type ReminderLevel = 'risk' | 'plain' | 'relief'
export const REMINDER_LEVELS: Readonly<Record<ReminderType, ReminderLevel>> = {
  delisting: 'risk',
  regulatory: 'risk',
  severeAbnormal: 'risk',
  decrease: 'risk',
  abnormal: 'plain',
  suspend: 'plain',
  resume: 'relief',
  cleared: 'relief',
  increase: 'relief',
}

const BEIJING = 8 * 3_600_000
const DAY = 86_400_000
const CLOSE_MINUTE = 15 * 60

const beijingDate = (at: number) => new Date(at + BEIJING).toISOString().slice(0, 10)
/** 北京时间某日 00:00 的毫秒时刻。 */
const dayStart = (date: string) => Date.parse(`${date}T00:00:00Z`) - BEIJING
const nextDay = (date: string) => beijingDate(dayStart(date) + DAY)

/** 上游只写了日子（北京时间 00:00:00 整）的披露时刻：界面写日子，不写成「00:00 披露」。2026-12-22 读 12-21、12-22 两天 1732 条，1449 条是这样。 */
export const isDateOnly = (time: number): boolean => (time + BEIJING) % DAY === 0

/**
 * 一次取公告要覆盖的时间段 [from, to)（毫秒），和要问上游的披露日（北京时间，新的在前；一天一段，见 ANNOUNCEMENT_MAX_PAGES）。
 * - 不写日子：最近一次收盘（交易日 15:00）以来。盘后看的是今天 15:00 以来，盘前与盘中看的是上一个交易日 15:00 以来；
 *   周末、假日打开是之前最近一个交易日 15:00 以来。dates 多一个明天：晚上披露的上游记到次日 00:00
 *   （2026-12-22 00:23 读到 12-22 的 1261 条，编号跟 12-21 晚上带时刻的交错），只问到今天会漏掉一整晚。
 * - 写了日子：那一天（北京时间）00:00 到次日 00:00 披露的全部；周末、假日也有公告，不要求是交易日。
 * 晚于今天的日子是 null（还没到）。
 */
export type AnnouncementWindow = { from: number; to: number; dates: string[] }

export function announcementWindow(now: number, requested?: string): AnnouncementWindow | null {
  const today = beijingDate(now)
  if (requested !== undefined)
    return requested > today
      ? null
      : { from: dayStart(requested), to: dayStart(nextDay(requested)), dates: [requested] }
  const minute = Math.floor((now + BEIJING) / 60_000) % (24 * 60)
  const closedToday = isTradingDay(today, 'cn') && minute >= CLOSE_MINUTE
  // previousTradingDay 是严格早于：周末、假日从明天往前找，才找得到今天之前最近的一个。
  const since = closedToday ? today : previousTradingDay(isTradingDay(today, 'cn') ? today : nextDay(today), 'cn')
  const dates: string[] = []
  for (let date = since; date <= nextDay(today); date = nextDay(date)) dates.unshift(date)
  return { from: dayStart(since) + CLOSE_MINUTE * 60_000, to: dayStart(nextDay(today)), dates }
}

/** 巨潮一页最多 30 条（给 100、200 也只回 30，2026-11-20 实测，见本机服务 cninfo.ts）；模拟源照同样的页大小翻。 */
export const ANNOUNCEMENT_PAGE_SIZE = 30

/**
 * 一天最多翻几页：100 页（3000 条），是上游的上限：第 101 页起回的还是第 100 页那 30 条，hasMore 照样是真
 * （2026-12-22 实测 10-31，3179 条，翻到第 400 页去重后只有 3000 条）。所以按天分段问，一段一份上限：平常一天 460–1400 条，翻得完；
 * 定期报告截止前后翻不完（10-31 3179 条、10-30 5469 条、08-29 6780 条、04-29 26066 条），照实写「没查完」（coverage.complete 为 false）。
 */
export const ANNOUNCEMENT_MAX_PAGES = 100

/** 翻到的最后一页：这一页最早的一条的时刻（空页是 null），上游说后面还有没有。 */
export type ScanPage = { oldest: number | null; hasMore: boolean }

/**
 * 翻页取全了没有（新的在前地往后翻）：上游说没有下一页了，或这一页最早的一条已经早于 from（再往后都更早）。
 * 正好等于 from 不算：只写日子的公告时刻都是当天 00:00:00，同一刻的可能还在下一页（2026-12-22 一天 1261 条同一刻）。
 */
export function scanComplete(from: number, last: ScanPage): boolean {
  return !last.hasMore || (last.oldest !== null && last.oldest < from)
}

/** 一页上游的行（至少有 id 与 time）；total 是上游说的这一段一共几条（没给是 null）。 */
export type AnnouncementPageRow = { id: string; time: number }
export type AnnouncementPage<Row> = { rows: Row[]; hasMore: boolean; total: number | null }

/** 翻到现在的结果：留下的行、见过的编号（含早于 from 的）、翻了几页、取全了没有、翻到的最早一刻，和起头那一页写的总条数。 */
export type AnnouncementScan<Row> = {
  rows: readonly Row[]
  seen: ReadonlySet<string>
  pages: number
  complete: boolean
  oldest: number | null
  total: number | null
}

/**
 * 把各天翻到的（次序同 window.dates，新的在前；还没翻到的是 null）合成一张：行按时刻从新到旧，表头的 coverage 见 wire/cn/premarket.ts。
 * reached 从最新的一天往前数，停在第一个没翻完的那天：再往前就算翻过，中间也缺了一块，不能说确认过。
 */
export function mergeAnnouncementDays<Row extends AnnouncementPageRow>(
  window: AnnouncementWindow,
  readAt: number,
  days: readonly (AnnouncementScan<Row> | null)[],
): { rows: Row[]; coverage: CnAnnouncementsCoverage } {
  const rows = days.flatMap((day) => day?.rows ?? []).sort((a, b) => b.time - a.time)
  const to = Math.min(window.to, readAt)
  const open = days.findIndex((day) => day?.complete !== true)
  const oldest = open < 0 ? window.from : (days[open]?.oldest ?? dayStart(nextDay(window.dates[open]!)))
  return {
    rows,
    coverage: {
      from: window.from,
      to,
      reached: Math.max(window.from, Math.min(oldest, to)),
      complete: open < 0,
      scanned: rows.length,
    },
  }
}

/**
 * 新的在前地翻页，直到取全或翻到 maxPages：按编号去重（翻页期间新公告进来会把行往后挤，同一条可能出现两次），只留 time ≥ from 的。
 * 每翻完一页调一次 onPage（本机服务拿它把翻到一半的结果先给出去）。fetchPage 的页码从 1 起。
 */
export async function scanAnnouncements<Row extends AnnouncementPageRow>(
  fetchPage: (page: number) => Promise<AnnouncementPage<Row>>,
  from: number,
  maxPages: number,
  onPage?: (scan: AnnouncementScan<Row>) => void,
): Promise<AnnouncementScan<Row>> {
  let scan: AnnouncementScan<Row> = {
    rows: [],
    seen: new Set(),
    pages: 0,
    complete: false,
    oldest: null,
    total: null,
  }
  while (scan.pages < maxPages && !scan.complete) {
    const page = await fetchPage(scan.pages + 1)
    const last = page.rows.length === 0 ? null : Math.min(...page.rows.map((row) => row.time))
    const fresh = unseen(page.rows, scan.seen)
    scan = {
      rows: [...scan.rows, ...fresh.filter((row) => row.time >= from)],
      seen: new Set([...scan.seen, ...fresh.map((row) => row.id)]),
      pages: scan.pages + 1,
      complete: scanComplete(from, { oldest: last, hasMore: page.hasMore && page.rows.length > 0 }),
      oldest: last === null ? scan.oldest : Math.min(scan.oldest ?? last, last),
      total: scan.pages === 0 ? page.total : scan.total,
    }
    onPage?.(scan)
  }
  return scan
}

/**
 * 只翻最前面几页，把上一次翻完以后新来的接上；接不严就返回 null，由调用方从头重翻。
 * 「接严了」的证据是条数：上游说的总数比上次多几条，就得正好找到几条没见过的（2026-12-22 实测两天全量，去重后的条数与总数都是 1732）。
 * 总数少了（有公告撤下）、一整页都见过却还差几条（插在了后面）都算接不严。
 */
export async function refreshAnnouncements<Row extends AnnouncementPageRow>(
  fetchPage: (page: number) => Promise<AnnouncementPage<Row>>,
  base: AnnouncementScan<Row>,
  from: number,
  maxPages: number,
): Promise<AnnouncementScan<Row> | null> {
  const seen = new Set(base.seen)
  const added: Row[] = []
  let total: number | null = null
  for (let n = 1; n <= maxPages; n++) {
    const page = await fetchPage(n)
    total ??= page.total
    if (total === null || base.total === null) return null
    const fresh = unseen(page.rows, seen)
    for (const row of fresh) seen.add(row.id)
    added.push(...fresh)
    const missing = total - base.total - added.length
    if (missing === 0) return { ...base, rows: [...added.filter((row) => row.time >= from), ...base.rows], seen, total }
    if (missing < 0 || fresh.length === 0 || !page.hasMore) return null
  }
  return null
}

/** 没见过的行（同一页里重复的也只留一条）。 */
function unseen<Row extends AnnouncementPageRow>(rows: readonly Row[], seen: ReadonlySet<string>): Row[] {
  const own = new Set<string>()
  return rows.filter((row) => {
    if (seen.has(row.id) || own.has(row.id)) return false
    own.add(row.id)
    return true
  })
}

/**
 * 标题是不是中介机构出的配套文件（会计师、律师、评估、保荐对问询函的回复、对增持的法律意见书……）：同一件事公司自己有公告时，界面把它们收在公司那一条下面。
 * 例：1225735515 · 688016「立信会计师事务所(特殊普通合伙)关于……问询函的回复」、1225735512 · 688351「华泰联合证券有限责任公司关于……的回复」、
 * 1225731480 · 002164「浙江天册律师事务所关于……增持公司股份之法律意见书」。券商自己也是上市公司（1225602055 · 601198「东兴证券股份有限公司关于公司A股……」），后面紧跟「公司」的不算。
 */
const SUPPORTING =
  /(会计师|律师)事务所|律师（|评估(咨询)?有限(责任)?公司|资信评估|受托管理事务|独立董事|核查意见|法律意见书|(证券|国际金融)(承销保荐)?(股份有限|有限责任)公司(关于|对)(?!公司)/
export const isSupportingDocument = (title: string): boolean => SUPPORTING.test(title)
