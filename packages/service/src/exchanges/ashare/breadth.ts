// SPDX-License-Identifier: AGPL-3.0-only
// 东方财富的涨跌分布 cn.breadth（#629），换成 market wire/cn/boards.ts 的标准数据集：push2ex 的 getTopicZDFenBu（涨跌分布）加 push2delay 的 ulist.np
// （沪深京三个综指的上涨 / 下跌 / 平盘家数与成交额），照 #447 调研笔记第 3 节。分布的 data.qdate 2026-10-26 实测有（20261026）；对不上要取的那天
// 当作「还没有数据」，不拿别的日子冒充。板块行情 cn.boards 在 tencent-boards.ts。

import { CN_BREADTH, CN_BREADTH_BINS, type CnBreadthBin } from '@katanaview/market/wire/cn/boards'
import { describeDataset } from '@katanaview/market/wire/dataset'
import type { DatasetSpec, DatasetTable } from '@katanaview/market/wire/dataset'
import { decodeJson, UpstreamError, type Provider } from '../http.ts'
import { EASTMONEY_TOPIC_URL, EM_PUSH_TOKEN, closeOf, PoolUnavailableError, tradeDate } from './pools.ts'
import { createTableCache } from './table-cache.ts'

/** cn.breadth 声明的刷新间隔；也是同一张涨跌分布在服务里共用多久（理由同 pools.ts 的 createPools）。 */
const BREADTH_REFRESH_SECONDS = 60

/** 三个综指的涨跌家数（#447 调研笔记第 2 节）。 */
export const EASTMONEY_ULIST_URL = 'https://push2delay.eastmoney.com/api/qt/ulist.np/get'

const HEADERS = { Referer: 'https://quote.eastmoney.com/' }

/** 三个综指：沪市综指、深证综指、北证口径（#447 调研笔记第 2 节）。 */
const BREADTH_SECIDS = '1.000001,0.399106,0.899050'

const num = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '' || value === '-') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

const text = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value) : '')

/** 东方财富 push2 一页的通用外壳（what 是上游路径，原因文字里用它指明是哪个接口，同 pools.ts）：rc 不是 0 是失败；data 为 null 是这一页没有（翻过了头）。 */
function pushData(what: string, payload: unknown): Record<string, unknown> | null {
  const body = payload as { rc?: unknown; data?: unknown } | null
  if (!body || typeof body !== 'object')
    throw new UpstreamError(`东方财富 ${what} 的格式不对，接口可能变了`, 'format_changed')
  if (body.rc !== 0) throw new UpstreamError(`东方财富 ${what} 回了错误码 ${text(body.rc)}`)
  if (body.data === null || body.data === undefined) return null
  if (typeof body.data !== 'object')
    throw new UpstreamError(`东方财富 ${what} 的格式不对，接口可能变了`, 'format_changed')
  return body.data as Record<string, unknown>
}

/** 分布的键 k 落在哪一档：±11 涨跌停，±10 是超 9% 未封，其余 k 是涨（k−1）~k%（#447 调研笔记第 3 节）。 */
function binOf(k: number): CnBreadthBin {
  const side = k > 0 ? 'up' : 'down'
  const size = Math.abs(k)
  if (size === 0) return 'flat'
  if (size >= 11) return k > 0 ? 'limitUp' : 'limitDown'
  if (size >= 8) return `${side}Over7`
  if (size >= 6) return `${side}5To7`
  if (size >= 4) return `${side}3To5`
  return `${side}0To3`
}

export type FenbuResult = { kind: 'bins'; bins: Record<CnBreadthBin, number> } | { kind: 'otherDay'; qdate: string }

/** 涨跌分布的响应 → 十一档的只数，或者「上游回的是别的日子」。 */
export function parseFenbu(date: string, payload: unknown): FenbuResult {
  const malformed = () => new UpstreamError('东方财富 /getTopicZDFenBu 的格式不对，接口可能变了', 'format_changed')
  const body = payload as { rc?: unknown; data?: { qdate?: unknown; fenbu?: unknown } | null } | null
  if (!body || typeof body !== 'object') throw malformed()
  if (body.rc !== 0) throw new UpstreamError(`东方财富 /getTopicZDFenBu 回了错误码 ${text(body.rc)}`)
  if (!body.data || typeof body.data !== 'object') throw malformed()
  const qdate = text(body.data.qdate)
  if (qdate !== date.replaceAll('-', '')) return { kind: 'otherDay', qdate }
  if (!Array.isArray(body.data.fenbu)) throw malformed()
  const bins = Object.fromEntries(CN_BREADTH_BINS.map((bin) => [bin, 0])) as Record<CnBreadthBin, number>
  for (const entry of body.data.fenbu) {
    if (!entry || typeof entry !== 'object') throw malformed()
    for (const [key, value] of Object.entries(entry as Record<string, unknown>)) {
      const k = Number(key)
      const count = num(value)
      if (!Number.isInteger(k) || Math.abs(k) > 11 || count === null) throw malformed()
      bins[binOf(k)] += count
    }
  }
  return { kind: 'bins', bins }
}

/** 十一档加成上涨 / 平盘 / 下跌家数。 */
export function countsOf(bins: Record<CnBreadthBin, number>): { rising: number; unchanged: number; falling: number } {
  return {
    rising: bins.limitUp + bins.upOver7 + bins.up5To7 + bins.up3To5 + bins.up0To3,
    unchanged: bins.flat,
    falling: bins.limitDown + bins.downOver7 + bins.down5To7 + bins.down3To5 + bins.down0To3,
  }
}

/** 三个综指的上涨 / 平盘 / 下跌家数与成交额，合起来；三个缺一个就是失败（家数少一个交易所会误导）。 */
export function parseUlist(payload: unknown): { rising: number; unchanged: number; falling: number; amount: number } {
  const data = pushData('ulist.np', payload)
  const diff = data?.diff
  if (!Array.isArray(diff) || diff.length !== 3)
    throw new UpstreamError('东方财富涨跌家数的格式不对，接口可能变了', 'format_changed')
  const total = { rising: 0, unchanged: 0, falling: 0, amount: 0 }
  for (const item of diff as Record<string, unknown>[]) {
    const values = [num(item?.f104), num(item?.f106), num(item?.f105), num(item?.f6)]
    if (values.some((value) => value === null))
      throw new UpstreamError('东方财富涨跌家数有一个综指缺数，接口可能变了', 'format_changed')
    total.rising += values[0]!
    total.unchanged += values[1]!
    total.falling += values[2]!
    total.amount += values[3]!
  }
  return total
}

export const breadthSpec = (): DatasetSpec =>
  describeDataset(CN_BREADTH, {
    refresh: { kind: 'interval', seconds: BREADTH_REFRESH_SECONDS },
    origin: {
      provider: 'eastmoney',
      official: false,
      note: 'Eastmoney advance / decline distribution (public web data, not an official API); today only',
    },
  })

export type BreadthOptions = { topicUrl?: string; ulistUrl?: string; now?: () => number }

/** 两个请求口（index.ts）：topic 是 push2ex（涨跌分布），counts 是 push2delay（ulist.np）。几族域名各自坏，分开排队与熔断。 */
export type BreadthProviders = { topic: Provider; counts: Provider }

export function createBreadth(providers: BreadthProviders, options: BreadthOptions = {}) {
  const now = options.now ?? Date.now
  const topicUrl = options.topicUrl ?? EASTMONEY_TOPIC_URL
  const ulistUrl = options.ulistUrl ?? EASTMONEY_ULIST_URL
  const get = <T>(provider: Provider, url: string, parse: (payload: unknown) => T) =>
    provider.request(url, (body) => parse(decodeJson(body)), { headers: HEADERS })
  // 涨跌分布在一个刷新间隔里共用一次（#1801）：2026-11-12 真上游下开「综合看盘」，市场广度与情绪格同时取了 7 次，每次都占 push2ex 一个请求。
  // 不传调用方的取消，理由同 pools.ts。
  const shared = createTableCache(now)

  async function fetchBreadth(date: string): Promise<DatasetTable> {
    const query = new URLSearchParams({ ut: EM_PUSH_TOKEN, dpt: 'wz.ztzt' })
    const fenbu = await get(providers.topic, `${topicUrl}/getTopicZDFenBu?${query.toString()}`, (payload) =>
      parseFenbu(date, payload),
    )
    if (fenbu.kind === 'otherDay')
      throw new PoolUnavailableError('not_ready', `东方财富的涨跌分布还是 ${fenbu.qdate} 的，${date} 的还没有`)
    // 三个综指的家数取不到（push2delay 2026-12-26 整天回 502）：家数改由同一张分布加出来，成交额那一列空着，写明不全。
    const counts = await get(
      providers.counts,
      `${ulistUrl}?${new URLSearchParams({ fltt: '2', secids: BREADTH_SECIDS, fields: 'f12,f104,f105,f106,f6' }).toString()}`,
      parseUlist,
    ).catch((error: unknown) => {
      if (!(error instanceof UpstreamError)) throw error
      return { ...countsOf(fenbu.bins), amount: null }
    })
    // 同涨停四池：收盘后描述的是那天 15:00，盘中是此刻。
    const asOf = Math.min(now(), closeOf(date))
    return {
      dataset: CN_BREADTH.id,
      asOf,
      availableAt: asOf,
      source: {
        provider: 'eastmoney',
        fallback: false,
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 服务的原话，界面原样写在格头的说明里
        ...(counts.amount === null ? { incomplete: '三个综指的家数取不到，家数由涨跌分布加出来，没有成交额' } : {}),
      },
      rows: [{ date, ...fenbu.bins, ...counts }],
    }
  }

  return {
    /**
     * 最近一个交易日的涨跌分布：盘中是此刻，收盘后、周末、09:25 前是上一个交易日收盘时的（2026-11-14 周六实测：getTopicZDFenBu 回 qdate 20261113，
     * 家数也是 11-13 收盘的），跟涨停四池不写日期时同一个口径。别的日子上游没有：没到、非交易日照 tradeDate 的原因，过去的交易日回 source_unsupported。
     */
    async breadth(requested: string | undefined): Promise<DatasetTable> {
      const date = tradeDate(undefined, now())
      if (requested !== undefined && requested !== date) {
        tradeDate(requested, now())
        throw new PoolUnavailableError(
          'source_unsupported',
          `东方财富的涨跌分布只有最近一个交易日的，没有 ${requested} 的`,
        )
      }
      return shared(`breadth/${date}`, BREADTH_REFRESH_SECONDS * 1000, () => fetchBreadth(date))
    },
  }
}
