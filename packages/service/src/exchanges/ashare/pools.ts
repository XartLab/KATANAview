// SPDX-License-Identifier: AGPL-3.0-only AND ISC
//
// 照搬部分（接口地址与排序、行的字段对应）出自 stock-sdk，原许可证如下：
//   ISC License
//   Copyright (c) 2025 chengzuopeng
//   Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby
//   granted, provided that the above copyright notice and this permission notice appear in all copies.
//   THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL
//   IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
//   INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
//   ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE
//   OF THIS SOFTWARE.
//
// 东方财富的涨停四池（#627）：涨停、炸板、跌停、昨日涨停今日表现，换成 market wire/cn/pools.ts 的标准数据集。
// 接口地址、排序参数与行的字段照搬 stock-sdk（chengzuopeng/stock-sdk 2.4.6，src/providers/eastmoney/topicData.ts 的
// ZT_POOL_ENDPOINTS、getZTPool、parseZTPoolRow，ISC License，Copyright (c) 2025 chengzuopeng，2026-10-23 读），
// 但不装它：它把 rc≠0、data 为 null 都吞成空数组，也不核对 qdate（同文件第 296 行）。这里按 #447 调研笔记第 3 节分清：
//   - rc 不是 0、没有 data、pool 不是数组：失败（参与熔断，原因传到前端）；
//   - qdate 是上游「最近一个有池子的交易日」，不是数据的日子（2026-11-14 实测：date=20261112 回 qdate=20261113，但池子是 11-12 的——
//     北纬科技 11-12 二板、11-13 三板，天普股份三板、四板；date=20261030 同样回 qdate=20261113 与 47 行）。所以 qdate 对不上不等于别的日子的数；
//     超出上游保留期（同日实测：10-26 有、10-23 没有，即最近一个交易日往前 14 个交易日；单次实测，待核对）的日子回空池子、qdate 照旧，
//     这种空池子不是「当天没有涨停」，当作「这一天没有数据」；请求的日子晚于 qdate 同样没有数据；
//   - pool 是空数组才是空表。
// 时间是整数 HHMMSS（92500 = 09:25:00，北京时间）；价格 × 1000（p、tp），金额是元。请求走东方财富 push2ex 的请求口（串行、限频、熔断，http.ts），
// 同一张池子在一个刷新间隔里共用一次（createPools）。

import { boardOf, isTradingDay, previousTradingDay } from '@katanaview/market/rules'
import {
  cnLadderRows,
  cnSentimentRow,
  unknownStreaks,
  type CnPools,
  type LadderExtras,
} from '@katanaview/market/cn-pools-derived'
import { WireError } from '@katanaview/market/wire/protocol'
import { type DatasetRow, type DatasetTable } from '@katanaview/market/wire/dataset'
import { createArchive, type Archive } from './archive.ts'
import { decodeJson, UpstreamError, type Provider } from '../http.ts'
import { beijingDate } from './periods.ts'
import { ASHARE_VENUES, refOf } from './symbols.ts'
import type { MarketInput } from './market-input.ts'
import { createTableCache } from './table-cache.ts'

export const EASTMONEY_TOPIC_URL = 'https://push2ex.eastmoney.com'
/** 东方财富网页里写死的公开令牌（stock-sdk core/constants.ts 的 EM_PUSH_TOKEN，#447 调研笔记第 2 节同值），不是账户凭据。 */
export const EM_PUSH_TOKEN = '7eea3edcaed734bea9cbfc24409ed989'

const BEIJING = 8 * 3_600_000
const MINUTE = 60_000
/** 涨停四池与由它算的连板梯队、情绪声明的刷新间隔（index.ts 的 describeDataset）；也是同一张池子在服务里共用多久（见 createPools）。 */
export const POOLS_REFRESH_SECONDS = 60
/** 09:25 集合竞价出结果之前，当天的池子一定是空的（#447 调研笔记第 3 节），不能说成「没有涨停」。 */
const POOLS_OPEN = 9 * 60 + 25
const CLOSE = 15 * 60

export type PoolId = 'cn.limitUp' | 'cn.broken' | 'cn.limitDown' | 'cn.prevLimitUp'

/** 编号 → 上游路径与排序（照 stock-sdk 的 ZT_POOL_ENDPOINTS）。 */
// 原因文字里用上游路径指明是哪个池（新代码不写中文字面量，决策记录 0034；错误与日志的文字照旧中文，只能写在 new …Error 里）。
const ENDPOINTS: Record<PoolId, { path: string; sort: string }> = {
  'cn.limitUp': { path: '/getTopicZTPool', sort: 'fbt:asc' },
  'cn.broken': { path: '/getTopicZBPool', sort: 'fbt:asc' },
  'cn.limitDown': { path: '/getTopicDTPool', sort: 'fund:asc' },
  'cn.prevLimitUp': { path: '/getYesterdayZTPool', sort: 'zs:desc' },
}

export const isPoolId = (id: string): id is PoolId => id in ENDPOINTS

/** 一次请求的结果：池子的行，或者上游回的是别的日子（qdate）。后者是正常结果，不算失败。 */
export type PoolResult = { kind: 'rows'; rows: DatasetRow[] } | { kind: 'otherDay'; qdate: string }

const text = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value) : '')

const num = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '' || value === '-') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

const thousandth = (value: unknown): number | null => {
  const parsed = num(value)
  return parsed === null ? null : Math.round(parsed) / 1000
}

/** 'YYYY-MM-DD' 那天北京时间 HHMMSS 那一刻的毫秒 epoch；没有或认不得是 null。 */
export function sealTime(date: string, hhmmss: unknown): number | null {
  const value = num(hhmmss)
  if (value === null || value <= 0) return null
  const text = String(Math.trunc(value)).padStart(6, '0')
  if (text.length !== 6 || Number(text.slice(0, 2)) > 23 || Number(text.slice(2, 4)) > 59) return null
  return Date.parse(`${date}T${text.slice(0, 2)}:${text.slice(2, 4)}:${text.slice(4, 6)}Z`) - BEIJING
}

/** 6 位代码 → ref：按板块规则认交易所（沪 60x / 688、深 00x / 30x、北 920）；认不出是 null。 */
export function stockRef(code: string): string | null {
  const venue = ASHARE_VENUES.find((candidate) => boardOf(candidate, code))
  return venue ? refOf({ venue, code }) : null
}

/**
 * 上游的表里有、但不在品种目录里的证券：6 位数字、按板块规则认不出交易所的代码（沪市 B 股 900、深市 B 股 200、基金、可转债）。
 * 2026-11-11 真接口：盘口异动回了 900948（伊泰 B 股），龙虎榜日榜也有这类行。目录不收它们，所以这类行跳过并在来源里写明跳了哪些
 * （outsideNote），不让一行目录外的代码把整张表判成「格式不对」；不是 6 位数字的仍然是格式变了。
 */
export const outsideDirectory = (code: string): boolean => /^\d{6}$/.test(code) && stockRef(code) === null

/** 跳过的目录外代码 → 来源里 incomplete 的一句；没有跳过是 null。最多列 5 个代码。 */
export function outsideNote(codes: readonly string[]): string | null {
  const unique = [...new Set(codes)]
  if (unique.length === 0) return null
  const shown = unique.slice(0, 5).join(' ')
  return new Error(
    `跳过 ${codes.length} 行不在品种目录里的证券（B 股、基金、可转债等）：${shown}${unique.length > 5 ? ' 等' : ''}`,
  ).message
}

/** 「近 days 天 ct 次涨停」：stock-sdk 拼成 'days/ct' 字符串，这里拆成两列。 */
const stat = (value: unknown) => {
  const record = value && typeof value === 'object' ? (value as { days?: unknown; ct?: unknown }) : {}
  return { statDays: num(record.days), statCount: num(record.ct) }
}

/** 一行原始记录 → 标准列。字段照 stock-sdk parseZTPoolRow；跌停池的 days（连续跌停）、oc（开板次数）照 #447 调研笔记第 3 节。 */
function toRow(pool: PoolId, date: string, item: Record<string, unknown>): DatasetRow {
  const code = text(item.c)
  const symbol = stockRef(code)
  if (!symbol)
    throw new UpstreamError(`东方财富 ${ENDPOINTS[pool].path} 有认不出的代码 ${code}，接口可能变了`, 'format_changed')
  const common: DatasetRow = {
    symbol,
    name: typeof item.n === 'string' ? item.n : '',
    price: thousandth(item.p),
    changePercent: num(item.zdp),
    amount: num(item.amount),
    floatMarketCap: num(item.ltsz),
    marketCap: num(item.tshare),
    turnoverRate: num(item.hs),
    industry: typeof item.hybk === 'string' && item.hybk !== '' ? item.hybk : null,
  }
  switch (pool) {
    case 'cn.limitUp':
      return {
        ...common,
        streak: num(item.lbc),
        firstSealedAt: sealTime(date, item.fbt),
        lastSealedAt: sealTime(date, item.lbt),
        sealAmount: num(item.fund),
        breaks: num(item.zbc),
        ...stat(item.zttj),
      }
    case 'cn.broken':
      return {
        ...common,
        limitPrice: thousandth(item.ztp),
        firstSealedAt: sealTime(date, item.fbt),
        breaks: num(item.zbc),
        amplitude: num(item.zf),
        speed: num(item.zs),
      }
    case 'cn.limitDown':
      return {
        ...common,
        streak: num(item.days),
        lastSealedAt: sealTime(date, item.lbt),
        sealAmount: num(item.fund),
        opens: num(item.oc),
      }
    case 'cn.prevLimitUp':
      return {
        ...common,
        limitPrice: thousandth(item.ztp),
        prevStreak: num(item.ylbc),
        prevSealedAt: sealTime(previousTradingDay(date, 'cn'), item.yfbt),
        amplitude: num(item.zf),
        speed: num(item.zs),
        ...stat(item.zttj),
      }
  }
}

/** 上游保留几个交易日的池子：最近一个交易日（qdate）往前数，2026-11-14 实测到第 14 个（单次实测，待核对）。 */
const RETENTION_TRADING_DAYS = 14

export function withinRetention(date: string, qdate: string): boolean {
  let oldest = `${qdate.slice(0, 4)}-${qdate.slice(4, 6)}-${qdate.slice(6, 8)}`
  for (let step = 0; step < RETENTION_TRADING_DAYS; step++) oldest = previousTradingDay(oldest, 'cn')
  return date >= oldest
}

/** 一个池子的响应 → 行，或者「上游回的是别的日子」。rc 不是 0、形状不对抛 UpstreamError（参与熔断）。 */
export function parsePool(pool: PoolId, date: string, payload: unknown): PoolResult {
  const { path } = ENDPOINTS[pool]
  const malformed = () => new UpstreamError(`东方财富 ${path} 的格式不对，接口可能变了`, 'format_changed')
  const body = payload as { rc?: unknown; data?: { qdate?: unknown; pool?: unknown } | null } | null
  if (!body || typeof body !== 'object') throw malformed()
  if (body.rc !== 0) throw new UpstreamError(`东方财富 ${path} 回了错误码 ${text(body.rc)}`)
  if (!body.data || typeof body.data !== 'object') throw malformed()
  const qdate = text(body.data.qdate)
  if (!Array.isArray(body.data.pool)) throw malformed()
  const day = date.replaceAll('-', '')
  if (qdate !== day && (day > qdate || (body.data.pool.length === 0 && !withinRetention(date, qdate))))
    return { kind: 'otherDay', qdate }
  return {
    kind: 'rows',
    rows: body.data.pool.map((item) => {
      if (!item || typeof item !== 'object') throw malformed()
      return toRow(pool, date, item as Record<string, unknown>)
    }),
  }
}

/** 一只票一行。 */
const bySymbol = (rows: readonly DatasetRow[]): Map<string, DatasetRow> =>
  new Map(rows.map((row) => [String(row.symbol), row]))
/** 池子里有重复行时一共问几遍：坏的那份约六次里一次，三遍都坏不到百分之一。 */
const REPEAT_ASKS = 3

/** 取不到的原因（#441）：文字一份，同时放在消息和原因里。source_unsupported 是上游本来就没有（涨跌分布只有当天，boards.ts）。 */
export class PoolUnavailableError extends WireError {
  constructor(
    code: 'not_ready' | 'non_trading_day' | 'source_unsupported' | 'preparing',
    text: string,
    progress?: { done: number; total: number | null },
  ) {
    super('source_error', text, { code, text, ...(progress ? { progress } : {}) })
  }
}

/**
 * 第一次要的数据正由后台取着，取完就有（#3124）：不是取坏了。progress 是取到第几个；界面照它写「首次准备中，已取 n/m」，隔几秒自己再问。
 * 上游不通、这一轮失败了不归这里，照旧报失败。
 */
export class PreparingError extends PoolUnavailableError {
  constructor(text: string, progress?: { done: number; total: number | null }) {
    super('preparing', text, progress)
  }
}

/**
 * 按交易日取的数据（涨停四池、涨停原因、龙虎榜）先核对日子：不写是最近一个有数据的交易日（今天是交易日且过了 09:25 是今天，
 * 否则是上一个交易日，周末、节假日打开也有数）；写了的还没到、09:25 之前的今天回 not_ready，
 * 不是交易日回 non_trading_day（不能说成「没有涨停」）。
 */
export function tradeDate(requested: string | undefined, at: number): string {
  const today = beijingDate(at)
  const local = new Date(at + BEIJING)
  const opened = local.getUTCHours() * 60 + local.getUTCMinutes() >= POOLS_OPEN
  const date = requested ?? (isTradingDay(today, 'cn') && opened ? today : previousTradingDay(today, 'cn'))
  if (date > today) throw new PoolUnavailableError('not_ready', `${date} 还没到，没有这一天的数据`)
  if (!isTradingDay(date, 'cn')) throw new PoolUnavailableError('non_trading_day', `${date} 不是交易日`)
  if (date === today && !opened)
    throw new PoolUnavailableError('not_ready', '09:25 集合竞价出结果之前，当天的池子还没有数据')
  return date
}

/** 那天 15:00（北京时间）的毫秒 epoch。 */
export const closeOf = (date: string): number => Date.parse(`${date}T00:00:00Z`) - BEIJING + CLOSE * MINUTE

export type DerivedId = 'cn.ladder' | 'cn.sentiment'

export const isDerivedId = (id: string): id is DerivedId => id === 'cn.ladder' || id === 'cn.sentiment'

export type Pools = {
  /** 某个交易日（不写是北京时间今天）的一个池子。取不到抛带原因的 WireError 或 UpstreamError（由 index.ts 换成线上的原因）。 */
  query(pool: PoolId, date: string | undefined): Promise<DatasetTable>
  /** 由四池算出来的连板梯队与市场情绪（#631，算法在市场包 cn-pools-derived.ts）：四个池都取到才算，缺一个就报那个池的原因。 */
  derived(dataset: DerivedId, date: string | undefined): Promise<DatasetTable>
}

/** 存着的一张池子哪里不好：缺几只，或者有重复行（旧版本存下的）。好的没有。 */
export function poolLack({ source, rows }: DatasetTable): string | undefined {
  const kept = bySymbol(rows).size
  return source.incomplete ?? (kept < rows.length ? repeated(kept, rows.length) : undefined)
}

const repeated = (kept: number, total: number) => `${kept} of ${total} stocks, upstream repeated some rows`

/** 旧存档重取不到了：去掉重复照给，写明。重复一行就是少了一只，所以缺几只是知道的，缺哪几只不知道。 */
const withoutRepeats = (stored: DatasetTable): DatasetTable => ({
  ...stored,
  source: { ...stored.source, incomplete: poolLack(stored) },
  rows: [...bySymbol(stored.rows).values()],
})

export type PoolsOptions = {
  url?: string
  now?: () => number
  /** 每日存档（archive.ts）：定了的那天先读存档。不给就只存在内存里。 */
  archive?: Archive
  /** 情绪分另外五个维度要的全市场行情（market-input.ts）：有就算全六维与总分；不给、或那天没有，只有投机一维。 */
  market?: (date: string) => MarketInput
  /** 梯队每只票另带的题材、原因、分时小图（ladder-extras.ts）；不给就这三列空着。 */
  extras?: (date: string) => Promise<LadderExtras & { missing?: readonly string[] }>
}

export function createPools(provider: Provider, options: PoolsOptions = {}): Pools {
  const base = options.url ?? EASTMONEY_TOPIC_URL
  const now = options.now ?? Date.now
  const archive = options.archive ?? createArchive({ now })
  // 同一张池子（池 + 交易日）在服务里共用（#1801）：2026-11-12 真上游下开「综合看盘」，状态条与情绪格的读数各自取 cn.sentiment，
  // 一开就是约 12 次、每次 4 个池子，push2ex 的请求口串行（至少隔 1.2 秒），排了约 50 个请求；连板梯队、炸板、跌停排在后面，96 秒还没轮到。
  // 共用多久 = 这几个数据集的刷新间隔，从发请求算起：同一轮刷新里各格共用一次；格子在上一轮回来后再过一个间隔才重取，那时一定过期，所以每轮仍重取一次。
  // 定了的往日先读存档（archive.through），缓存只挡没定的当天与第一次存档。
  const shared = createTableCache(now)
  const pools: Pools = {
    async derived(dataset, requested) {
      const date = tradeDate(requested, now())
      const [limitUp, broken, limitDown, prevLimitUp] = await Promise.all(
        (['cn.limitUp', 'cn.broken', 'cn.limitDown', 'cn.prevLimitUp'] as const).map((pool) => pools.query(pool, date)),
      )
      const input: CnPools = {
        limitUp: limitUp.rows,
        broken: broken.rows,
        limitDown: limitDown.rows,
        prevLimitUp: prevLimitUp.rows,
      }
      const tables = [limitUp, broken, limitDown, prevLimitUp]
      const lacks = tables.flatMap(({ dataset: pool, source }) =>
        source.incomplete ? [`${pool}: ${source.incomplete}`] : [],
      )
      const unknown = unknownStreaks(input)
      if (unknown > 0)
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 服务写进来源里的原因，同 poolLack
        lacks.push(`有 ${unknown} 只涨停的连板数上游没给，没算进晋级率和最高板`)
      const lacking = (more: readonly string[]) => {
        const notes = [...lacks, ...more]
        return notes.length > 0 ? { incomplete: notes.join('; ') } : {}
      }
      const base = {
        dataset,
        asOf: Math.min(...tables.map((table) => table.asOf)),
        availableAt: Math.max(...tables.map((table) => table.availableAt)),
      }
      if (dataset === 'cn.ladder') {
        const extras = await options.extras?.(date)
        const missing = extras?.missing ?? []
        return {
          ...base,
          source: {
            provider: 'eastmoney',
            fallback: false,
            ...lacking(missing.length > 0 ? [`Not loaded yet: ${missing.join(', ')}`] : []),
          },
          rows: cnLadderRows(input, extras),
        }
      }
      // 另外五个维度要当天的全市场行情：没有就照实写在来源里，行里那几列与总分是空。
      const market = options.market?.(date)
      const ready = market && 'market' in market ? market.market : undefined
      const missing = market && 'missing' in market ? market.missing : null
      return {
        ...base,
        source: { provider: 'eastmoney', fallback: false, ...lacking(missing ? [missing] : []) },
        rows: [cnSentimentRow(date, input, { market: ready })],
      }
    },
    // 不把调用方的取消传给上游：几格共用一次请求，一格关了不能让别的格跟着失败（table-cache.ts）；上游请求本身有超时（http.ts）。
    async query(pool, requested) {
      const date = tradeDate(requested, now())
      return archive.through(
        pool,
        date,
        () => shared(`${pool}/${date}`, POOLS_REFRESH_SECONDS * 1000, () => fetchPool(pool, date)),
        (table) => poolLack(table) === undefined,
        withoutRepeats,
      )
    },
  }

  async function fetchPool(pool: PoolId, date: string): Promise<DatasetTable> {
    const at = now()
    const query = new URLSearchParams({
      ut: EM_PUSH_TOKEN,
      dpt: 'wz.ztzt',
      Pageindex: '0',
      pagesize: '10000',
      sort: ENDPOINTS[pool].sort,
      date: date.replaceAll('-', ''),
    })
    const ask = () =>
      provider.request(
        `${base}${ENDPOINTS[pool].path}?${query.toString()}`,
        (body) => parsePool(pool, date, decodeJson(body)),
        { headers: { Referer: 'https://quote.eastmoney.com/' } },
      )
    let result = await ask()
    if (result.kind === 'otherDay')
      throw new PoolUnavailableError(
        'non_trading_day',
        `东方财富没有 ${date} 的数据（回的是 ${result.qdate} 的，可能超出上游保留的约 30 天）`,
      )
    // 上游偶尔回一份坏的：总行数对，里面几只各写了两遍、另外几只不见了（2026-12-26 实测 12-21 的涨停池，六次里一次是 86 行只有 80 只）。
    // 光去掉重复就悄悄少了票，所以再问、并起来；问过 REPEAT_ASKS 遍还不齐，有几只算几只，写明缺几只。
    const total = result.rows.length
    const rows = bySymbol(result.rows)
    for (let asked = 1; rows.size < total && asked < REPEAT_ASKS; asked++) {
      result = await ask()
      if (result.kind === 'rows') for (const [symbol, row] of bySymbol(result.rows)) rows.set(symbol, row)
    }
    // 收盘后（或者往日）的池子描述的是那天 15:00；盘中描述的是此刻。拿得到的时刻同上：收盘时就有了，复盘时不早于它。
    const asOf = Math.min(at, closeOf(date))
    return {
      dataset: pool,
      asOf,
      availableAt: asOf,
      source: {
        provider: 'eastmoney',
        fallback: false,
        ...(rows.size < total ? { incomplete: repeated(rows.size, total) } : {}),
      },
      rows: [...rows.values()],
    }
  }
  return pools
}
