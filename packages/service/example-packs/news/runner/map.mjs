// SPDX-License-Identifier: MIT
// 新闻服务的时间流 → 数据集表 news.feed（纯函数，不碰网络与进程；测试用夹具喂它）。
// 上游：newsnow 的 fork（2233admin/newsnow，MIT）的 GET /api/feed，形状见它的 server/collector/store.ts 的 FeedItem
// （2233admin/newsnow#2，提交 bb381c2，2026-11-20 读）。

const text = (name, label, role = 'label') => ({ name, label, type: 'text', role })
const num = (name, label, role = 'value') => ({ name, label, type: 'number', role })
const time = (name, label) => ({ name, label, type: 'time', role: 'time' })

export const FIELDS = [
  time('time', 'Time'),
  text('source', 'Source', 'category'),
  text('title', 'Title'),
  text('url', 'Link'),
  num('rank', 'Rank in source'),
  text('timeBasis', 'Time basis', 'category'),
  text('key', 'Key', 'key'),
]

/**
 * 一条新闻一行。time 是排进时间流用的时间：来源给了发布时间就是发布时间（timeBasis = published），
 * 没给的热榜条目是我们第一次采到它的时间（timeBasis = firstSeen）。两种不混着说，所以单列一栏。
 * 缺标题或缺时间的条目丢掉，不补假值。
 */
export function feedRows(payload) {
  const items = Array.isArray(payload?.items) ? payload.items : []
  return items
    .filter((item) => typeof item?.title === 'string' && item.title !== '' && Number.isFinite(item?.time))
    .map((item) => ({
      time: item.time,
      source: String(item.source ?? ''),
      title: item.title,
      url: typeof item.url === 'string' ? item.url : '',
      rank: Number.isFinite(item.rank) ? item.rank : null,
      timeBasis: Number.isFinite(item.pubDate) ? 'published' : 'firstSeen',
      key: `${item.source}:${item.id}`,
    }))
}

/** 这张表的时点：最新一条的时间；一条都没有就是现在。 */
export function asOfOf(rows, now) {
  return rows.reduce((latest, row) => Math.max(latest, row.time), 0) || now
}
