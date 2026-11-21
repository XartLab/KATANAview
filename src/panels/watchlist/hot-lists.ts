// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import type { MessageDescriptor } from '@lingui/core'
import { boardOf, flagsOf } from '@katanaview/market/rules'
import { type Instrument, type Quote24h } from '@katanaview/market/instruments'

// 热门榜的纯逻辑（#464，照 TradingView 自选表的「热门榜」对话框，#305 ②，2026-10-15 读）：有哪些榜、各自要哪些数据、怎么筛怎么排，
// 以及把 A 股数据集（cn.snapshot、cn.limitUp）和加密品种目录的行换成同一种行。界面和取数在别的文件。
// 缺数据不补：榜单要的列整张表里一个都没有，就写缺什么，不拿 0 或别的口径顶上。

export type HotMarket = 'cn' | 'crypto'
export const HOT_MARKETS: readonly (readonly [HotMarket, MessageDescriptor])[] = [
  ['cn', msg`A 股`],
  ['crypto', msg`加密货币`],
]
/** A 股的交易所药丸。 */
export const CN_VENUE_PILLS: readonly (readonly [string, MessageDescriptor])[] = [
  ['XSHG', msg`沪`],
  ['XSHE', msg`深`],
  ['BJSE', msg`北`],
]

export type HotListId =
  | 'volume'
  | 'gain'
  | 'lose'
  | 'intradayGain'
  | 'intradayLose'
  | 'gapUp'
  | 'gapDown'
  | 'turnover'
  | 'limitUp'

/** 一行要用到的数值列；没有的是 null。 */
export type HotField =
  | 'last'
  | 'changePercent'
  | 'amount'
  | 'volume'
  | 'turnoverRate'
  | 'open'
  | 'prevClose'
  | 'streak'
  | 'firstSealedAt'

export type HotRow = {
  ref: string
  code: string
  name: string
  venue: string | null
  board?: Instrument['board']
  flags?: Instrument['flags']
} & Record<HotField, number | null>

/** 榜单最后一列写什么：percent 带正负号（涨跌），rate 是不带号的百分数（换手率）。 */
export type HotMetric = { label: MessageDescriptor; kind: 'amount' | 'percent' | 'rate' | 'streak'; value: number }

type Def = {
  id: HotListId
  name: MessageDescriptor
  markets: readonly HotMarket[]
  /** 要的数据集；没写是各市场的主数据（A 股 cn.snapshot、加密是品种目录）。 */
  dataset?: string
  /** 每一项是「几个列里有一个就行」；整张表某一项里的列全是 null，这个榜就算不了。 */
  needs: readonly (readonly HotField[])[]
}

export const HOT_LISTS: readonly Def[] = [
  { id: 'volume', name: msg`成交量排行`, markets: ['cn', 'crypto'], needs: [['volume', 'amount']] },
  { id: 'gain', name: msg`涨幅榜`, markets: ['cn', 'crypto'], needs: [['changePercent']] },
  { id: 'lose', name: msg`跌幅榜`, markets: ['cn', 'crypto'], needs: [['changePercent']] },
  { id: 'intradayGain', name: msg`日内涨幅榜`, markets: ['cn', 'crypto'], needs: [['open'], ['last']] },
  { id: 'intradayLose', name: msg`日内跌幅榜`, markets: ['cn', 'crypto'], needs: [['open'], ['last']] },
  { id: 'gapUp', name: msg`跳空上涨榜`, markets: ['cn', 'crypto'], needs: [['open'], ['prevClose']] },
  { id: 'gapDown', name: msg`跳空下跌榜`, markets: ['cn', 'crypto'], needs: [['open'], ['prevClose']] },
  { id: 'turnover', name: msg`换手榜`, markets: ['cn'], needs: [['turnoverRate']] },
  {
    id: 'limitUp',
    name: msg`涨停榜`,
    markets: ['cn'],
    dataset: 'cn.limitUp',
    needs: [['streak', 'firstSealedAt', 'changePercent']],
  },
]

export const hotListsOf = (market: HotMarket): Def[] => HOT_LISTS.filter((list) => list.markets.includes(market))
export const hotListById = (id: string): Def | undefined => HOT_LISTS.find((list) => list.id === id)

/** 这个榜取哪个数据集；加密不走数据集（null）。 */
export function datasetOf(market: HotMarket, list: HotListId): string | null {
  if (market === 'crypto') return null
  return hotListById(list)?.dataset ?? 'cn.snapshot'
}

const FIELD_NAME: Record<HotField, MessageDescriptor> = {
  last: msg`最新价`,
  changePercent: msg`涨跌幅`,
  amount: msg`成交额`,
  volume: msg`成交量`,
  turnoverRate: msg`换手率`,
  open: msg`开盘价`,
  prevClose: msg`昨收价`,
  streak: msg`连板数`,
  firstSealedAt: msg`首次封板时间`,
}

/** 面板里选了哪个榜：存在两个文本设置里（hot：'市场:榜单'，hotVenues：逗号隔开的交易所，空是全部）。 */
export type HotSelection = { market: HotMarket; list: HotListId; venues: string[] }

export const encodeHot = (selection: Pick<HotSelection, 'market' | 'list'>): string =>
  `${selection.market}:${selection.list}`

/** 认不得的（旧存档、手改的）当没有选。榜单不属于这个市场也不认。 */
export function parseHot(hot: unknown, venues: unknown): HotSelection | null {
  if (typeof hot !== 'string') return null
  const [market, list] = hot.split(':')
  const def = hotListById(list ?? '')
  if (!def || !HOT_MARKETS.some(([id]) => id === market) || !def.markets.includes(market as HotMarket)) return null
  const picked = typeof venues === 'string' ? venues.split(',').filter(Boolean) : []
  return { market: market as HotMarket, list: def.id, venues: picked }
}

const pct = (a: number, b: number): number | null => (b > 0 ? ((a - b) / b) * 100 : null)

/** 一行在一个榜里的样子：排序用的键（小的在前）、最后一列写什么（null 是这行没有这一列，显示「—」）、算不算上榜。 */
type Entry = { keys: number[]; metric: HotMetric | null; keep: boolean }

const amountMetric = (label: MessageDescriptor, value: number | null): HotMetric | null =>
  value === null ? null : { label, kind: 'amount', value }
const percentMetric = (
  label: MessageDescriptor,
  value: number | null,
  kind: 'percent' | 'rate' = 'percent',
): HotMetric | null => (value === null ? null : { label, kind, value })

/** 算一行在榜里的位置；缺榜单要的值的行不上榜（null）。 */
function entryOf(list: HotListId, row: HotRow, bySize: 'volume' | 'amount'): Entry | null {
  const { open, last, prevClose, changePercent } = row
  switch (list) {
    case 'volume': {
      const value = row[bySize]
      return value === null
        ? null
        : { keys: [-value], metric: amountMetric(bySize === 'volume' ? msg`成交量` : msg`成交额`, value), keep: true }
    }
    case 'gain':
      return changePercent === null
        ? null
        : { keys: [-changePercent], metric: amountMetric(msg`成交额`, row.amount), keep: changePercent > 0 }
    case 'lose':
      return changePercent === null
        ? null
        : { keys: [changePercent], metric: amountMetric(msg`成交额`, row.amount), keep: changePercent < 0 }
    case 'intradayGain':
    case 'intradayLose': {
      const value = open !== null && last !== null ? pct(last, open) : null
      if (value === null) return null
      const up = list === 'intradayGain'
      return {
        keys: [up ? -value : value],
        metric: percentMetric(msg`日内涨跌`, value),
        keep: up ? value > 0 : value < 0,
      }
    }
    case 'gapUp':
    case 'gapDown': {
      const value = open !== null && prevClose !== null ? pct(open, prevClose) : null
      if (value === null) return null
      const up = list === 'gapUp'
      return { keys: [up ? -value : value], metric: percentMetric(msg`跳空`, value), keep: up ? value > 0 : value < 0 }
    }
    case 'turnover':
      return row.turnoverRate === null
        ? null
        : {
            keys: [-row.turnoverRate],
            metric: percentMetric(msg`换手率`, row.turnoverRate, 'rate'),
            keep: row.turnoverRate > 0,
          }
    case 'limitUp':
      // 连板高的在前；一样的封板早的在前，没有封板时间的排最后。
      return {
        keys: [-(row.streak ?? 1), row.firstSealedAt ?? Number.POSITIVE_INFINITY],
        metric: { label: msg`连板`, kind: 'streak', value: row.streak ?? 1 },
        keep: true,
      }
  }
}

export type HotRanked = { row: HotRow; metric: HotMetric | null }
export type HotResult = { rows: HotRanked[]; missing: string | null }

const compareKeys = (a: readonly number[], b: readonly number[]): number => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1
  return 0
}

/** 一个榜最多列几行。 */
export const HOT_LIMIT = 100

/**
 * 筛交易所（venues 空是全部）、算榜单的值、按榜单的顺序排、取前 HOT_LIMIT 行。
 * 榜单要的列整张表都没有时 missing 写缺的是什么（rows 是空的）；有这一列、但筛完没有符合的行，是空榜，不是缺数据。
 * 值一样的保持进来的顺序，所以同样的输入总是同样的榜。
 */
export function rankHot(
  list: HotListId,
  rows: readonly HotRow[],
  options: { venues?: readonly string[]; limit?: number } = {},
): HotResult {
  const def = hotListById(list)
  if (!def) return { rows: [], missing: t`不认识的榜单：${list}` }
  const absent = def.needs.find((group) => rows.every((row) => group.every((field) => row[field] === null)))
  if (absent && rows.length > 0) {
    const name = i18n._(def.name)
    const fields = absent.map((field) => i18n._(FIELD_NAME[field])).join(t`或`)
    return { rows: [], missing: t`「${name}」要用${fields}，这个数据源没给。` }
  }
  const venues = options.venues ?? []
  // 成交量排行：有成交量按成交量，整张表都没有（加密只给成交额）就按成交额。
  const bySize = rows.some((row) => row.volume !== null) ? 'volume' : 'amount'
  const ranked = rows
    .filter((row) => venues.length === 0 || (row.venue !== null && venues.includes(row.venue)))
    .flatMap((row, index) => {
      const entry = entryOf(list, row, bySize)
      return entry?.keep ? [{ row, entry, index }] : []
    })
    .sort((a, b) => compareKeys(a.entry.keys, b.entry.keys) || a.index - b.index)
  return {
    rows: ranked.slice(0, options.limit ?? HOT_LIMIT).map(({ row, entry }) => ({ row, metric: entry.metric })),
    missing: null,
  }
}

// ---- 数据集 / 品种目录的行 → HotRow ----

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const venueOfRef = (ref: string): string | null => ref.slice(ref.lastIndexOf('.') + 1) || null
const codeOfRef = (ref: string): string => ref.slice(0, ref.lastIndexOf('.'))
const BOARDS = new Set(['main', 'chinext', 'star', 'bse'])

/** 名字前缀认风险警示（ST、*ST），板块优先用数据集给的，没有按代码段认。 */
const labels = (name: string, venue: string | null, code: string, board: string) => ({
  board: BOARDS.has(board) ? (board as Instrument['board']) : (boardOf(venue ?? '', code) ?? undefined),
  flags: flagsOf(name),
})

const blank = (): Record<HotField, number | null> => ({
  last: null,
  changePercent: null,
  amount: null,
  volume: null,
  turnoverRate: null,
  open: null,
  prevClose: null,
  streak: null,
  firstSealedAt: null,
})

/** cn.snapshot 的行（元、股、%）。快照里没有开盘价与昨收，日内、跳空榜在 rankHot 里会写缺什么。 */
export function rowsFromSnapshot(rows: readonly Record<string, unknown>[]): HotRow[] {
  return rows.flatMap((row) => {
    const ref = text(row.symbol)
    if (!ref) return []
    const board = text(row.board)
    return [
      {
        ...blank(),
        ref,
        code: codeOfRef(ref),
        name: text(row.name) || ref,
        venue: venueOfRef(ref),
        ...labels(text(row.name), venueOfRef(ref), codeOfRef(ref), board),
        last: num(row.last),
        changePercent: num(row.changePercent),
        amount: num(row.amount),
        volume: num(row.volume),
        turnoverRate: num(row.turnoverRate),
      },
    ]
  })
}

/** cn.limitUp 的行（东方财富 / 同花顺的涨停池）。 */
export function rowsFromLimitUp(rows: readonly Record<string, unknown>[]): HotRow[] {
  return rows.flatMap((row) => {
    const ref = text(row.symbol)
    if (!ref) return []
    return [
      {
        ...blank(),
        ref,
        code: codeOfRef(ref),
        name: text(row.name) || ref,
        venue: venueOfRef(ref),
        ...labels(text(row.name), venueOfRef(ref), codeOfRef(ref), ''),
        last: num(row.price),
        changePercent: num(row.changePercent),
        amount: num(row.amount),
        turnoverRate: num(row.turnoverRate),
        streak: num(row.streak),
        firstSealedAt: num(row.firstSealedAt),
      },
    ]
  })
}

/** 只比稳定币计价的（拿 BTC 计价的数字跟 USDT 比没有意义，跟品种搜索的资产排序一个口径）。 */
const STABLE = new Set(['USDT', 'USDC', 'FDUSD', 'USD', 'BUSD', 'TUSD', 'USDE', 'DAI'])

/** 加密：品种目录里有 24 小时行情的稳定币计价品种。数据源没给开盘价，只给昨收（有的话）。 */
export function rowsFromDirectory(
  instruments: readonly Instrument[],
  quotes: ReadonlyMap<string, Quote24h>,
  override: ReadonlyMap<string, Quote24h> = new Map(),
): HotRow[] {
  return instruments.flatMap((instrument) => {
    const quote = override.get(instrument.ref) ?? quotes.get(instrument.ref)
    if (!quote || instrument.category !== 'crypto' || !STABLE.has(instrument.quote ?? '')) return []
    return [
      {
        ...blank(),
        ref: instrument.ref,
        code: instrument.code,
        name: instrument.base ?? instrument.code,
        venue: instrument.venue,
        last: quote.last,
        changePercent: quote.changePercent,
        amount: quote.quoteVolume,
        prevClose: quote.prevClose ?? null,
      },
    ]
  })
}
