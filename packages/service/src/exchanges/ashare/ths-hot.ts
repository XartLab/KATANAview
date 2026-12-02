// SPDX-License-Identifier: AGPL-3.0-only
// 同花顺热榜（#1801），换成 market wire/cn/attention.ts 的 cn.hotStocks。接口是同花顺网页热榜取数用的那个，2026-11-12 从本机实测、照事实自己写：
// dq.10jqka.com.cn/fuyao/hot_list_data/out/hot_list/v1/stock?stock_type=a&type=hour&list_type={normal 人气 | skyrocket 飙升}
// - UTF-8 JSON，只要 UA，没有 key；顶层 {status_code, status_msg, data: {stock_list}}，成功是 status_code 0。人气榜 100 只，飙升榜几十只（当时 39）。
// - 行：order 名次、code、name、market（17 沪、33 深）、rise_and_fall 涨跌幅（%，10.0213）、rate 热度（字符串的数；飙升榜里是热度升幅，量级小得多）、
//   hot_rank_chg 名次变化、tag.popularity_tag（「5天5板」「首板涨停」「持续上榜」，可能没有）、tag.concept_tag（概念标签的数组）。
//   另有 analyse（上游 AI 写的一段解读）不收：只给名次与标签，长段的外部文字不进表。
// 没有时间戳：热榜是此刻的，描述的时刻写取到的时刻。跟涨停揭秘共用同花顺那一个请求口（串行、至少隔 1 秒）；表按参数缓存（同资金流向）。

import { CN_HOT_STOCKS, type CnHotList } from '@katanaview/market/wire/cn/attention'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { decodeJson, UpstreamError, type Provider } from '../http.ts'
import { marketHours } from './periods.ts'
import { stockRef } from './pools.ts'
import { createTableCache } from './table-cache.ts'

export const THS_HOT_URL = 'https://dq.10jqka.com.cn/fuyao/hot_list_data/out/hot_list/v1/stock'
const LIST_TYPE: Record<CnHotList, string> = { popularity: 'normal', soaring: 'skyrocket' }
const LIVE_TTL = 60_000
const IDLE_TTL = 600_000

// 原因写在 new …Error 里（决策记录 0034 只放行这里的中文）。
const changed = () => new UpstreamError('同花顺热榜的格式不对，接口可能变了', 'format_changed')

const num = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

/** 热榜的响应 → 标准行，按上游的名次。认不出代码的行（不是沪深京股票）跳过；一行都没有当失败（热榜不会是空的）。 */
export function parseHotList(payload: unknown): DatasetRow[] {
  const body = payload as { status_code?: unknown; status_msg?: unknown; data?: { stock_list?: unknown } } | null
  if (!body || typeof body !== 'object') throw changed()
  if (body.status_code !== 0)
    throw new UpstreamError(
      `同花顺热榜回了错误码 ${JSON.stringify(body.status_code)}：${JSON.stringify(body.status_msg ?? '')}`,
    )
  const list = body.data?.stock_list
  if (!Array.isArray(list)) throw changed()
  const rows: DatasetRow[] = []
  for (const item of list as unknown[]) {
    if (!item || typeof item !== 'object') throw changed()
    const record = item as Record<string, unknown>
    const symbol = stockRef(typeof record.code === 'string' ? record.code : '')
    if (!symbol) continue
    const tag = (record.tag ?? {}) as { popularity_tag?: unknown; concept_tag?: unknown }
    const concepts = Array.isArray(tag.concept_tag)
      ? tag.concept_tag.filter((name): name is string => typeof name === 'string' && name !== '')
      : []
    rows.push({
      rank: num(record.order) ?? rows.length + 1,
      symbol,
      name: typeof record.name === 'string' ? record.name : '',
      changePercent: num(record.rise_and_fall),
      heat: num(record.rate),
      rankChange: num(record.hot_rank_chg),
      tag: typeof tag.popularity_tag === 'string' && tag.popularity_tag !== '' ? tag.popularity_tag : null,
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 上游的概念标签是中文，用中文顿号连起来（不是界面文案）
      concepts: concepts.length > 0 ? concepts.join('、') : null,
    })
  }
  if (rows.length === 0) throw new UpstreamError('同花顺热榜是空的，接口可能变了', 'format_changed')
  return rows.sort((a, b) => (a.rank as number) - (b.rank as number))
}

export const thsHotSpec = (): DatasetSpec =>
  describeDataset(CN_HOT_STOCKS, {
    refresh: { kind: 'interval', seconds: 60 },
    origin: {
      provider: 'ths',
      official: false,
      note: 'Tonghuashun hot list, one-hour ranking (public web data, not an official API)',
    },
  })

export type ThsHotOptions = { url?: string; now?: () => number }

export function createThsHot(provider: Provider, options: ThsHotOptions = {}) {
  const now = options.now ?? Date.now
  const url = options.url ?? THS_HOT_URL
  const cache = createTableCache(now)
  return {
    /** 人气榜或飙升榜（一小时）。 */
    hotStocks: (list: CnHotList): Promise<DatasetTable> =>
      cache(`${CN_HOT_STOCKS.id}:${list}`, marketHours(now()) ? LIVE_TTL : IDLE_TTL, async () => {
        const query = new URLSearchParams({ stock_type: 'a', type: 'hour', list_type: LIST_TYPE[list] })
        const rows = await provider.request(`${url}?${query.toString()}`, (body) => parseHotList(decodeJson(body)))
        const at = now()
        return {
          dataset: CN_HOT_STOCKS.id,
          asOf: at,
          availableAt: at,
          source: { provider: 'ths', fallback: false },
          rows,
        }
      }),
  }
}
