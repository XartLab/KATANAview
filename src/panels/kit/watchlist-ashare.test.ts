// SPDX-License-Identifier: AGPL-3.0-only
import { tickSizeOf } from '@katanaview/market/rules'
import { type Instrument } from '@katanaview/market/instruments'
import { describe, expect, it } from 'vite-plus/test'
import {
  boardsValue,
  encodeRanges,
  filterActive,
  filterRows,
  gapToLimitUp,
  groupRows,
  groupStats,
  parseBoards,
  parseRanges,
  rowBoard,
  sinceAdded,
  sortRows,
  watchRow,
  withAdded,
  type WatchRow,
} from './watchlist-model'
import type { Watchlist } from './watchlists'

// 自选的 A 股化（#2168）：板块与数值筛选、涨停价与距涨停、加入以来涨幅、分组统计。

const AT = Date.UTC(2026, 10, 20, 3)
const stock = (code: string, board: Instrument['board'], kind: Instrument['kind'] = 'stock'): Instrument => ({
  ref: `${code}.XSHE`,
  code,
  symbol: code,
  venue: 'XSHE',
  category: 'stocks',
  product: 'spot',
  base: code,
  quote: 'CNY',
  precision: 2,
  tickSize: 0.01,
  name: code,
  board: board ?? undefined,
  kind,
})
const row = (
  code: string,
  board: Instrument['board'],
  last: number,
  changePercent: number,
  extra: Partial<WatchRow> = {},
  prevClose?: number,
): WatchRow => ({
  ...watchRow(`${code}.XSHE`, stock(code, board), { last, changePercent, quoteVolume: 1, prevClose }, AT),
  ...extra,
})
const cn = (turnoverRate: number | null, volumeRatio: number | null) => ({
  cn: { turnoverRate, volumeRatio, marketCap: null, floatMarketCap: null, streak: null },
})
const all = { text: '', assetClass: 'all', venue: 'all', product: 'all' }

describe('自选的 A 股筛选', () => {
  const rows = [
    row('000001', 'main', 10, 1, cn(1, 0.9)),
    row('300001', 'chinext', 20, 5, cn(8, 2)),
    row('688001', 'star', 30, -2, cn(null, null)),
    { ...row('159001', undefined, 1, 0.1), kind: 'fund' as const },
  ]
  it('板块筛选：四个板块与 ETF（基金），认不出的没有板块', () => {
    expect(rows.map(rowBoard)).toEqual(['main', 'chinext', 'star', 'etf'])
    expect(filterRows(rows, { ...all, board: 'chinext' }).map((item) => item.code)).toEqual(['300001'])
    expect(filterRows(rows, { ...all, board: 'etf' }).map((item) => item.code)).toEqual(['159001'])
    expect(filterRows(rows, { ...all, board: 'all' })).toHaveLength(4)
  })
  it('板块多选（W10）：逗号隔开的几个板块都留下；认不出的丢掉，全认不出就是不限', () => {
    expect(filterRows(rows, { ...all, board: 'chinext,star' }).map((item) => item.code)).toEqual(['300001', '688001'])
    expect(filterRows(rows, { ...all, board: 'etf,main' }).map((item) => item.code)).toEqual(['000001', '159001'])
    expect(parseBoards('star,bogus,chinext,star')).toEqual(['chinext', 'star'])
    expect(parseBoards('bogus')).toEqual([])
    expect(filterActive({ ...all, board: 'bogus' })).toBe(false)
    expect(boardsValue(['star', 'main'])).toBe('main,star')
    expect(boardsValue([])).toBe('all')
  })
  it('数值范围筛选：涨幅、换手、量比；没有这一列数的行不算符合', () => {
    const turnover = parseRanges('turnover:5:')
    expect(filterRows(rows, { ...all, ranges: turnover }).map((item) => item.code)).toEqual(['300001'])
    const both = parseRanges('change:-3:3,volRatio::1')
    expect(filterRows(rows, { ...all, ranges: both }).map((item) => item.code)).toEqual(['000001'])
  })
  it('范围的存取：往返不变，坏段与不认识的列丢掉，全空不存', () => {
    const ranges = parseRanges('change:-3:5,turnover:5:,volRatio::x,bogus:1:2,change')
    expect(ranges).toEqual({ change: { min: -3, max: 5 }, turnover: { min: 5, max: null } })
    expect(encodeRanges(ranges)).toBe('change:-3:5,turnover:5:')
    expect(encodeRanges({})).toBe('')
    expect(parseRanges(undefined)).toEqual({})
  })
  it('开着任何一项筛选都算「筛选中」', () => {
    expect(filterActive(all)).toBe(false)
    expect(filterActive({ ...all, board: 'star' })).toBe(true)
    expect(filterActive({ ...all, ranges: { change: { min: 1, max: null } } })).toBe(true)
  })
  it('按 A 股列排序：没有值的排最后', () => {
    const sorted = sortRows(rows, { column: 'turnover', descending: true })
    expect(sorted.map((item) => item.code)).toEqual(['300001', '000001', '688001', '159001'])
  })
})

describe('涨停价、距涨停、加入以来', () => {
  it('行情有昨收时按规则表算涨跌停价；主板 10%、创业板 20%', () => {
    expect(row('000001', 'main', 10.5, 5, {}, 10).limit).toEqual({ up: 11, down: 9 })
    expect(row('300001', 'chinext', 10.5, 5, {}, 10).limit).toEqual({ up: 12, down: 8 })
  })
  it('规则表的其余各层：科创板 20%、北交所 30%、主板 ST 2026-07-06 前 5% 之后 10%、基金按 0.001 元取整', () => {
    const on = (instrument: Instrument, prevClose: number, at = AT) =>
      watchRow(instrument.ref, instrument, { last: prevClose, changePercent: 0, quoteVolume: 1, prevClose }, at).limit
    const at = (code: string, venue: string, extra: Partial<Instrument>): Instrument => ({
      ...stock(code, undefined),
      ref: `${code}.${venue}`,
      venue,
      ...extra,
    })
    expect(on(at('688001', 'XSHG', { board: 'star' }), 10)).toEqual({ up: 12, down: 8 })
    expect(on(at('920001', 'BJSE', { board: 'bse' }), 10)).toEqual({ up: 13, down: 7 })
    const st = at('600001', 'XSHG', { board: 'main', flags: ['st'] })
    expect(on(st, 10)).toEqual({ up: 11, down: 9 })
    expect(on(st, 10, Date.UTC(2026, 6, 3, 3))).toEqual({ up: 10.5, down: 9.5 })
    expect(on(at('300002', 'XSHE', { board: 'chinext', flags: ['st'] }), 10, Date.UTC(2026, 6, 3, 3))).toEqual({
      up: 12,
      down: 8,
    })
    // 510300 沪深300ETF 昨收 4.018：交易所给的是涨停 4.420、跌停 3.616（腾讯行情第 47、48 位，2026-11-23 读），规则表算出来一样。
    expect(on(at('510300', 'XSHG', { kind: 'fund', tickSize: 0.001, precision: 3 }), 4.018)).toEqual({
      up: 4.42,
      down: 3.616,
    })
  })
  it('行情带了交易所口径的涨跌停价就用它，不按规则表算（跟踪创业板指数的 ETF 是 ±20%，#2168 审查）', () => {
    // 159915 创业板ETF：昨收 2.230，交易所给的涨停 2.676、跌停 1.784（腾讯行情第 47、48 位，2026-11-23 读）；规则表的基金层是 10%。
    const etf = stock('159915', undefined, 'fund')
    const quote = { last: 2.295, changePercent: 2.9, quoteVolume: 1, prevClose: 2.23, limitUp: 2.676, limitDown: 1.784 }
    expect(watchRow(etf.ref, etf, quote, AT).limit).toEqual({ up: 2.676, down: 1.784 })
  })
  it('交易所说这只不设涨跌幅（新股上市头几天）就没有涨停价，不按规则表补', () => {
    const quote = { last: 30, changePercent: 200, quoteVolume: 1, prevClose: 10, limitUp: null, limitDown: null }
    expect(watchRow('000001.XSHE', stock('000001', 'main'), quote, AT).limit).toBeUndefined()
  })
  it('最小变动价位：规则表的类别层盖过目录里的（基金 0.001 元）；没有规则的交易所用目录里的。涨跌停价与封板判断都用它（#2168 审查）', () => {
    expect(tickSizeOf({ ...stock('510300', undefined, 'fund'), tickSize: 0.01 }, AT)).toBe(0.001)
    expect(tickSizeOf(stock('000001', 'main'), AT)).toBe(0.01)
    expect(tickSizeOf({ ...stock('BTCUSDT', undefined), venue: 'NOWHERE', tickSize: 0.1 }, AT)).toBe(0.1)
  })
  it('没有昨收或规则表不认识就没有涨停价，不猜', () => {
    expect(row('000001', 'main', 10.5, 5).limit).toBeUndefined()
    expect(
      watchRow('X.NOWHERE', undefined, { last: 1, changePercent: 0, quoteVolume: 0, prevClose: 1 }, AT).limit,
    ).toBeUndefined()
  })
  it('距涨停：现价到涨停价差的比例，封板是 0', () => {
    expect(gapToLimitUp(row('000001', 'main', 10.5, 5, {}, 10))).toBeCloseTo(((11 - 10.5) / 10.5) * 100)
    expect(gapToLimitUp(row('000001', 'main', 11, 10, {}, 10))).toBe(0)
    expect(gapToLimitUp(row('000001', 'main', 10.5, 5))).toBeNull()
  })
  it('加入以来涨幅：现价对加入时的价；旧条目没有就是 null', () => {
    const base = row('000001', 'main', 11, 1)
    const added = withAdded(base, { type: 'symbol', ref: base.ref, addedAt: 1, addedPrice: 10 })
    expect(added.addedAt).toBe(1)
    expect(sinceAdded(added)).toBeCloseTo(10)
    expect(sinceAdded(withAdded(base, { type: 'symbol', ref: base.ref }))).toBeNull()
  })
})

describe('分组统计', () => {
  const rows = [
    row('000001', 'main', 1, 5),
    row('000002', 'main', 1, -1),
    row('000003', 'main', 1, 3),
    row('000004', 'main', 1, 0),
    { ...row('000005', 'main', 1, 0), data: null },
  ]
  it('等权平均、中位数、上涨占比、最强、最弱只算有行情的品种', () => {
    const stats = groupStats(rows)
    expect(stats.count).toBe(4)
    expect(stats.avg).toBeCloseTo(1.75)
    expect(stats.median).toBeCloseTo(1.5)
    expect(stats.upShare).toBe(50)
    expect(stats.best).toEqual({ code: '000001', change: 5 })
    expect(stats.worst).toEqual({ code: '000002', change: -1 })
  })
  it('没有行情都是 null', () => {
    expect(groupStats([{ ...rows[0], data: null }])).toMatchObject({ count: 0, avg: null, best: null })
  })
  it('分组的统计不受筛选影响', () => {
    const list: Watchlist = {
      id: 'l',
      name: 'l',
      sort: null,
      items: rows.map((item) => ({ type: 'symbol', ref: item.ref })),
    }
    const [group] = groupRows(list, (ref) => rows.find((item) => item.ref === ref)!, { ...all, text: '000001' }, false)
    expect(group.rows).toHaveLength(1)
    expect(group.stats.count).toBe(4)
    expect(group.average).toBeCloseTo(1.75)
  })
})
