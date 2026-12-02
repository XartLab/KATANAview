// SPDX-License-Identifier: MIT
// 新闻服务的时间流 → 数据集表 news.feed（纯函数，不碰网络与进程；测试用夹具喂它）。
// 上游：newsnow 的 fork（2233admin/newsnow，MIT）的 GET /api/feed，形状是它 server/feed/service.ts 的 FeedItemView
// （提交 06acca5，2026-11-27 读；接口由 2233admin/newsnow#7 重写，XartLab/KATANAview#2186）。
// 取用的字段：sourceId、sourceName、itemId、title、cleanTitle、url、pubDate、feedTs。

const text = (name, label, role = 'label') => ({ name, label, type: 'text', role })
const num = (name, label, role = 'label') => ({ name, label, type: 'number', role })
const time = (name, label) => ({ name, label, type: 'time', role: 'time' })

export const FIELDS = [
  time('time', 'Time'),
  // 第一次被服务采到的时间：time 可能是发布时间（早于首见），复盘里把新闻打在 K 线上要知道它什么时候才拿得到（DatasetTable.availableAt 的注释）
  time('firstSeenAt', 'First seen'),
  text('source', 'Source', 'category'),
  text('sourceId', 'Source id', 'category'),
  text('title', 'Title'),
  text('url', 'Link'),
  text('timeBasis', 'Time basis', 'category'),
  // 服务的入库顺序号（单调递增）、所在组的主条目 seq、这一组的来源数（同一事件被几个来源报道）
  num('seq', 'Sequence'),
  num('groupId', 'Group'),
  num('sourcesCount', 'Sources in group', 'value'),
  // 行的键：组的 groupId（没有就用 seq）。默认每组只出一行代表行，同一事件不会占两行；代表行会随查询范围变，所以不用 sourceId:itemId
  text('key', 'Key', 'key'),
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
export function parseFeed(payload) {
  if (!Array.isArray(payload?.items))
    throw new Error('news service answered an unexpected shape: items is not an array')
  const rows = []
  for (const item of payload.items) {
    const title = usableTitle(item)
    const id = Number.isFinite(item?.groupId) ? item.groupId : item?.seq
    if (title === null || !Number.isFinite(item.feedTs) || !Number.isFinite(id)) continue
    const count = (value) => (Number.isFinite(value) ? value : null)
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
  return { rows, total, dropped: total - rows.length, nextCursor: cursor }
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
