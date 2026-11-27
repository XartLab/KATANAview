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

/**
 * 一条新闻一行。time 是服务给的排序时间 feedTs：有发布时间就是发布时间，没有是第一次采到的时间，
 * 发布时间晚于首见时间的（来源给了未来的时间）也按首见时间算。所以 timeBasis 只在 feedTs 确实等于发布时间时写 published，
 * 其余写 firstSeen；两种不混着说，所以单列一栏。
 * 标题用 cleanTitle（已解码 HTML 实体），没有就退回 title。缺标题或缺时间的条目丢掉，不补假值。
 */
export function feedRows(payload) {
  const items = Array.isArray(payload?.items) ? payload.items : []
  return items
    .filter(
      (item) =>
        typeof (item?.cleanTitle ?? item?.title) === 'string' &&
        (item.cleanTitle ?? item.title) !== '' &&
        Number.isFinite(item?.feedTs),
    )
    .map((item) => ({
      time: item.feedTs,
      source: String(item.sourceName ?? item.sourceId ?? ''),
      sourceId: String(item.sourceId ?? ''),
      title: item.cleanTitle ?? item.title,
      url: typeof item.url === 'string' ? item.url : '',
      timeBasis: item.pubDate !== null && item.feedTs === item.pubDate ? 'published' : 'firstSeen',
      key: `${item.sourceId}:${item.itemId}`,
    }))
}

/** 这张表的时点：最新一条的时间；一条都没有就是现在。 */
export function asOfOf(rows, now) {
  return rows.reduce((latest, row) => Math.max(latest, row.time), 0) || now
}
