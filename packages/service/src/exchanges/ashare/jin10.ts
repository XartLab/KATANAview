// SPDX-License-Identifier: AGPL-3.0-only
// 金十数据快讯：官网首页「最新快讯」取数的脚本文件，2026-12-26 从本机实测、照事实自己写（地址与返回形状另对过 MIT 许可的 ourongxing/newsnow
// server/sources/jin10.ts，没有搬代码）：www.jin10.com/flash_newest.js?t={毫秒}
// - 返回 `var newest = [...];`，最近 50 条，不要 key，2 到 4 秒回。公开网页数据，不是官方接口。
// - 行：id 编号、time 发布时刻（北京时间 YYYY-MM-DD HH:MM:SS）、important 0/1（网页上标红的重点）、channel 频道号、
//   data{title 常为空, content 正文（带 HTML 标签）, lock 是不是会员内容}。
// - channel 含 5 的是同一条快讯的英文版（50 条里约 20 条），不收，不然一件事两种语言各占一行。
// - lock 为真的正文是空的、只有会员提示：不收，也不去别处取。没有可读文字的条目同样跳过。

import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { UpstreamError, type Provider } from '../http.ts'
import { beijingTime, plainNews, splitNews } from './news-text.ts'

export const JIN10_NEWS_URL = 'https://www.jin10.com/flash_newest.js'
const HEADERS = { Referer: 'https://www.jin10.com/' }
/** 英文快讯的频道号。 */
const ENGLISH = 5

const changed = () => new UpstreamError('金十快讯的格式不对，接口可能变了', 'format_changed')

/** 脚本文件的内容 → 标准行（新的在前）；编号加「jin10:」前缀，免得跟别家的撞上。 */
export function parseJin10(script: string): DatasetRow[] {
  const match = /^\s*var\s+newest\s*=\s*(\[[\s\S]*\])\s*;?\s*$/.exec(script)
  if (!match) throw changed()
  let list: unknown
  try {
    list = JSON.parse(match[1])
  } catch {
    throw changed()
  }
  const rows = (list as unknown[]).flatMap((item): DatasetRow[] => {
    if (!item || typeof item !== 'object') throw changed()
    const record = item as Record<string, unknown>
    const time = beijingTime(record.time)
    const id = typeof record.id === 'string' || typeof record.id === 'number' ? String(record.id) : ''
    const data = record.data as Record<string, unknown> | null | undefined
    if (time === null || !id || !data || typeof data !== 'object') throw changed()
    if (data.lock || (Array.isArray(record.channel) && record.channel.includes(ENGLISH))) return []
    const { title, summary } = splitNews(plainNews(data.title), plainNews(data.content))
    if (!title) return []
    return [
      { id: `jin10:${id}`, time, title, summary, important: record.important === 1, symbols: null, subjects: null },
    ]
  })
  if (rows.length === 0) throw new UpstreamError('金十快讯里一条能读的都没有，接口可能变了', 'format_changed')
  return rows.sort((a, b) => (b.time as number) - (a.time as number))
}

export const fetchJin10 = (provider: Provider, url: string, now: () => number): Promise<DatasetRow[]> =>
  provider.request(`${url}?t=${now()}`, (body) => parseJin10(new TextDecoder().decode(body)), { headers: HEADERS })
