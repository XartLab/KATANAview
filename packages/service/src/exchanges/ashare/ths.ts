// SPDX-License-Identifier: AGPL-3.0-only
// 同花顺「涨停揭秘」的涨停池（#447 调研笔记第 2、3 节，2026-10-21 读；照事实自己写），给涨停原因 cn.limitUpReasons（market wire/cn/pools.ts）。
// 2026-10-23 真接口核对（UTF-8 JSON，只要 UA，没有 key）：
// - 顶层 {status_code, status_msg, data}，成功是 0 / "success"；日期太早时回 status_code -1、「date参数不合法」，没有 data（2025-01 已经没有，2026-01 还在）。
// - data.date 是请求的那天（不带 date 时是最近一个交易日）；data.page {limit,total,count,page}，count 是总页数；data.info[] 是行。
//   休市日回 0 行。data.trade_status 说的是「今天」不是请求的那天，不用。
// - 行：code、name、latest 现价、change_rate 涨跌幅 %、reason_type 原因（「+」连接）、limit_up_type 板型、high_days「首板 / N天M板」、
//   first_limit_up_time / last_limit_up_time 是字符串的 Unix 秒（一字板是 09:25:00）、open_num 开板次数（没开过是 null，照样留 null）、
//   order_amount 封单额（元，= order_volume 股 × 现价）、turnover_rate 换手 %、limit_up_suc_rate 封板成功率（0–1，可能是 null）。
// - 没有北交所：代码只有 00 / 30 / 60 / 68 开头，去掉 filter 参数结果也一样。
// 请求里的日期不可信（笔记第 3 节）：data.date 对不上、或者有一行的首封时间不在那天，都当作上游拿别的日子顶上，不拿来冒充。

import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { decodeJson, UpstreamError, type Provider } from '../http.ts'
import { beijingDate } from './periods.ts'
import { stockRef } from './pools.ts'

export const THS_LIMIT_UP_URL = 'https://data.10jqka.com.cn/dataapi/limit_up/limit_up_pool'
export const THS_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
}
/** 一页最多几行（上游网页用 200）。 */
const PAGE_SIZE = 200
/** 上游网页的列编号（笔记第 2 节）：决定回哪些字段，照抄。 */
const FIELDS = '199112,10,9001,330323,330324,330325,9002,330329,133971,133970,1968584,3475914,9003,9004'

/** 一页的结果：行和总页数，或者上游回的是别的日子。 */
export type ThsPage = { kind: 'rows'; rows: DatasetRow[]; pages: number } | { kind: 'otherDay'; date: string }

// 原因写在 new …Error 里（决策记录 0034 只放行这里的中文）。
const changed = () => new UpstreamError('同花顺涨停池的格式不对，接口可能变了', 'format_changed')

const num = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)

/** 字符串或数字的 Unix 秒 → 毫秒。 */
const seconds = (value: unknown): number | null => {
  const parsed = num(value)
  return parsed === null || parsed <= 0 ? null : parsed * 1000
}

/** 一页响应 → 行。date 是 'YYYY-MM-DD'。 */
export function parseThsPage(date: string, payload: unknown): ThsPage {
  const body = payload as { status_code?: unknown; status_msg?: unknown; data?: unknown } | null
  if (!body || typeof body !== 'object') throw changed()
  if (body.status_code !== 0)
    throw new UpstreamError(
      `同花顺涨停池回了错误码 ${JSON.stringify(body.status_code)}：${JSON.stringify(body.status_msg ?? '')}`,
    )
  const data = body.data as { date?: unknown; page?: { count?: unknown }; info?: unknown } | null
  if (!data || typeof data !== 'object' || !Array.isArray(data.info)) throw changed()
  const ymd = date.replaceAll('-', '')
  const answered = typeof data.date === 'string' || typeof data.date === 'number' ? String(data.date) : ''
  if (answered !== ymd) return { kind: 'otherDay', date: answered }
  const rows: DatasetRow[] = []
  for (const item of data.info as unknown[]) {
    if (!item || typeof item !== 'object') throw changed()
    const record = item as Record<string, unknown>
    const code = typeof record.code === 'string' ? record.code : ''
    const symbol = stockRef(code)
    const firstSealedAt = seconds(record.first_limit_up_time)
    if (!symbol) throw changed()
    // 刚封板的几秒里这只还没有封板时间（2026-12-31 实测北方铜业）：这一轮先不列，下一轮就有了。
    if (firstSealedAt === null) continue
    if (beijingDate(firstSealedAt) !== date) return { kind: 'otherDay', date: beijingDate(firstSealedAt) }
    const rate = num(record.limit_up_suc_rate)
    rows.push({
      symbol,
      name: text(record.name) ?? '',
      price: num(record.latest),
      changePercent: num(record.change_rate),
      reasons: text(record.reason_type),
      boardType: text(record.limit_up_type),
      streakLabel: text(record.high_days),
      firstSealedAt,
      lastSealedAt: seconds(record.last_limit_up_time),
      opens: num(record.open_num),
      sealAmount: num(record.order_amount),
      turnoverRate: num(record.turnover_rate),
      sealSuccessRate: rate === null ? null : Math.round(rate * 10_000) / 100,
    })
  }
  // 一只都没有封板时间：多半是接口换了字段名。
  if (data.info.length > 0 && rows.length === 0) throw changed()
  return { kind: 'rows', rows, pages: num(data.page?.count) ?? 0 }
}

export function createThs(provider: Provider, url: string) {
  return {
    /** 某个交易日的涨停池，一页一页取完。上游回的是别的日子时返回 otherDay。 */
    async limitUpPool(date: string, signal?: AbortSignal): Promise<ThsPage> {
      const rows: DatasetRow[] = []
      for (let page = 1; ; page++) {
        const query = new URLSearchParams({
          page: String(page),
          limit: String(PAGE_SIZE),
          field: FIELDS,
          filter: 'HS,GEM2STAR',
          order_field: '330324',
          order_type: '0',
          date: date.replaceAll('-', ''),
        })
        const result = await provider.request(
          `${url}?${query.toString()}`,
          (body) => parseThsPage(date, decodeJson(body)),
          { signal },
        )
        if (result.kind === 'otherDay') return result
        rows.push(...result.rows)
        if (page >= result.pages) return { kind: 'rows', rows, pages: result.pages }
      }
    },
  }
}

export type Ths = ReturnType<typeof createThs>
