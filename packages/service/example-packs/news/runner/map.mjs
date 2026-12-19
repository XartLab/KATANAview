// SPDX-License-Identifier: MIT
// 新闻服务的时间流 → 数据集表 news.feed（纯函数，不碰网络与进程；测试用夹具喂它）。
// 上游：newsnow 的 fork（2233admin/newsnow，MIT）的 GET /api/feed、/api/feed/days、/api/feed/meta，形状是它 server/feed/service.ts 的
// FeedItemView、DaysResponse 与 meta()，server/enrich/types.ts 的 Align、ItemTags（提交 eba18ff，2026-11-27 读；接口由 2233admin/newsnow#7 重写、
// #10 补了分类标注与对齐交易日，XartLab/KATANAview#2186、#2188、#2189）。
// 数据集的格子只放标量（文本、数、布尔、null），所以标的、题材、同组来源这几个列表用「,」连成一个文本。

const text0 = (name, label, role = 'label') => ({ name, label, type: 'text', role })
const num = (name, label, role = 'label') => ({ name, label, type: 'number', role })
const time = (name, label) => ({ name, label, type: 'time', role: 'time' })
const bool = (name, label, role = 'category') => ({ name, label, type: 'boolean', role })

export const FIELDS = [
  time('time', 'Time'),
  // 第一次被服务采到的时间：time 可能是发布时间（早于首见），复盘里把新闻打在 K 线上要知道它什么时候才拿得到（DatasetTable.availableAt 的注释）
  time('firstSeenAt', 'First seen'),
  text0('source', 'Source', 'category'),
  text0('sourceId', 'Source id', 'category'),
  text0('title', 'Title'),
  text0('url', 'Link'),
  text0('timeBasis', 'Time basis', 'category'),
  // 服务的入库顺序号（单调递增）、所在组的主条目 seq、这一组的来源数（同一事件被几个来源报道）
  num('seq', 'Sequence'),
  num('groupId', 'Group'),
  // 几行的来源数加起来没有意义（不变量「能不能相加」），所以是 label 不是 value
  num('sourcesCount', 'Sources in group', 'label'),
  text0('category', 'Category', 'category'),
  // 标的 id 用「,」连（605990.XSHG,NVDA.XNAS）；没有就是空串
  text0('symbols', 'Symbols'),
  // 同组其他报道的来源名（去重，不含这一行自己的来源），用「,」连；只有名字，不带链接
  text0('memberSources', 'Also reported by'),
  // tags 不是 null：区分「还没标」和「标了但这一项缺」
  bool('tagged', 'Tagged'),
  text0('impact', 'Impact type', 'category'),
  text0('direction', 'Direction', 'category'),
  text0('gist', 'Gist'),
  // themes 用「,」连；[] 是空串（模型给了但没有），null 是模型没给
  text0('themes', 'Themes'),
  // 下面三列用的是哪个市场：参数带了 market 就用它；没带、这条的 align 正好只有一项就用那一项；其余是 null
  text0('market', 'Market', 'category'),
  text0('tradeDate', 'Trade date', 'category'),
  text0('session', 'Session', 'category'),
  // 下一页的游标，只放在最后一行：宿主只留 rows 与 source，这是面板翻页拿游标的正路
  text0('nextCursor', 'Next cursor'),
  // 行的键：组的 groupId（没有就用 seq）。默认每组只出一行代表行，同一事件不会占两行；代表行会随查询范围变，所以不用 sourceId:itemId
  text0('key', 'Key', 'key'),
]

const usableTitle = (item) => {
  const title = item?.cleanTitle ?? item?.title
  return typeof title === 'string' && title !== '' ? title : null
}

/**
 * 一条新闻一行。time 是服务给的排序时间 feedTs：有发布时间就是发布时间，没有是第一次采到的时间，
 * 发布时间晚于首见时间的（来源给了未来的时间）也按首见时间算。所以 timeBasis 只在 feedTs 确实等于发布时间时写 published，
 * 其余写 firstSeen；两种不混着说，所以单列一栏。
 * 标题用 cleanTitle（已解码 HTML 实体），没有就退回 title。缺标题、缺时间、groupId 与 seq 都没有的条目丢掉，不补假值，但丢了几条要说出来（dropped）。
 * 服务答的不是 { items: [...] }，或者有条目却一条都用不了，就抛错：契约变了要让人看见，不回空表冒充「没有新闻」（决策记录 0005）。
 * 服务真的没有新闻时 items 是空数组，那才是空表。
 */
export function parseFeed(payload, { market = null } = {}) {
  if (!Array.isArray(payload?.items))
    throw new Error('news service answered an unexpected shape: items is not an array')
  const rows = []
  for (const item of payload.items) {
    const title = usableTitle(item)
    const id = Number.isFinite(item?.groupId) ? item.groupId : item?.seq
    if (title === null || !Number.isFinite(item.feedTs) || !Number.isFinite(id)) continue
    const count = (value) => (Number.isFinite(value) ? value : null)
    const enriched = enrichedCells(item, market)
    rows.push({
      time: item.feedTs,
      firstSeenAt: count(item.firstSeenAt),
      source: String(item.sourceName ?? item.sourceId ?? ''),
      sourceId: String(item.sourceId ?? ''),
      title,
      // 服务只给 http / https 链接，其余是 null（service.ts 的 safeUrl）；缺链接就是 null，不写空串（数据集的格子允许 null）
      url: typeof item.url === 'string' && item.url !== '' ? item.url : null,
      timeBasis: item.pubDate !== null && item.feedTs === item.pubDate ? 'published' : 'firstSeen',
      seq: count(item.seq),
      groupId: count(item.groupId),
      sourcesCount: count(item.sourcesCount),
      ...enriched,
      nextCursor: null,
      key: String(id),
    })
  }
  const total = payload.items.length
  if (total > 0 && rows.length === 0)
    throw new Error(`news service answered ${total} items but none has a title, a time and an id (unexpected shape?)`)
  // 下一页的游标：null / 缺省 = 到底了；其余类型是契约变了
  const cursor = payload.nextCursor ?? null
  if (cursor !== null && (typeof cursor !== 'string' || cursor === ''))
    throw new Error('news service answered an unexpected shape: nextCursor is not a string')
  // 游标只放在最后一行：宿主只留 rows 与 source，面板翻页从最后一行拿它。最后一行被丢了，就放在留下的最后一行（没有留下的就只在 incomplete 里）
  if (cursor !== null && rows.length > 0) rows[rows.length - 1].nextCursor = cursor
  return { rows, total, dropped: total - rows.length, nextCursor: cursor }
}

const text = (value) => (typeof value === 'string' ? value : null)

/** 这一条在 market 里对齐到的那一项（交易日与时段）；没给 market、或这条没有对齐到它，是 undefined。 */
const alignOf = (item, market) =>
  Array.isArray(item.align) ? item.align.find((one) => one?.market === market) : undefined

/**
 * 富化出来的列（契约 eba18ff：align、tags、symbols 一条条都在，没标过的 tags 是 null）。
 * 服务缺了 tags 或 align（比 eba18ff 旧的服务）就抛错：把「没标」和「服务太旧」混成一回事，界面上会全是「未标」。
 */
function enrichedCells(item, marketParam) {
  if (item.tags === undefined || !Array.isArray(item.align))
    throw new Error('news service answered items without tags or align (a service older than newsnow eba18ff?)')
  const tags = item.tags
  const aligned = item.align
  const market = marketParam ?? (aligned.length === 1 ? text(aligned[0]?.market) : null)
  const one = market === null ? undefined : alignOf(item, market)
  const members = Array.isArray(item.members) ? item.members : []
  const own = String(item.sourceName ?? item.sourceId ?? '')
  const others = [...new Set(members.map((member) => String(member?.sourceName ?? member?.sourceId ?? '')))].filter(
    (name) => name !== '' && name !== own,
  )
  return {
    category: text(item.category) ?? '',
    symbols: Array.isArray(item.symbols) ? item.symbols.filter((symbol) => typeof symbol === 'string').join(',') : '',
    memberSources: others.join(','),
    tagged: tags !== null,
    impact: text(tags?.impact),
    direction: text(tags?.direction),
    gist: text(tags?.gist),
    themes: Array.isArray(tags?.themes) ? tags.themes.filter((theme) => typeof theme === 'string').join(',') : null,
    market,
    tradeDate: text(one?.tradeDate),
    session: text(one?.session),
  }
}

export const DAYS_FIELDS = [
  text0('key', 'Key', 'key'),
  text0('tradeDate', 'Trade date', 'category'),
  // total 当天条数；impact、direction 按类型、方向的条数；untagged 还没标的条数
  text0('dimension', 'Dimension', 'category'),
  text0('name', 'Name', 'category'),
  num('count', 'Count', 'value'),
]

/**
 * /api/feed/days 的一天展开成长表：1 行 total、每种影响类型 1 行、每种方向 1 行、1 行 untagged（为 0 也写），这样分布完整放得下。
 * count 与同参数加 tradeDate 的 /api/feed 的条数相等（服务有测试）。行按交易日升序（服务给的就是升序）。
 */
export function parseDays(payload) {
  if (!Array.isArray(payload?.days)) throw new Error('news service answered an unexpected shape: days is not an array')
  const rows = []
  const push = (tradeDate, dimension, name, count) =>
    rows.push({ key: `${tradeDate}|${dimension}|${name ?? ''}`, tradeDate, dimension, name, count })
  for (const day of payload.days) {
    if (typeof day?.tradeDate !== 'string' || !Number.isFinite(day.count) || !Number.isFinite(day.untagged))
      throw new Error('news service answered an unexpected shape: a day has no tradeDate, count or untagged')
    push(day.tradeDate, 'total', null, day.count)
    for (const [name, count] of Object.entries(day.byImpact ?? {})) push(day.tradeDate, 'impact', name, count)
    for (const [name, count] of Object.entries(day.byDirection ?? {})) push(day.tradeDate, 'direction', name, count)
    push(day.tradeDate, 'untagged', null, day.untagged)
  }
  return { rows }
}

export const META_FIELDS = [
  text0('key', 'Key', 'key'),
  text0('market', 'Market', 'category'),
  text0('impact', 'Impact type', 'category'),
  // 在该市场分类表里的序号，从 0 起：K 线标记的颜色按它挑（--series-{order+1}）
  num('order', 'Order', 'label'),
  // 模型配了没有：没配时界面把「影响类型」「方向」两项置灰
  bool('tagging', 'Tagging model configured'),
]

/** /api/feed/meta 的各市场影响类型表展开成行：一个（市场，影响类型）一行。 */
export function parseMeta(payload) {
  if (!Array.isArray(payload?.markets))
    throw new Error('news service answered an unexpected shape: markets is not an array')
  const tagging = payload.tagging?.configured === true
  const rows = []
  for (const market of payload.markets) {
    if (typeof market?.id !== 'string' || !Array.isArray(market.impactTypes))
      throw new Error('news service answered an unexpected shape: a market has no id or impactTypes')
    market.impactTypes.forEach((type, order) => {
      if (typeof type?.name !== 'string')
        throw new Error('news service answered an unexpected shape: an impact type has no name')
      rows.push({ key: `${market.id}|${type.name}`, market: market.id, impact: type.name, order, tagging })
    })
  }
  return { rows }
}

export const THEMES_FIELDS = [
  text0('key', 'Key', 'key'),
  num('groupId', 'Group', 'label'),
  text0('theme', 'Theme', 'category'),
  time('time', 'Time'),
  text0('title', 'Title', 'label'),
  text0('source', 'Source', 'category'),
  text0('impact', 'Impact type', 'category'),
  text0('direction', 'Direction', 'category'),
  num('sourcesCount', 'Sources in group', 'label'),
  text0('session', 'Session', 'category'),
]

/**
 * 一个交易日的新闻按题材拆行：一组新闻有几个题材就几行；题材是 null（模型没给）或 []（给了但没有）的出一行，theme 是 null，
 * 面板把它归到「未归题材」，不丢。market 用来取这一条在该市场的时段。
 */
export function themeRows(items, market) {
  const rows = []
  for (const item of items) {
    const title = usableTitle(item)
    const group = Number.isFinite(item?.groupId) ? item.groupId : item?.seq
    if (title === null || !Number.isFinite(item.feedTs) || !Number.isFinite(group)) continue
    const themes = Array.isArray(item.tags?.themes) ? item.tags.themes.filter((theme) => typeof theme === 'string') : []
    const common = {
      groupId: group,
      time: item.feedTs,
      title,
      source: String(item.sourceName ?? item.sourceId ?? ''),
      impact: text(item.tags?.impact),
      direction: text(item.tags?.direction),
      sourcesCount: Number.isFinite(item.sourcesCount) ? item.sourcesCount : null,
      session: text(alignOf(item, market)?.session),
    }
    for (const theme of themes.length > 0 ? [...new Set(themes)] : [null])
      rows.push({ key: `${group}|${theme ?? ''}`, theme, ...common })
  }
  return rows
}

/** source.incomplete 的字数上限：runners/table.ts 的 tableSchema（500）。 */
const INCOMPLETE_MAX = 500

/**
 * 表不全时写进 source.incomplete 的话；全了返回 undefined。两种不全：丢了不合格的条目；后面还有下一页
 * （数据集的表没有放游标的地方，宿主只留 rows 与 source，所以游标写在这里，调下一页时原样传回 cursor）。
 */
export function incompleteOf({ dropped, total, nextCursor = null }) {
  const parts = []
  if (dropped > 0) parts.push(`${dropped} of ${total} items left out: no title, no time or no id`)
  if (nextCursor !== null) parts.push(`more rows after this page, pass cursor ${String(nextCursor)}`)
  const note = parts.join('; ')
  if (note.length <= INCOMPLETE_MAX) return note || undefined
  // 游标太长放不下：留下「还有下一页」，游标只在工具返回的 nextCursor 里
  return [...parts.slice(0, -1), 'more rows after this page (cursor too long for this note)'].join('; ')
}

/** 这张表的时点：最新一条的时间；一条都没有就是现在。 */
export function asOfOf(rows, now) {
  return rows.reduce((latest, row) => Math.max(latest, row.time), 0) || now
}
