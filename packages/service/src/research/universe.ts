// SPDX-License-Identifier: AGPL-3.0-only
import { WireError } from '@katanaview/market/wire/protocol'
import { ASHARE_VENUES } from '../exchanges/ashare/symbols.ts'
import type { LoadedBars } from './scan-set.ts'
import type { ResearchSource, ScanAsset, ScanBar, ScanMember } from './market-data.ts'

// 品种集合怎么来、成员的 K 线怎么取（#2170）：涨停池与全市场两种范围，加股票与 ETF 两类，加「看哪个交易日」。
// - 全市场的股票：数据源有全市场日线存档就读存档（那天有行情的全部股票，本机一次读完）；没有存档的数据源（测试车道的模拟源）读品种目录。
//   存档还是空的（服务刚装、后台在回补）就直说，不退回去逐只问上游（五千多只、每只约 1.2 秒，一个多小时，day-bars.ts 头注释的实测）。
// - ETF：存档只存股票，所以走品种目录里 kind 为基金的品种，K 线逐只问数据源。成员带 asset（品种目录查出来的事实），取数时直接绕开股票存档。
// - 涨停池：数据集 cn.limitUp（那天的池子，上游只留约 30 天，更早的靠本机存档，ashare/archive.ts）；只有股票，选 ETF 直接拒绝。
// 取不到的日期写原因，不拿别的日子顶、不放样本。

export type UniverseRequest = { kind: 'limitUp' | 'all'; asset: ScanAsset; asOf: string | null }
export type UniverseReply =
  | { ok: true; members: ScanMember[]; asOf: string | null; note?: string }
  | { ok: false; error: string; message: string }

const text = (error: unknown) => (error instanceof Error ? error.message : String(error))

const DAY = 86_400_000
const BEIJING = 8 * 3_600_000
/** 数据集快照的时刻 → 北京时间的交易日（池表描述的是哪一天的池子）。 */
const beijingDate = (time: number) => new Date(time + BEIJING).toISOString().slice(0, 10)

export async function resolveUniverse(
  source: ResearchSource,
  request: UniverseRequest,
  signal: AbortSignal,
): Promise<UniverseReply> {
  const { kind, asset, asOf } = request
  if (kind === 'limitUp') {
    // 涨停池的数据集里只有股票（东方财富的涨停池是 A 股个股池）：选 ETF 没有对应集合，直接说清，不拿股票的池子当 ETF 的池子。
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 给人看的原因，随响应交给页面，不进界面的翻译
    if (asset === 'fund') return { ok: false, error: 'stock_only', message: '涨停池只有股票，没有 ETF（基金）' }
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 给人看的原因，随响应交给页面，不进界面的翻译
    if (!source.query) return { ok: false, error: 'no_query', message: '这个数据源不提供涨停池' }
    try {
      const table = await source.query('cn.limitUp', asOf ? { date: asOf } : {}, signal)
      const members = table.rows.flatMap((row): ScanMember[] =>
        typeof row.symbol === 'string'
          ? [{ symbol: row.symbol, name: typeof row.name === 'string' ? row.name : null, asset: 'stock' }]
          : [],
      )
      // 名单锁在池表快照自己的交易日：输入框留空时池表可能已经是今天，而日线存档还停在前一天。后面每一批都按这个日子取。
      return { ok: true, members, asOf: beijingDate(table.asOf) }
    } catch (error) {
      return { ok: false, error: error instanceof WireError ? error.code : 'query', message: text(error) }
    }
  }
  if (asset === 'stock' && source.dailyArchive) {
    const found = await source.dailyArchive.universe(asOf)
    return found.ok
      ? { ok: true, members: found.members.map((member) => ({ ...member, asset: 'stock' })), asOf: found.asOf }
      : { ok: false, error: found.error, message: found.message }
  }
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 给人看的原因，随响应交给页面，不进界面的翻译
  if (!source.directory) return { ok: false, error: 'no_directory', message: '这个数据源没有品种目录' }
  try {
    const { instruments } = await source.directory()
    const members = instruments
      .filter((item) => item.category === 'stocks' && (ASHARE_VENUES as readonly string[]).includes(item.venue))
      .filter((item) => (asset === 'fund' ? item.kind === 'fund' : item.kind === undefined || item.kind === 'stock'))
      .map((item) => ({ symbol: item.ref, name: item.name ?? null, asset }))
    return {
      ok: true,
      members,
      asOf,
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 给人看的原因，随响应交给页面，不进界面的翻译
      ...(asset === 'fund' && members.length === 0 ? { note: '品种目录里没有基金（ETF）' } : {}),
    }
  } catch (error) {
    return { ok: false, error: 'directory', message: text(error) }
  }
}

/**
 * 取一个成员的 K 线。
 * - 基金（ETF）：全市场日线存档只存股票，基金直接问数据源的 K 线，不被股票存档缺日挡住。
 * - 股票：日线且数据源有存档时先读存档（不复权、昨收与成交额都有）；存档里没有这只票（ETF、指数）退回数据源的 K 线；
 *   存档那天没有（no_day）或目标日的 K 线不可用（invalid_bar）是这一行取不到，不拿别的日子顶、也不改问数据源。
 * - 写了 asOf（交易日）只认日线：K 线取到那天为止，最后一根不是那天（停牌、没上市）就是取不到，写原因。
 */
export function loaderFor(
  source: ResearchSource,
  options: { interval: string; asOf: string | null; limit: number },
): (member: ScanMember, signal: AbortSignal) => Promise<LoadedBars> {
  const { interval, asOf, limit } = options
  return async (member, signal) => {
    if (interval === 'D' && source.dailyArchive && member.asset !== 'fund') {
      const found = await source.dailyArchive.bars(member.symbol, asOf, limit)
      if (found.ok) return { ok: true, bars: found.bars, prevClose: found.prevClose, gaps: found.gaps }
      if (found.error !== 'not_in_archive') return { ok: false, error: found.error, message: found.message }
    }
    const feed = source.feed
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 给人看的原因，随响应交给页面，不进界面的翻译
    if (!feed) return { ok: false, error: 'no_source', message: '这个数据源没有 K 线' }
    const bars = await feed.getBars({
      symbol: member.symbol,
      interval,
      limit,
      ...(asOf ? { end: Date.parse(`${asOf}T00:00:00Z`) + DAY - 1 } : {}),
      signal: AbortSignal.any([signal, AbortSignal.timeout(FETCH_TIMEOUT)]),
    })
    if (bars.length === 0) return { ok: false, error: 'no_bars' }
    if (asOf && beijingDate(bars[bars.length - 1]!.time) !== asOf)
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 给人看的原因，随响应交给页面，不进界面的翻译
      return { ok: false, error: 'no_bar_on_date', message: `${asOf} 这天没有这只票的日线（停牌或还没上市）` }
    const scanBars: ScanBar[] = bars.map((bar) => ({ ...bar, amount: null }))
    return { ok: true, bars: scanBars }
  }
}

/** 取一个成员的 K 线最多等多久（起步值，待定，测量票 #2391）：一个品种卡住不拖住整张表，超时的那行写原因。 */
export const FETCH_TIMEOUT = 15_000
