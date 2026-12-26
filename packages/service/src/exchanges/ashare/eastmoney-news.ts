// SPDX-License-Identifier: AGPL-3.0-only
// 东方财富 7×24 快讯（#1801）：网页快讯栏取数的接口，2026-11-12 从本机实测、照事实自己写：
// np-weblist.eastmoney.com/comm/web/getFastNewsList?client=web&biz=web_724&fastColumn=102&sortEnd=&pageSize=50&req_trace={任意}
// - UTF-8 JSON，不要 key；顶层 {code: "1", message: "success", data: {fastNewsList}}，code 不是 "1" 是失败。pageSize 实测 200 也给。
// - 行：code 快讯编号、title 标题、summary 正文（开头常把标题用【】再写一遍，去掉）、showTime 发布时刻（北京时间 YYYY-MM-DD HH:MM:SS）、
//   titleColor（0 是普通，非 0 是网页上标红的重点）、stockList 关联的证券（东方财富 secid：0./1. 是沪深京，90. 板块、116. 港股这些不收）。
// 这台机器（境外出口）上东方财富的 push2 一族常连不上，这个接口是另一个域名，实测约 3 秒回（见 #1801 的超时调查）。

import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { decodeJson, UpstreamError, type Provider } from '../http.ts'
import { beijingTime, splitNews } from './news-text.ts'
import { secidStockRef } from './symbols.ts'

export const EASTMONEY_NEWS_URL = 'https://np-weblist.eastmoney.com/comm/web/getFastNewsList'
const HEADERS = { Referer: 'https://kuaixun.eastmoney.com/' }
/** 一次取 50 条：看板一格放二三十条，50 条够翻一屏多；上游一页最多多少没写（实测 200 也给）。 */
const PAGE_SIZE = 50

// 原因写在 new …Error 里（决策记录 0034 只放行这里的中文）。
const changed = () => new UpstreamError('东方财富快讯的格式不对，接口可能变了', 'format_changed')

/** 快讯的响应 → 标准行，新的在前。一条都没有当失败（7×24 快讯不会是空的）。 */
export function parseEastmoneyNews(payload: unknown): DatasetRow[] {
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
    const { title, summary } = splitNews(
      typeof record.title === 'string' ? record.title : '',
      typeof record.summary === 'string' ? record.summary : '',
    )
    const symbols = Array.isArray(record.stockList)
      ? [...new Set(record.stockList.map((secid) => secidStockRef(String(secid))).filter((ref) => ref !== null))]
      : []
    return {
      id,
      time,
      title,
      summary,
      important: typeof record.titleColor === 'number' && record.titleColor !== 0,
      symbols: symbols.length > 0 ? symbols.join(',') : null,
      subjects: null,
    }
  })
  if (rows.length === 0) throw new UpstreamError('东方财富快讯是空的，接口可能变了', 'format_changed')
  return rows.sort((a, b) => (b.time as number) - (a.time as number))
}

export function fetchEastmoneyNews(provider: Provider, url: string, now: () => number): Promise<DatasetRow[]> {
  const query = new URLSearchParams({
    client: 'web',
    biz: 'web_724',
    fastColumn: '102',
    sortEnd: '',
    pageSize: String(PAGE_SIZE),
    req_trace: String(now()),
  })
  return provider.request(`${url}?${query.toString()}`, (body) => parseEastmoneyNews(decodeJson(body)), {
    headers: HEADERS,
  })
}
