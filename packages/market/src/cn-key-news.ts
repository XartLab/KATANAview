// SPDX-License-Identifier: AGPL-3.0-only

// A 股重点资讯（#2712，复盘吧 Z33「重点资讯：按来源与时间，Top6 加更多」）：把几路快讯（东方财富 7×24 快讯 cn.news、巨潮公告 cn.announcements，
// 都是仓库已接入的源，新闻授权另在 #1819）归并、分层、筛选。纯逻辑，不碰时钟与网络，不用 LLM 判定（Agent 另加注只能标「建议」）。
// - 去重：同一事件多条（同一源重发、几家源各报一次）合成一条，记下几条、几家来源。标题归一后完全相同，或字二元组 Dice 相似度到
//   SAME_EVENT_SIMILARITY 且两边标题里的数字一边包含另一边，算同一事件。
//   思路参照 QuantDinger 的 market_data_collector._get_news（按标题去重、相关的排前，backend_api_python，2026-12-06 读自 08da2f4），
//   它只认标题完全相同；这里多一层相似度，阈值与数字条件是我们实测定的（见常量）。
// - 分层：每条事件是「重点」或「普通」。重点按先后看：来源自带的重要标记（东方财富快讯的 titleColor 非 0，即网页上标红的）；
//   标题含监管 / 政策关键字（KEYWORDS）；涉及自选或持仓里的票。几条理由都记下，卡片上逐条写。
// - Top6：重点层按时间倒序取前 KEY_NEWS_TOP 条做首屏卡片，其余（重点的第 7 条起与普通的）按时间倒序折进「更多」。

/** 一条快讯或公告（归并之前）。source 是来源的编号（界面按它写名字、按它筛），同一个源的条目编号一样。 */
export type NewsItem = {
  id: string
  /** 发布时刻，毫秒 epoch。 */
  time: number
  title: string
  summary: string
  /** 来源自己标了重点（东方财富快讯标红）。 */
  flagged: boolean
  /** 涉及的品种（ref，如 600519.XSHG）。 */
  symbols: readonly string[]
  source: string
}

/** 判为重点的理由：来源标红、监管关键字、政策关键字、涉及自选、涉及持仓。 */
export type KeyReason = 'flagged' | 'regulation' | 'policy' | 'watchlist' | 'holding'

/** 归并后的一件事。 */
export type NewsEvent = {
  /** 最新那一条的编号。 */
  id: string
  /** 最新那一条的时刻。 */
  time: number
  /** 最早那一条的时刻（合了几条时卡片写「首发」）。 */
  firstTime: number
  /** 最新那一条的标题与正文。 */
  title: string
  summary: string
  /** 所有条目涉及的品种，去重，按出现先后。 */
  symbols: string[]
  /** 报过这件事的来源，去重，最新的在前。 */
  sources: string[]
  /** 合了几条。 */
  count: number
  /** 合进来的条目编号，新的在前。 */
  ids: string[]
  /** 命中的关键字（KEYWORDS 的 word），按表里的顺序。 */
  keywords: string[]
  /** 判为重点的理由，按 KeyReason 的顺序；空是普通。 */
  reasons: KeyReason[]
  key: boolean
}

/** 自选与持仓的品种（ref）。 */
export type MineSymbols = { watchlist: readonly string[]; holdings: readonly string[] }

/** 首屏几张卡。依据：复盘吧 Z33「Top6 加更多」（docs/parity/fupanba.md 与 #2712 的实现决定）。 */
export const KEY_NEWS_TOP = 6

/**
 * 两条标题算同一事件的相似度下限（字二元组 Dice，0–1），还要求两边标题里的数字一边包含另一边。
 * 依据：实测 2026-12-06，东方财富 7×24 快讯 getFastNewsList?pageSize=200（12-05 05:09 – 12-06 02:52，200 条）两两算：
 * ≥0.7 一对、0.6–0.7 三对；四对里两对是同一事件（0.76「11月中国大宗商品价格指数…」、0.69「美国货币基金…净流入…新高」），
 * 另两对是比特币跌破不同价位（0.64、0.60，数字条件挡掉）；0.5–0.6 的一对是同一事故的两次进展，不该合。
 * 归一改成留下小数点、正负号与百分号后（#2717 评审）同一批重算：同一事件的两对仍是 0.76、0.69，比特币两对变成 0.60、0.57，照旧被数字条件挡掉。
 * 只量了非交易日的一批，待定：交易日盘中多批的复核在 #2713。
 */
export const SAME_EVENT_SIMILARITY = 0.6

/**
 * 监管与政策关键字：标题里出现就判重点。出处：#2712 实现决定列的「证监会、央行、国务院、交易所公告、降准降息等」（2026-12-06 读），
 * 机构名照各机构官网的全称与通用简称展开（中国证券监督管理委员会、国家金融监督管理总局、中国人民银行、上海 / 深圳 / 北京证券交易所，2026-12-06）。
 * 「交易所」不单收：外盘的商品、证券交易所（芝商所、伦敦金属交易所）也叫交易所；「央行」排除外国央行（前面是国家或地区名的）。
 * 「国常会」「中央政治局」「印花税」「LPR」是 A 股盘面常见的政策口（同上，2026-12-06 补充，待用户核对）。
 */
export const KEYWORDS: readonly { word: string; kind: 'regulation' | 'policy'; pattern: RegExp }[] = [
  /* oxlint-disable katana-i18n/no-cjk-literal -- 关键字是拿来匹配上游中文标题的数据，不是界面文案 */
  { word: '证监会', kind: 'regulation', pattern: /证监会|证券监督管理委员会/ },
  { word: '金融监管总局', kind: 'regulation', pattern: /金融监管总局|金融监督管理总局/ },
  { word: '上交所', kind: 'regulation', pattern: /上交所|上海证券交易所/ },
  { word: '深交所', kind: 'regulation', pattern: /深交所|深圳证券交易所/ },
  { word: '北交所', kind: 'regulation', pattern: /北交所|北京证券交易所/ },
  { word: '立案调查', kind: 'regulation', pattern: /立案/ },
  { word: '国务院', kind: 'policy', pattern: /国务院|国常会/ },
  { word: '中央政治局', kind: 'policy', pattern: /政治局/ },
  {
    word: '央行',
    kind: 'policy',
    pattern:
      /人民银行|(?<!欧洲|日本|英国|澳洲|澳大利亚|新西兰|加拿大|瑞士|瑞典|挪威|丹麦|韩国|俄罗斯|土耳其|印度|印尼|巴西|墨西哥|南非|泰国|菲律宾|越南|马来西亚|以色列|波兰|智利|阿根廷|德国|法国|意大利|全球|多国|各国)央行/,
  },
  { word: '财政部', kind: 'policy', pattern: /财政部/ },
  { word: '发改委', kind: 'policy', pattern: /发改委|发展和改革委员会/ },
  { word: '降准', kind: 'policy', pattern: /降准/ },
  { word: '降息', kind: 'policy', pattern: /降息/ },
  { word: 'LPR', kind: 'policy', pattern: /LPR|贷款市场报价利率/i },
  { word: '印花税', kind: 'policy', pattern: /印花税/ },
  /* oxlint-enable katana-i18n/no-cjk-literal */
]

const REASON_ORDER: readonly KeyReason[] = ['flagged', 'regulation', 'policy', 'watchlist', 'holding']

/** 全角半角统一（NFKC）、减号（−）写成 -、数字里的千分位逗号去掉、小写。 */
const fold = (text: string): string =>
  text
    .normalize('NFKC')
    .replace(/\u2212/g, '-')
    .replace(/(?<=\d),(?=\d)/g, '')
    .toLowerCase()

const isDigit = (char: string | undefined): boolean => char !== undefined && char >= '0' && char <= '9'

/**
 * 标题归一：全角半角统一、小写，去掉空白与标点符号，但留下数字的意思（#2717 评审）：两个数字之间的小数点、数字前面的负号（正号去掉：「+5%」与「5%」一样）、百分号与千分号。
 * 不留的话「1.5%」与「15%」、「-1.2 亿」与「1.2 亿」归一后一样，会被当成同一件事合掉。
 */
export function normalizeTitle(title: string): string {
  const text = fold(title).replace(/\s+/g, '')
  let out = ''
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    const prev = text[index - 1]
    const next = text[index + 1]
    const keep =
      !/[\p{P}\p{S}]/u.test(char) ||
      (char === '.' && isDigit(prev) && isDigit(next)) ||
      (char === '-' && isDigit(next) && !isDigit(prev) && !/[a-z]/.test(prev ?? '')) ||
      char === '%' ||
      char === '‰'
    if (keep) out += char
  }
  return out
}

/**
 * 标题里的数字，连同正负号与单位（%、‰、万、亿、万亿），去重：「-1.2 亿」是 -1.2亿，「+5%」与「5%」一样；
 * 数字后面紧跟的减号是区间（「1-2月」）、字母后面的是连字符（「F-16」），都不当负号。
 */
export function titleNumbers(title: string): string[] {
  const text = fold(title).replace(/\s+/g, '')
  const found =
    text.replace(/\+(?=\d)/g, '').match(/(?:(?<![\d.a-z])-|(?<![\d.]))\d+(?:\.\d+)?(?:%|‰|万亿|亿|万)?/g) ?? []
  return [...new Set(found)]
}

const bigrams = (text: string): Map<string, number> => {
  const grams = new Map<string, number>()
  for (let index = 0; index < text.length - 1; index++) {
    const gram = text.slice(index, index + 2)
    grams.set(gram, (grams.get(gram) ?? 0) + 1)
  }
  return grams
}

/** 两条标题的相似度：归一后的字二元组 Dice 系数（2 × 共有 ÷ 两边总数，按次数算），0–1；有一边不到两个字是 0（完全相同另算）。 */
export function titleSimilarity(a: string, b: string): number {
  const left = bigrams(normalizeTitle(a))
  const right = bigrams(normalizeTitle(b))
  let shared = 0
  let total = 0
  for (const count of left.values()) total += count
  for (const count of right.values()) total += count
  for (const [gram, count] of left) shared += Math.min(count, right.get(gram) ?? 0)
  return total === 0 ? 0 : (2 * shared) / total
}

const nested = (a: readonly string[], b: readonly string[]): boolean => {
  const [small, large] = a.length <= b.length ? [a, b] : [b, a]
  return small.every((item) => large.includes(item))
}

/**
 * 两条标题是不是同一事件：数字（连同正负号与单位）一边包含另一边，并且归一后完全相同（空标题不算）或相似度到 SAME_EVENT_SIMILARITY。
 * 完全相同也要过数字这一关（#2717 评审）：数字对不上的不合，哪怕字面差不多。
 */
export function sameEvent(a: string, b: string): boolean {
  const left = normalizeTitle(a)
  const right = normalizeTitle(b)
  if (!left || !right) return false
  if (!nested(titleNumbers(a), titleNumbers(b))) return false
  return left === right || titleSimilarity(a, b) >= SAME_EVENT_SIMILARITY
}

/** 两边都写了涉及的品种、又一只都不重合：说的是不同公司的事（公告标题是套话，「关于召开股东大会的通知」各家都一样），不合。 */
const sameSubject = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === 0 || b.length === 0 || a.some((symbol) => b.includes(symbol))

/** 新的在前；同一时刻按编号，保证同一批数每次排得一样。 */
const newestFirst = (a: NewsItem, b: NewsItem): number => b.time - a.time || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/**
 * 归并：从新到旧逐条看，跟已有的某件事的标题（那件事最新一条的标题）是同一事件就合进去，否则开一件新的。
 * 两边涉及的品种都写了却不重合的不合（sameSubject）。只比每件事的代表标题、不比合进去的每一条：免得「A 像 B、B 像 C」一路串起来把不相干的合到一起。同一编号的重复条目只算一次。
 */
export function mergeNews(items: readonly NewsItem[]): NewsEvent[] {
  const events: NewsEvent[] = []
  const seen = new Set<string>()
  for (const item of [...items].sort(newestFirst)) {
    const uid = `${item.source}\u0000${item.id}`
    if (seen.has(uid)) continue
    seen.add(uid)
    const event = events.find(
      (candidate) => sameSubject(candidate.symbols, item.symbols) && sameEvent(candidate.title, item.title),
    )
    if (event) {
      event.count += 1
      event.ids.push(item.id)
      event.firstTime = Math.min(event.firstTime, item.time)
      if (!event.sources.includes(item.source)) event.sources.push(item.source)
      for (const symbol of item.symbols) if (!event.symbols.includes(symbol)) event.symbols.push(symbol)
      if (item.flagged && !event.reasons.includes('flagged')) event.reasons.unshift('flagged')
      continue
    }
    events.push({
      id: item.id,
      time: item.time,
      firstTime: item.time,
      title: item.title,
      summary: item.summary,
      symbols: [...new Set(item.symbols)],
      sources: [item.source],
      count: 1,
      ids: [item.id],
      keywords: [],
      reasons: item.flagged ? ['flagged'] : [],
      key: false,
    })
  }
  return events
}

/** 给一件事判层：来源标红、关键字、自选、持仓，几条理由都记；有一条就是重点。返回新对象。 */
export function classifyEvent(event: NewsEvent, mine: MineSymbols): NewsEvent {
  const reasons = new Set<KeyReason>(event.reasons.includes('flagged') ? ['flagged'] : [])
  const keywords: string[] = []
  for (const keyword of KEYWORDS) {
    if (!keyword.pattern.test(event.title)) continue
    keywords.push(keyword.word)
    reasons.add(keyword.kind)
  }
  if (event.symbols.some((symbol) => mine.watchlist.includes(symbol))) reasons.add('watchlist')
  if (event.symbols.some((symbol) => mine.holdings.includes(symbol))) reasons.add('holding')
  const ordered = REASON_ORDER.filter((reason) => reasons.has(reason))
  return { ...event, keywords, reasons: ordered, key: ordered.length > 0 }
}

/** 归并加分层：几路条目 → 一件一件的事，新的在前。 */
export function keyNews(items: readonly NewsItem[], mine: MineSymbols): NewsEvent[] {
  return mergeNews(items).map((event) => classifyEvent(event, mine))
}

/** 筛选：sources 空或不给是全部来源；keyOnly 只看重点；mineOnly 只看涉及自选或持仓的；text 在标题、正文、品种代码与名字里找（不分大小写与全半角）。 */
export type KeyNewsFilter = {
  sources?: readonly string[] | null
  keyOnly?: boolean
  mineOnly?: boolean
  text?: string
}

/** 按筛选条件留下的事，顺序不变。nameOf 给品种的名字（搜索也按名字找）；不给只按代码找。 */
export function filterNews(
  events: readonly NewsEvent[],
  filter: KeyNewsFilter,
  nameOf: (symbol: string) => string | undefined = () => undefined,
): NewsEvent[] {
  const sources = filter.sources && filter.sources.length > 0 ? new Set(filter.sources) : null
  const needle = fold(filter.text?.trim() ?? '')
  return events.filter((event) => {
    if (sources && !event.sources.some((source) => sources.has(source))) return false
    if (filter.keyOnly && !event.key) return false
    if (filter.mineOnly && !event.reasons.includes('watchlist') && !event.reasons.includes('holding')) return false
    if (!needle) return true
    const haystack = [
      event.title,
      event.summary,
      ...event.symbols,
      ...event.symbols.map((symbol) => nameOf(symbol) ?? ''),
    ]
    return haystack.some((text) => fold(text).includes(needle))
  })
}

/** 首屏与「更多」：重点的前 KEY_NEWS_TOP 条（时间倒序）做卡片，其余按时间倒序进更多。 */
export function splitTop(events: readonly NewsEvent[]): { top: NewsEvent[]; more: NewsEvent[] } {
  const sorted = [...events].sort((a, b) => b.time - a.time)
  const top = sorted.filter((event) => event.key).slice(0, KEY_NEWS_TOP)
  const picked = new Set(top)
  return { top, more: sorted.filter((event) => !picked.has(event)) }
}
