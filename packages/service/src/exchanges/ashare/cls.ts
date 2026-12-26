// SPDX-License-Identifier: AGPL-3.0-only
// 财联社电报：www.cls.cn/telegraph 网页取数的接口，2026-12-26 从本机实测、照事实自己写（签名的算法对过 MIT 许可的 ourongxing/newsnow
// server/sources/cls，没有搬代码）：www.cls.cn/v1/roll/get_roll_list
// - 签名 sign = md5(sha1(按参数名排序的查询串))。last_time 留空就是最新一批，查询串不含时刻，所以签名是定值；这里每次按参数算，参数变了不用另改。
//   签名错时照样回 HTTP 200，body 是 {"errno":"10012","msg":"签名错误"}。
// - 0.5 到 4 秒回，data.roll_data 最近 50 条：id、ctime 发布时刻（epoch 秒）、title 常为空、content 正文、level 重要性（见过 B、C；网页上标红的是 A、B）、
//   stock_list[].StockID（sz002101 这种）、subjects[].subject_name（「核电」「半导体芯片」这类题材，也夹着「A股公告速递」「期货市场情报」这类栏目名，
//   上游没有给区分，照给）、is_ad 是不是广告。

import { createHash } from 'node:crypto'
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { decodeJson, UpstreamError, type Provider } from '../http.ts'
import { plainNews, splitNews } from './news-text.ts'
import { prefixedStockRef } from './symbols.ts'

export const CLS_NEWS_URL = 'https://www.cls.cn/v1/roll/get_roll_list'
const HEADERS = { Referer: 'https://www.cls.cn/telegraph' }
/** 网页自己的参数；rn 是一次几条（网页上是 20，50 实测照给）。 */
const PARAMS = {
  app: 'CailianpressWeb',
  category: '',
  last_time: '',
  os: 'web',
  refresh_type: '1',
  rn: '50',
  sv: '7.7.5',
}

const changed = () => new UpstreamError('财联社电报的格式不对，接口可能变了', 'format_changed')
const hex = (algorithm: 'sha1' | 'md5', text: string) => createHash(algorithm).update(text).digest('hex')

/** 带签名的查询串。 */
export function clsQuery(params: Readonly<Record<string, string>> = PARAMS): string {
  const query = new URLSearchParams(params)
  query.sort()
  const text = query.toString()
  return `${text}&sign=${hex('md5', hex('sha1', text))}`
}

const listOf = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter((item) => item !== null && typeof item === 'object') : []

/** 电报的响应 → 标准行（新的在前），广告不收；编号加「cls:」前缀。 */
export function parseCls(payload: unknown): DatasetRow[] {
  const body = payload as { errno?: unknown; msg?: unknown; data?: { roll_data?: unknown } } | null
  if (!body || typeof body !== 'object') throw changed()
  if (Number(body.errno) !== 0)
    throw new UpstreamError(`财联社电报回了错误码 ${JSON.stringify(body.errno)}：${JSON.stringify(body.msg ?? '')}`)
  const list = body.data?.roll_data
  if (!Array.isArray(list)) throw changed()
  const rows = list.flatMap((item: unknown): DatasetRow[] => {
    if (!item || typeof item !== 'object') throw changed()
    const record = item as Record<string, unknown>
    if (typeof record.ctime !== 'number' || record.ctime <= 0 || typeof record.id !== 'number') throw changed()
    if (record.is_ad) return []
    const { title, summary } = splitNews(plainNews(record.title), plainNews(record.content))
    if (!title) return []
    const symbols = listOf(record.stock_list).flatMap((stock) => prefixedStockRef(String(stock.StockID)) ?? [])
    const subjects = listOf(record.subjects)
      .map((subject) => (typeof subject.subject_name === 'string' ? subject.subject_name.trim() : ''))
      .filter(Boolean)
    return [
      {
        id: `cls:${record.id}`,
        time: record.ctime * 1000,
        title,
        summary,
        important: record.level === 'A' || record.level === 'B',
        symbols: [...new Set(symbols)].join(',') || null,
        subjects: [...new Set(subjects)].join(',') || null,
      },
    ]
  })
  if (rows.length === 0) throw new UpstreamError('财联社电报是空的，接口可能变了', 'format_changed')
  return rows.sort((a, b) => (b.time as number) - (a.time as number))
}

export const fetchCls = (provider: Provider, url: string): Promise<DatasetRow[]> =>
  provider.request(`${url}?${clsQuery()}`, (body) => parseCls(decodeJson(body)), { headers: HEADERS })
