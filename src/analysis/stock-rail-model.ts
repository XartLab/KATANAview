// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import type { DatasetCell, DatasetRow } from '@katanaview/market/wire/dataset'
import { themesBySymbol } from '@katanaview/market/cn-themes'
import { changesOf, resolveTheme, type Source, type ThemeDay, type ThemeFocus } from './theme-focus'
import { beijingDate, minuteCloses } from './rps-card'

// 股票栏（#3124）的纯函数：一只票那天封板怎么样、因为什么涨停、同题材有谁、分时的点。取数在 panels/analysis/StockRail.tsx。

const textOf = (cell: DatasetCell | undefined): string => (typeof cell === 'string' ? cell : '')
const numberOf = (cell: DatasetCell | undefined): number | null =>
  typeof cell === 'number' && Number.isFinite(cell) ? cell : null
const rowIn = (source: Source | undefined, symbol: string): DatasetRow | undefined =>
  source?.status === 'ready' ? source.rows.find((row) => row.symbol === symbol) : undefined

/** 那天的状态：封住、炸板、跌停、昨天涨停今天没封住、都不在。 */
export type SealState = 'sealed' | 'broken' | 'limitDown' | 'missed' | 'none'

export type SealFacts = {
  state: SealState
  /** 封单金额（元）。 */
  sealAmount: number | null
  firstSealedAt: number | null
  /** 开板几次。 */
  opens: number | null
  /** 连几板；跌停时是连几个跌停。昨天涨停今天没封住的是昨天的板数。 */
  streak: number | null
  /** 断过板的「几天几板」；没断过、上游没给是 null。 */
  window: { days: number; boards: number } | null
}

const EMPTY = { sealAmount: null, firstSealedAt: null, opens: null, streak: null, window: null }

/** pools 的次序是涨停、炸板、跌停、昨日涨停（use-theme-focus.ts 的 POOLS）；有一张还没取到或没取到时不下结论，回那张表。 */
export function sealFacts(symbol: string, pools: readonly Source[]): SealFacts | { pending: Source } {
  const [up, broken, down, last] = pools
  const row = rowIn(up, symbol)
  if (row) {
    const days = numberOf(row.statDays)
    const boards = numberOf(row.statCount)
    return {
      state: 'sealed',
      sealAmount: numberOf(row.sealAmount),
      firstSealedAt: numberOf(row.firstSealedAt),
      opens: numberOf(row.breaks),
      streak: numberOf(row.streak),
      window: days !== null && boards !== null && days > boards ? { days, boards } : null,
    }
  }
  const opened = rowIn(broken, symbol)
  if (opened)
    return {
      ...EMPTY,
      state: 'broken',
      firstSealedAt: numberOf(opened.firstSealedAt),
      opens: numberOf(opened.breaks),
    }
  const fell = rowIn(down, symbol)
  if (fell)
    return {
      ...EMPTY,
      state: 'limitDown',
      sealAmount: numberOf(fell.sealAmount),
      opens: numberOf(fell.opens),
      streak: numberOf(fell.streak),
    }
  const pending = pools.find((pool) => pool.status !== 'ready')
  if (pending) return { pending }
  const before = rowIn(last, symbol)
  return before ? { ...EMPTY, state: 'missed', streak: numberOf(before.prevStreak) } : { ...EMPTY, state: 'none' }
}

/** 默认带出的那只票和为什么是它：几板、同样高的有几只、是在哪个题材里挑的（全市场是空串）。 */
export type DefaultStock = { symbol: string; streak: number; ties: number; theme: string }

/** 没点过票时股票栏放哪只：那天板数最高的，一样高取封得早的；选了题材先在它的票里找。一只涨停都没有是 null。 */
export function defaultStock(limitUp: Source | undefined, focus: ThemeFocus): DefaultStock | null {
  const rows = limitUp?.status === 'ready' ? limitUp.rows : []
  const mine = focus.status === 'ready' ? rows.filter((row) => focus.members.has(textOf(row.symbol))) : []
  const best = [...(mine.length > 0 ? mine : rows)].sort(
    (a, b) =>
      (numberOf(b.streak) ?? 0) - (numberOf(a.streak) ?? 0) ||
      (numberOf(a.firstSealedAt) ?? Infinity) - (numberOf(b.firstSealedAt) ?? Infinity),
  )[0]
  const symbol = textOf(best?.symbol)
  if (!best || !symbol) return null
  const streak = numberOf(best.streak) ?? 1
  const from = mine.length > 0 ? mine : rows
  return {
    symbol,
    streak,
    ties: from.filter((row) => (numberOf(row.streak) ?? 1) === streak).length,
    theme: mine.length > 0 && focus.status === 'ready' ? focus.name : '',
  }
}

/** 这只票的涨停原因：那天的，没有就是前一个交易日的（old 为真）。题材的认法同整屏，不另算。 */
export function reasonsOf(symbol: string, day: ThemeDay): { themes: readonly string[]; old: boolean } {
  const rows = (source: Source) => (source.status === 'ready' ? source.rows : [])
  const themes = themesBySymbol(rows(day.today), rows(day.previous)).get(symbol) ?? []
  return { themes, old: themes.length > 0 && !rows(day.today).some((row) => row.symbol === symbol) }
}

export type Peer = { symbol: string; name: string; change: number | null }
export type Peers = { theme: string; list: Peer[] } | null

/**
 * 同题材的其他票。整屏选中的题材里有这只票就用它；不然用这只票自己的题材里票最多的那个（一样多取写在前面的）。
 * 名单都出自 resolveTheme：选中的跟整屏亮着的是同一份；没选中的题材只按涨停原因认，不为它再去取成分。lists 是选中题材时取的成分表，名字与涨跌从里面补。
 */
export function peersOf(symbol: string, day: ThemeDay, lists: readonly Source[], focus: ThemeFocus): Peers {
  const none: Source = { status: 'failed', reason: '', absent: true }
  let best = focus.status === 'ready' && focus.members.has(symbol) ? focus : null
  if (!best)
    for (const theme of reasonsOf(symbol, day).themes) {
      const found = resolveTheme(theme, day, none, none)
      if (found.status === 'ready' && (!best || found.members.size > best.members.size)) best = found
    }
  if (!best) return null
  const extra = best.basis === 'board' || best.basis === 'tencent' ? lists : []
  const names = new Map<string, string>()
  const sources = [day.today, ...day.pools, day.previous, ...extra]
  for (const source of sources)
    if (source.status === 'ready')
      for (const row of source.rows) {
        const name = textOf(row.name)
        if (name && !names.has(textOf(row.symbol))) names.set(textOf(row.symbol), name)
      }
  const today = day.today.status === 'ready' ? day.today.rows : []
  const matching = extra.filter(
    (source) => source.status === 'ready' && source.asOf !== undefined && beijingDate(source.asOf) === day.day,
  )
  const changes = changesOf([...day.pools, ...matching], today)
  const list = [...best.members]
    .filter((member) => member !== symbol)
    .map((member): Peer => ({
      symbol: member,
      name: names.get(member) ?? member,
      change: changes.get(member) ?? null,
    }))
    .sort((a, b) => (b.change ?? -Infinity) - (a.change ?? -Infinity) || (a.symbol < b.symbol ? -1 : 1))
  return { theme: best.name, list }
}

/** 这只票当天的成交：在涨停、炸板、跌停、昨日涨停哪张表里就用哪张的；都不在是 null。换手是百分数。 */
export function tradeFacts(
  symbol: string,
  pools: readonly Source[],
): { industry: string | null; amount: number | null; turnover: number | null; float: number | null } | null {
  const row = pools.map((pool) => rowIn(pool, symbol)).find((item) => item !== undefined)
  return row
    ? {
        industry: textOf(row.industry) || null,
        amount: numberOf(row.amount),
        turnover: numberOf(row.turnoverRate),
        float: numberOf(row.floatMarketCap),
      }
    : null
}

/** 同行业里在这几张表里的票（当天涨停、炸板、跌停，昨天涨停）；认不出行业、没有别的是 null。 */
export function industryPeers(symbol: string, pools: readonly Source[]): Peers {
  const industry = tradeFacts(symbol, pools)?.industry
  if (!industry) return null
  const list = new Map<string, Peer>()
  for (const pool of pools)
    if (pool.status === 'ready')
      for (const row of pool.rows) {
        const code = textOf(row.symbol)
        if (code !== symbol && !list.has(code) && row.industry === industry)
          list.set(code, { symbol: code, name: textOf(row.name), change: numberOf(row.changePercent) })
      }
  if (list.size === 0) return null
  return {
    theme: industry,
    list: [...list.values()].sort((a, b) => (b.change ?? -Infinity) - (a.change ?? -Infinity)),
  }
}

/** 分时的一点：时刻「HH:MM」，值是相对昨收的涨跌（百分数）。 */
export type MinutePoint = { time: string; value: number | null }

/** cn.intraday 里一个品种那天的点；不是那一天的表回空（它只有最近一个交易日）。 */
export function intradayPoints(rows: readonly DatasetRow[], symbol: string, day: string): MinutePoint[] {
  return rows
    .filter((row) => row.symbol === symbol && typeof row.time === 'number' && beijingDate(row.time) === day)
    .map((row) => ({ time: textOf(row.clock), value: numberOf(row.changePercent) }))
}

/** 往日的分时：1 分钟 K 线里那一天的，优先按交易所昨收算涨跌；没有昨收回空，不拿开盘价顶。 */
export function barPoints(minutes: readonly Bar[], daily: readonly Bar[], day: string): MinutePoint[] {
  const { today, prevClose: base } = minuteCloses(minutes, daily, day)
  if (!base) return []
  return today.map(({ bar, time }) => ({
    time: new Date(time + 8 * 3_600_000).toISOString().slice(11, 16),
    value: (bar.close / base - 1) * 100,
  }))
}

/** 叠哪个指数：创业板、科创板跟各自的指数比，其余沪市跟上证、深市跟深证成指；北交所没有取它的指数，跟上证比。 */
export function indexFor(symbol: string): string {
  if (/^30\d{4}\.XSHE$/.test(symbol)) return '399006.XSHE'
  if (/^68\d{4}\.XSHG$/.test(symbol)) return '000688.XSHG'
  return symbol.endsWith('.XSHE') ? '399001.XSHE' : '000001.XSHG'
}

/** 是不是 A 股的一只股票：指数、基金、可转债点了不出股票栏（没有封单、首封可写）。 */
export const isStock = (symbol: string): boolean =>
  /^(60[0135]\d{3}|68[89]\d{3})\.XSHG$|^(00[0-3]\d{3}|30[0-2]\d{3})\.XSHE$|^(4[38]|8[378]|92)\d{4}\.BJSE$/.test(symbol)
