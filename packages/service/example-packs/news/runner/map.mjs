// SPDX-License-Identifier: MIT
// 新闻服务的时间流 → 数据集表 news.feed（纯函数，不碰网络与进程；测试用夹具喂它）。
// 上游：newsnow 的 fork（2233admin/newsnow，MIT）的 GET /api/feed，形状是它 server/feed/service.ts 的 FeedItemView
// （提交 06acca5，2026-11-27 读；接口由 2233admin/newsnow#7 重写，XartLab/KATANAview#2186）。
// 取用的字段：sourceId、sourceName、itemId、title、cleanTitle、url、pubDate、feedTs。

const text = (name, label, role = 'label') => ({ name, label, type: 'text', role })
const time = (name, label) => ({ name, label, type: 'time', role: 'time' })

export const FIELDS = [
  time('time', 'Time'),
  text('source', 'Source', 'category'),
  text('sourceId', 'Source id', 'category'),
  text('title', 'Title'),
  text('url', 'Link'),
  text('timeBasis', 'Time basis', 'category'),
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
 * 标题用 cleanTitle（已解码 HTML 实体），没有就退回 title。缺标题或缺时间的条目丢掉，不补假值，但丢了几条要说出来（dropped）。
 * 服务答的不是 { items: [...] }，或者有条目却一条都用不了，就抛错：契约变了要让人看见，不回空表冒充「没有新闻」（决策记录 0005）。
 * 服务真的没有新闻时 items 是空数组，那才是空表。
 */
export function parseFeed(payload) {
  if (!Array.isArray(payload?.items))
    throw new Error('news service answered an unexpected shape: items is not an array')
  const rows = []
  for (const item of payload.items) {
    const title = usableTitle(item)
    if (title === null || !Number.isFinite(item.feedTs)) continue
    rows.push({
      time: item.feedTs,
      source: String(item.sourceName ?? item.sourceId ?? ''),
      sourceId: String(item.sourceId ?? ''),
      title,
      // 服务只给 http / https 链接，其余是 null（service.ts 的 safeUrl）；缺链接就是 null，不写空串（数据集的格子允许 null）
      url: typeof item.url === 'string' && item.url !== '' ? item.url : null,
      timeBasis: item.pubDate !== null && item.feedTs === item.pubDate ? 'published' : 'firstSeen',
      key: `${item.sourceId}:${item.itemId}`,
    })
  }
  const total = payload.items.length
  if (total > 0 && rows.length === 0)
    throw new Error(`news service answered ${total} items but none has a title and a time (unexpected shape?)`)
  return { rows, total, dropped: total - rows.length }
}

/** 丢了条目时写进 source.incomplete 的话（表不全要说为什么）；没丢返回 undefined。 */
export function incompleteOf({ dropped, total }) {
  return dropped > 0 ? `${dropped} of ${total} items left out: no title or no time` : undefined
}

/** 这张表的时点：最新一条的时间；一条都没有就是现在。 */
export function asOfOf(rows, now) {
  return rows.reduce((latest, row) => Math.max(latest, row.time), 0) || now
}
