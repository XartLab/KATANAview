// SPDX-License-Identifier: AGPL-3.0-only
// 本机 hot-crawler 的只读看板（#3164）：东方财富快讯存过一份的，先读它（news.ts 决定什么时候改走直接抓取）。
// 2026-12-26 核对 2233admin/hot-crawler@e6b3193 的 crawlers.json 与 src/hot_crawler/{dashboard,store,records}.py：
// - 快讯只有东方财富这一个板块，没有金十、财联社；GET /api/rows?board=&limit= 按 created_at 升序给末尾一批。
// - uid 是东方财富的快讯编号，跟直接抓的 code 是同一个；code 是爬虫的记录键（12 位十六进制）。时刻只到分钟，北京时间。
// - 不带标红和关联股票，两项是 null；也不给采集时刻，停没停只能看最新一条是什么时候发的。

import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { createProvider, decodeJson, UpstreamError, type ProviderOptions } from '../http.ts'
import { beijingTime, splitNews } from './news-text.ts'

const BOARD = 'cn-eastmoney-kuaixun'
/** 同直接抓取的一批。 */
const PAGE_SIZE = 50
/** 看板每次都把整个存档读一遍，比普通本机接口慢；再长就轮不到直接抓取了（界面等 10 秒）。 */
const TIMEOUT_MS = 5000
const BEIJING = 8 * 3_600_000

// 原因写在 new …Error 里（决策记录 0034 只放行这里的中文）。
const changed = () => new UpstreamError('hot-crawler 快讯的格式不对，接口可能变了', 'format_changed')

/** 看板的响应 → 标准行，新的在前；同一编号留最新的一条。 */
export function parseHotCrawler(payload: unknown): DatasetRow[] {
  const list = (payload as { rows?: unknown } | null)?.rows
  if (!Array.isArray(list)) throw changed()
  if (list.length === 0) throw new UpstreamError('hot-crawler 里还没有东方财富快讯')
  const rows = new Map<string, DatasetRow>()
  for (const item of list) {
    if (item?.board !== BOARD || item.source !== 'eastmoney') throw changed()
    // 2026-12-26 实测 OpenCLI 2.0.2 有无 uid 的快讯，用记录键认。
    const uid = typeof item.uid === 'string' ? item.uid.trim() : ''
    const key = typeof item.code === 'string' && /^[0-9a-f]{12}$/.test(item.code) ? item.code : ''
    const id = uid || (key ? `hot-crawler:${key}` : '')
    const { title, summary } = splitNews(
      typeof item.title === 'string' ? item.title : '',
      typeof item.text === 'string' ? item.text : '',
    )
    const stamp = item.source_at ?? item.created_at
    const time = beijingTime(`${stamp}:00`)
    if (!id || !title || time === null) throw changed()
    // Date.parse 会把 2 月 30 日进位到 3 月。
    if (new Date(time + BEIJING).toISOString().slice(0, 16).replace('T', ' ') !== stamp) throw changed()
    if (((rows.get(id)?.time as number | undefined) ?? 0) > time) continue
    rows.set(id, { id, time, title, summary, important: null, symbols: null, subjects: null })
  }
  return [...rows.values()].sort((a, b) => (b.time as number) - (a.time as number))
}

/** 读存档的口。地址不对的在读的时候报，不挡住服务启动。 */
export function createHotCrawler(base: string, options: Pick<ProviderOptions, 'fetch' | 'now'>) {
  const url = URL.parse(base)
  const fetcher = options.fetch ?? fetch
  const local = createProvider({
    name: 'hot-crawler',
    now: options.now,
    gapMs: 0, // 只读本机存档，刷新间隔由表缓存控制。
    timeoutMs: TIMEOUT_MS,
    fetch: (input, init) => fetcher(input, { ...init, redirect: 'error' }),
  })
  return async (): Promise<DatasetRow[]> => {
    if (
      !url ||
      url.protocol !== 'http:' ||
      !['127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search ||
      url.hash
    )
      throw new UpstreamError('KATANA_HOT_CRAWLER_URL 必须是本机 HTTP 地址，例如 http://127.0.0.1:8787')
    return local.request(`${url.origin}/api/rows?board=${BOARD}&limit=${PAGE_SIZE}`, (body) =>
      parseHotCrawler(decodeJson(body)),
    )
  }
}
