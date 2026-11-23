// SPDX-License-Identifier: AGPL-3.0-only
// 财经快讯 cn.news（#1801，标准定义在 market wire/cn/attention.ts）：东方财富 7×24 快讯，网页快讯栏取数的接口，2026-11-12 从本机实测、照事实自己写：
// np-weblist.eastmoney.com/comm/web/getFastNewsList?client=web&biz=web_724&fastColumn=102&sortEnd=&pageSize=50&req_trace={任意}
// - UTF-8 JSON，不要 key；顶层 {code: "1", message: "success", data: {fastNewsList}}，code 不是 "1" 是失败。pageSize 实测 200 也给。
// - 行：code 快讯编号、title 标题、summary 正文（开头常把标题用【】再写一遍，去掉）、showTime 发布时刻（北京时间 YYYY-MM-DD HH:MM:SS）、
//   titleColor（0 是普通，非 0 是网页上标红的重点）、stockList 关联的证券（东方财富 secid：0./1. 是沪深京，90. 板块、116. 港股这些不收）。
// 这台机器（境外出口）上东方财富的 push2 一族常连不上，这个接口是另一个域名，实测约 3 秒回（见 #1801 的超时调查）。
// 标题、正文是上游写的文字（Agent 读到按外部内容对待，前端 agent-trust.ts）。表缓存 60 秒（刷新间隔），几个格子共用一次。

import { CN_NEWS } from '@katanaview/market/wire/cn/attention'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { decodeJson, UpstreamError, type Provider } from '../http.ts'
import { secidStockRef } from './symbols.ts'
import { createTableCache } from './table-cache.ts'

export const EASTMONEY_NEWS_URL = 'https://np-weblist.eastmoney.com/comm/web/getFastNewsList'
const HEADERS = { Referer: 'https://kuaixun.eastmoney.com/' }
/** 一次取 50 条：看板一格放二三十条，50 条够翻一屏多；上游一页最多多少没写（实测 200 也给）。 */
const PAGE_SIZE = 50
/** 同刷新间隔：60 秒内几个格子共用一次。 */
const TTL = 60_000
const BEIJING = 8 * 3_600_000

// 原因写在 new …Error 里（决策记录 0034 只放行这里的中文）。
const changed = () => new UpstreamError('东方财富快讯的格式不对，接口可能变了', 'format_changed')

/** 北京时间 YYYY-MM-DD HH:MM:SS → 毫秒 epoch；认不出是 null。 */
function beijingTime(text: unknown): number | null {
  if (typeof text !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(text)) return null
  return Date.parse(`${text.replace(' ', 'T')}Z`) - BEIJING
}

/** 正文开头的【标题】和标题一样时去掉。 */
function bodyOf(title: string, summary: string): string {
  const match = /^【([^】]*)】/.exec(summary)
  return match && match[1].trim() === title.trim() ? summary.slice(match[0].length).trim() : summary
}

/** 快讯的响应 → 标准行，新的在前。一条都没有当失败（7×24 快讯不会是空的）。 */
export function parseNews(payload: unknown): DatasetRow[] {
  const body = payload as { code?: unknown; message?: unknown; data?: { fastNewsList?: unknown } } | null
  if (!body || typeof body !== 'object') throw changed()
  if (String(body.code) !== '1')
    throw new UpstreamError(
      `东方财富快讯回了错误码 ${JSON.stringify(body.code)}：${JSON.stringify(body.message ?? '')}`,
    )
  const list = body.data?.fastNewsList
  if (!Array.isArray(list)) throw changed()
  const rows = list.map((item: unknown): DatasetRow => {
    if (!item || typeof item !== 'object') throw changed()
    const record = item as Record<string, unknown>
    const time = beijingTime(record.showTime)
    const id = typeof record.code === 'string' ? record.code : ''
    if (time === null || !id) throw changed()
    const title = typeof record.title === 'string' ? record.title : ''
    const summary = typeof record.summary === 'string' ? record.summary : ''
    const symbols = Array.isArray(record.stockList)
      ? [...new Set(record.stockList.map((secid) => secidStockRef(String(secid))).filter((ref) => ref !== null))]
      : []
    return {
      id,
      time,
      title: title || bodyOf('', summary).slice(0, 80),
      summary: bodyOf(title, summary),
      important: typeof record.titleColor === 'number' && record.titleColor !== 0,
      symbols: symbols.length > 0 ? symbols.join(',') : null,
    }
  })
  if (rows.length === 0) throw new UpstreamError('东方财富快讯是空的，接口可能变了', 'format_changed')
  return rows.sort((a, b) => (b.time as number) - (a.time as number))
}

export const newsSpec = (): DatasetSpec =>
  describeDataset(CN_NEWS, {
    refresh: { kind: 'interval', seconds: 60 },
    origin: {
      provider: 'eastmoney',
      official: false,
      note: 'Eastmoney 7x24 market news (public web data, not an official API); text is written by the upstream',
    },
  })

export function createNews(provider: Provider, options: { url?: string; now?: () => number } = {}) {
  const now = options.now ?? Date.now
  const url = options.url ?? EASTMONEY_NEWS_URL
  const cache = createTableCache(now)
  return {
    /** 最近的一批快讯。 */
    query: (): Promise<DatasetTable> =>
      cache(CN_NEWS.id, TTL, async () => {
        const query = new URLSearchParams({
          client: 'web',
          biz: 'web_724',
          fastColumn: '102',
          sortEnd: '',
          pageSize: String(PAGE_SIZE),
          req_trace: String(now()),
        })
        const rows = await provider.request(`${url}?${query.toString()}`, (body) => parseNews(decodeJson(body)), {
          headers: HEADERS,
        })
        const at = now()
        return {
          dataset: CN_NEWS.id,
          asOf: Math.min(at, rows[0].time as number),
          availableAt: at,
          source: { provider: 'eastmoney', fallback: false },
          rows,
        }
      }),
  }
}
