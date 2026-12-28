// SPDX-License-Identifier: AGPL-3.0-only
// 新浪的资金流向（#1801），换成 market wire/cn/flows.ts 的标准数据集。照新浪「资金流向」页（vip.stock.finance.sina.com.cn/moneyflow）取数的接口，
// 2026-11-12 从本机（境外出口）实测、照事实自己写：
// - 板块：MoneyFlow.ssl_bkzj_bk?page=1&num=500&sort=netamount&asc=0&fenlei={0 行业 | 1 概念}，GBK 的 JSON 数组，一个板块一项：
//   category 板块代码（new_ysbz、gn_rzrq）、name、avg_changeratio 平均涨跌幅（小数，0.039 是 3.9%）、inamount / outamount / netamount 流入、流出、净流入（元）、
//   ratioamount 净流入占比（小数）、ts_symbol / ts_name / ts_changeratio 领涨股的代码、名字、涨跌幅（小数）。当天行业 48 项、概念 181 项，一页取完。
// - 个股：MoneyFlow.ssl_bkzj_ssggzj?page=1&num=100&sort=r0_net&asc={0 净流入最多 | 1 净流出最多}&bankuai=&shichang=：
//   symbol（sz300058）、name、trade 现价、changeratio 涨跌幅（小数）、amount 成交额（元）、netamount 净流入（元）、
//   r0_net 主力净流入（元，新浪页面上「主力流入 / 主力流出」那两列的差）、r0_ratio 主力净流入 ÷ 成交额（小数；2026-11-12 对 sz300058 核过：2616034767 ÷ 10409489256 = 0.2513）。
//   排行里混着 ETF、债券（sh511360 短融 ETF），只留股票。没有时间戳：描述的时刻按交易日推（盘中是此刻，收盘后是那天 15:00）。
// 限频：新浪对行情接口按 IP 封（akshare 文档对新浪行情接口的提醒；复权因子那边社区实测 5 秒一次可行，sina.ts），
// 跟复权因子共用新浪那一个请求口（串行、至少隔 5 秒），表按参数缓存（盘中 50 秒，见 LIVE_TTL；盘后 10 分钟），几个格子共用一次。

import { CN_FUND_FLOW, CN_STOCK_FLOW, type CnStockFlowSide } from '@katanaview/market/wire/cn/flows'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { type CnBoardType } from '@katanaview/market/wire/cn/boards'
import { decodeGbk, UpstreamError, type Provider } from '../http.ts'
import { marketHours } from './periods.ts'
import { closeOf, tradeDate } from './pools.ts'
import { prefixedStockRef } from './symbols.ts'
import { createTableCache } from './table-cache.ts'

export const SINA_MONEYFLOW_URL = 'https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/MoneyFlow'
const HEADERS = { Referer: 'https://vip.stock.finance.sina.com.cn/moneyflow/' }
/** 板块一页取完：2026-11-12 行业 48、概念 181 项，500 留了余量。 */
const SECTOR_PAGE = 500
/** 个股排行取一页 100 只：看板一格放得下二三十行，100 只够翻；只问一页，新浪限频严。 */
const STOCK_PAGE = 100
const FENLEI: Record<CnBoardType, string> = { industry: '0', concept: '1' }
/** 比一分钟短一截：板块盘中快照每 60 秒来取一次，缓存也是 60 秒的话差几毫秒就拿到上一张，隔一分钟才存得上（2026-12-25 实测）。 */
const LIVE_TTL = 50_000
const IDLE_TTL = 600_000

const num = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}
/** 小数 → 百分数（0.039359 → 3.9359），保留到上游给的精度量级。 */
const percent = (value: unknown): number | null => {
  const parsed = num(value)
  return parsed === null ? null : Math.round(parsed * 1e6) / 1e4
}
const text = (value: unknown): string => (typeof value === 'string' ? value : '')

// 原因写在 new …Error 里（决策记录 0034 只放行这里的中文）。两张表各一套：格式不对、整张是空的。
type Failures = { changed: () => UpstreamError; empty: () => UpstreamError }
const SECTOR: Failures = {
  changed: () => new UpstreamError('新浪板块资金流的格式不对，接口可能变了', 'format_changed'),
  empty: () => new UpstreamError('新浪板块资金流是空的，接口可能变了', 'format_changed'),
}
const STOCK: Failures = {
  changed: () => new UpstreamError('新浪个股资金流的格式不对，接口可能变了', 'format_changed'),
  empty: () => new UpstreamError('新浪个股资金流是空的，接口可能变了', 'format_changed'),
}

/** 原文 → 一列对象；不是数组是格式变了，空数组也当失败（全市场不会一个板块、一只票都没有）。 */
function items(failures: Failures, body: string): Record<string, unknown>[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    throw failures.changed()
  }
  if (!Array.isArray(parsed) || parsed.some((item) => !item || typeof item !== 'object')) throw failures.changed()
  if (parsed.length === 0) throw failures.empty()
  return parsed as Record<string, unknown>[]
}

/** 板块资金流的原文 → 标准行，按净流入从多到少排，rank 从 1 起。 */
export function parseSectorFlow(body: string): DatasetRow[] {
  const rows = items(SECTOR, body).map((item): DatasetRow => {
    const code = text(item.category)
    if (!code) throw SECTOR.changed()
    return {
      rank: null,
      code,
      name: text(item.name),
      changePercent: percent(item.avg_changeratio),
      inflow: num(item.inamount),
      outflow: num(item.outamount),
      netInflow: num(item.netamount),
      netRatio: percent(item.ratioamount),
      leader: text(item.ts_name) || null,
      leaderSymbol: prefixedStockRef(text(item.ts_symbol)),
      leaderChangePercent: percent(item.ts_changeratio),
    }
  })
  rows.sort((a, b) => ((b.netInflow as number | null) ?? 0) - ((a.netInflow as number | null) ?? 0))
  return rows.map((row, index) => ({ ...row, rank: index + 1 }))
}

/** 个股资金流的原文 → 标准行：只留股票，按上游的顺序（已按主力净流入排好），rank 从 1 起。 */
export function parseStockFlow(body: string): DatasetRow[] {
  const rows: DatasetRow[] = []
  for (const item of items(STOCK, body)) {
    const symbol = prefixedStockRef(text(item.symbol))
    if (!symbol) continue
    rows.push({
      rank: rows.length + 1,
      symbol,
      name: text(item.name),
      price: num(item.trade),
      changePercent: percent(item.changeratio),
      amount: num(item.amount),
      netInflow: num(item.netamount),
      mainNetInflow: num(item.r0_net),
      mainNetRatio: percent(item.r0_ratio),
    })
  }
  return rows
}

const ORIGIN = {
  provider: 'sina',
  official: false,
  note: 'Sina Finance money flow page data (public web data, not an official API); main-force bucket is Sina’s own definition',
}

export const sinaFlowSpecs = (): DatasetSpec[] => [
  describeDataset(CN_FUND_FLOW, { refresh: { kind: 'interval', seconds: 60 }, origin: ORIGIN }),
  describeDataset(CN_STOCK_FLOW, { refresh: { kind: 'interval', seconds: 60 }, origin: ORIGIN }),
]

export type SinaFlowOptions = { url?: string; now?: () => number }

export function createSinaFlow(provider: Provider, options: SinaFlowOptions = {}) {
  const now = options.now ?? Date.now
  const url = options.url ?? SINA_MONEYFLOW_URL
  const cache = createTableCache(now)
  const ttl = () => (marketHours(now()) ? LIVE_TTL : IDLE_TTL)

  /** 描述的时刻：最近一个开过盘的交易日，盘中是此刻、收盘后是那天 15:00。 */
  const asOf = () => Math.min(now(), closeOf(tradeDate(undefined, now())))

  const table = (dataset: string, rows: DatasetRow[]): DatasetTable => {
    const at = asOf()
    return { dataset, asOf: at, availableAt: at, source: { provider: 'sina', fallback: false }, rows }
  }

  return {
    fundFlow: (type: CnBoardType): Promise<DatasetTable> =>
      cache(`${CN_FUND_FLOW.id}:${type}`, ttl(), async () => {
        const query = new URLSearchParams({
          page: '1',
          num: String(SECTOR_PAGE),
          sort: 'netamount',
          asc: '0',
          fenlei: FENLEI[type],
        })
        const rows = await provider.request(
          `${url}.ssl_bkzj_bk?${query.toString()}`,
          (body) => parseSectorFlow(decodeGbk(body)),
          { headers: HEADERS },
        )
        return table(CN_FUND_FLOW.id, rows)
      }),
    stockFlow: (side: CnStockFlowSide): Promise<DatasetTable> =>
      cache(`${CN_STOCK_FLOW.id}:${side}`, ttl(), async () => {
        const query = new URLSearchParams({
          page: '1',
          num: String(STOCK_PAGE),
          sort: 'r0_net',
          asc: side === 'inflow' ? '0' : '1',
          bankuai: '',
          shichang: '',
        })
        const rows = await provider.request(
          `${url}.ssl_bkzj_ssggzj?${query.toString()}`,
          (body) => parseStockFlow(decodeGbk(body)),
          { headers: HEADERS },
        )
        return table(CN_STOCK_FLOW.id, rows)
      }),
  }
}
