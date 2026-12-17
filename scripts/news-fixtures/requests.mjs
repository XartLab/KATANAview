// SPDX-License-Identifier: AGPL-3.0-only
// 要录下响应的请求（浏览器测试会向假新闻服务发的那些，见 e2e/journeys/j13-news.spec.ts）。
// 假服务按（方法、路径、排好序的查询串、请求体）原样回放；没录到的请求回 500 并点名，所以测试多发了一种请求，先在这里加一条再重录。
// 每条：{ method, path, query?, body? }，查询值都是字符串。

/** 本地 RSS 的端口：写进预览与添加的请求体，所以录制与浏览器测试要用同一个。 */
export const RSS_PORT = 47831

const SYMBOL = '605990.XSHG'
/** J13 里界面还会对这两只发请求（模拟 A 股池，库里没有它们的条目）：录下服务的空结果。 */
const DEFAULT_LAYOUT_SYMBOLS = ['309790.XSHE', '004997.XSHE']
/** 面板默认的分类：「finance」与「财经」两个都选（#2273 第 5 条）。 */
const CATEGORY = 'finance,财经'
const FEED = '/api/feed'

/** 两个阶段（加源之前、之后）都要录的读请求。 */
export const READS = [
  { method: 'GET', path: '/api/feed/meta' },
  // 新闻面板：默认筛选与「公告」
  { method: 'GET', path: FEED, query: { category: CATEGORY, limit: '200' } },
  { method: 'GET', path: FEED, query: { category: CATEGORY, impact: '公告', limit: '200' } },
  // K 线事件栏：（交易日，标的）；同参数 + 影响类型
  ...['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27'].map((tradeDate) => ({
    method: 'GET',
    path: FEED,
    query: { symbol: SYMBOL, market: 'cn', tradeDate, limit: '200' },
  })),
  {
    method: 'GET',
    path: FEED,
    query: { symbol: SYMBOL, market: 'cn', tradeDate: '2026-11-24', impact: '公告', limit: '200' },
  },
  // 区间归因
  {
    method: 'GET',
    path: FEED,
    query: { symbol: SYMBOL, market: 'cn', tradeDateFrom: '2026-11-23', tradeDateTo: '2026-11-26', limit: '200' },
  },
  // 当日事件（按题材）与稿件的新闻
  { method: 'GET', path: FEED, query: { market: 'cn', tradeDate: '2026-11-26', limit: '200' } },
  { method: 'GET', path: FEED, query: { market: 'cn', tradeDate: '2026-11-27', limit: '200' } },
  // 品种详情的新闻行
  { method: 'GET', path: FEED, query: { symbol: SYMBOL, limit: '5' } },
  // 上面那两只的品种详情新闻行与日线打点
  ...DEFAULT_LAYOUT_SYMBOLS.flatMap((symbol) => [
    { method: 'GET', path: FEED, query: { symbol, limit: '5' } },
    {
      method: 'GET',
      path: '/api/feed/days',
      query: { market: 'cn', symbol, tradeDateFrom: '2026-05-12', tradeDateTo: '2026-10-08' },
    },
  ]),
]

/** K 线打点：按已载入 K 线的范围取。范围由浏览器测试里 K 线实际载入的首根决定，在 extraDays 里补（CI 报「没录到」时照它写的加）。 */
export const daysRequests = (ranges) =>
  ranges.flatMap(({ from, to }) => [
    {
      method: 'GET',
      path: '/api/feed/days',
      query: { market: 'cn', symbol: SYMBOL, tradeDateFrom: from, tradeDateTo: to },
    },
    {
      method: 'GET',
      path: '/api/feed/days',
      query: { market: 'cn', symbol: SYMBOL, tradeDateFrom: from, tradeDateTo: to, impact: '公告' },
    },
  ])

/** 只在第一阶段录的（不改库）：设置页的预览与来源列表，给「订阅源管理」那一块用。 */
export const SOURCE_READS = [
  { method: 'GET', path: '/api/collector/sources' },
  { method: 'GET', path: '/api/collector/presets' },
]
