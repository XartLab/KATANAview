// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import type { Bar, Datafeed, Trade } from '@katanaview/chart'
import { tripExcursion, type InstrumentSpec, type Trip } from '@katanaview/ledger'
import { activateLocale } from '../../i18n/i18n'
import {
  basisText,
  cachedExcursionState,
  excursionCell,
  excursionItems,
  excursionLines,
  excursionPlain,
  excursionState,
  excursionTitle,
} from './trip-excursion-view'
import { TICK_PAGE } from '../kit/trade-window'
import { loadTripPrices, pickFrame, type TripPrices } from './trip-prices'
import { tripsColumns } from './trips-columns'
import { tripsColumnSpecs } from '../ledger-tables/journal-columns'
import type { TripRow } from './trips-view'

beforeAll(() => activateLocale('zh-CN'))

const T0 = Date.UTC(2026, 9, 8, 0, 0, 0)
const at = (minutes: number) => T0 + minutes * 60_000
const SPEC = { kind: 'linear', contractSize: '1' } as const

// 多头：10:00 买 2 @ 100，10 分钟后卖 2 @ 105。
const TRIP: Trip = {
  id: 'a|X.SIM|net|t:f1',
  accountId: 'a',
  instrument: 'X.SIM',
  leg: 'net',
  direction: 'long',
  status: 'closed',
  openTime: at(0),
  closeTime: at(10),
  holdMs: 10 * 60_000,
  maxQty: '2',
  avgEntry: '100',
  avgExit: '105',
  fillIds: ['f1', 'f2'],
  steps: [
    { fillId: 'f1', time: at(0), effect: 'open', qty: '2', price: '100', qtyAfter: '2' },
    { fillId: 'f2', time: at(10), effect: 'close', qty: '2', price: '105', qtyAfter: '0' },
  ],
  pnl: '10',
  pnlCurrency: 'USDT',
  fees: [],
  closedFees: [],
  residue: '0',
  carriedIn: '0',
  net: '10',
  notional: '200',
  notionalCurrency: 'USDT',
  flags: [],
}

const tick = (id: string, minutes: number, price: number): Trade => ({
  id,
  time: at(minutes),
  price,
  amount: 1,
  side: 'buy',
})
const bar = (minutes: number, high: number, low: number): Bar => ({
  time: at(minutes),
  open: low,
  high,
  low,
  close: high,
  volume: 1,
})

/** 手写的行情：给定的逐笔与 K 线，按请求的区间截。没给逐笔就没有 getTrades。 */
function feed(trades: Trade[] | null, bars: Bar[], calls: { trades: number; bars: number } = { trades: 0, bars: 0 }) {
  const out: Datafeed = {
    getBars: async ({ start = -Infinity, end = Infinity, limit }) => {
      calls.bars++
      return bars.filter((b) => b.time >= start && b.time <= end).slice(-limit)
    },
    subscribeBars: () => () => {},
  }
  if (trades)
    out.getTrades = async ({ start = -Infinity, end = Infinity, limit }) => {
      calls.trades++
      return trades.filter((t) => t.time >= start && t.time <= end).slice(-limit)
    }
  return out
}

const base = { ref: 'X.SIM', openTime: at(0), closeTime: at(10), now: at(60), signal: new AbortController().signal }

describe('取行情：逐笔优先', () => {
  const trades = [tick('1', 2, 97), tick('2', 5, 108), tick('3', 8, 104)]

  it('逐笔算出的数值与 tripExcursion 对同一批价位算的一致', async () => {
    const prices = await loadTripPrices({ ...base, feed: feed(trades, []), ticksReach: true })
    expect(prices.kind).toBe('ticks')
    const state = excursionState(TRIP, SPEC, prices)
    expect(state.kind).toBe('ready')
    if (state.kind !== 'ready') return
    // 手算：开仓成本 200；最低价 97 → 2 × (97 − 100) = −6；最高价 108 → +16
    expect(state.excursion).toMatchObject({ mae: '-6', mfe: '16', approximate: false })
    expect(state.excursion).toEqual(
      tripExcursion(
        TRIP,
        SPEC,
        trades.map((t) => ({ time: t.time, high: String(t.price), low: String(t.price) })),
      ),
    )
    expect(basisText(state)).toBe('按逐笔算')
    expect(excursionCell(state.excursion.mae, state.excursion.maePct, 'USDT')).toBe('−6.00 (−3.00%)')
  })

  it('逐笔一页装不下时翻页，同一毫秒被页尾截开的靠 id 去重，一笔不少', async () => {
    const many = Array.from({ length: TICK_PAGE + 10 }, (_, i) => ({
      ...tick(`t${i}`, 1, 100 + (i % 3)),
      time: at(1) + Math.floor(i / 50),
    }))
    const prices = await loadTripPrices({ ...base, feed: feed(many, []), ticksReach: true })
    expect(prices.kind === 'ticks' && prices.points.length).toBe(many.length)
  })

  it('开仓时已超出逐笔回溯范围：不碰逐笔，按 K 线，并标「按 K 线，偏宽」', async () => {
    const calls = { trades: 0, bars: 0 }
    const prices = await loadTripPrices({
      ...base,
      feed: feed(trades, [bar(0, 101, 98), bar(5, 109, 100)], calls),
      ticksReach: false,
    })
    expect(calls.trades).toBe(0)
    expect(prices.kind).toBe('bars')
    const state = excursionState(TRIP, SPEC, prices)
    if (state.kind !== 'ready') throw new Error('应当算出来')
    expect(state.excursion).toMatchObject({ mae: '-4', mfe: '18', approximate: true })
    expect(basisText(state)).toContain('按 K 线，偏宽')
  })

  it('没有逐笔接口、逐笔一笔都没有时，退到 K 线', async () => {
    const bars = [bar(0, 101, 98), bar(5, 109, 100)]
    expect((await loadTripPrices({ ...base, feed: feed(null, bars), ticksReach: true })).kind).toBe('bars')
    expect((await loadTripPrices({ ...base, feed: feed([], bars), ticksReach: true })).kind).toBe('bars')
  })
})

describe('拿不到行情：写「—」和原因，不拿成交价顶替', () => {
  it('K 线也没有（超出回溯范围）', async () => {
    const prices = await loadTripPrices({ ...base, feed: feed([], []), ticksReach: true })
    expect(prices).toEqual({ kind: 'none', reason: 'no-data' })
    const state = excursionState(TRIP, SPEC, prices)
    expect(state.kind).toBe('empty')
    if (state.kind === 'empty') {
      expect(state.text).toContain('超出回溯范围')
      expect(state.text).not.toMatch(/\d/)
    }
  })

  it('数据源的数据比开仓晚才开始：少了前半段，不算', async () => {
    const prices = await loadTripPrices({
      ...base,
      feed: feed(null, [bar(7, 109, 100), bar(8, 105, 101)]),
      ticksReach: false,
    })
    expect(prices).toEqual({ kind: 'none', reason: 'no-data' })
  })

  it('取行情出错：带原因，不当成没有数据', async () => {
    const broken: Datafeed = {
      getBars: async () => {
        throw new Error('超时')
      },
      subscribeBars: () => () => {},
    }
    const prices = await loadTripPrices({ ...base, feed: broken, ticksReach: false })
    expect(prices).toEqual({ kind: 'none', reason: 'failed', message: '超时' })
    expect(excursionState(TRIP, SPEC, prices)).toMatchObject({ kind: 'empty' })
  })

  it('没有行情源的文案', () => {
    const state = excursionState(TRIP, SPEC, { kind: 'none', reason: 'no-source' })
    expect(state).toMatchObject({ kind: 'empty' })
    if (state.kind === 'empty') expect(state.text).toContain('没有行情源')
  })

  it('没有合约规格算不了，也是空态', () => {
    expect(excursionState(TRIP, undefined, { kind: 'ticks', points: [] }).kind).toBe('empty')
  })
})

describe('周期', () => {
  it('pickFrame 选能装下的最细周期，装不下是 null', () => {
    expect(pickFrame(60 * 60_000, 400)).toBe('M1')
    expect(pickFrame(24 * 60 * 60_000, 400)).toBe('M5')
    expect(pickFrame(2000 * 24 * 60 * 60_000, 400)).toBeNull()
  })
})

describe('表格里的一格：金额一行、小字百分比', () => {
  const ticks = excursionState(TRIP, SPEC, { kind: 'ticks', points: [{ time: at(2), high: '97', low: '97' }] })
  const bars = excursionState(TRIP, SPEC, {
    kind: 'bars',
    frame: 'M1',
    points: [{ time: at(2), high: '108', low: '97', endTime: at(3) }],
  })

  it('逐笔：金额与百分比分开两行，百分比不带「偏宽」', () => {
    if (ticks.kind !== 'ready') throw new Error('应该算得出')
    // 两手 100 买、最低 97：浮亏 −6，占开仓成本 200 的 3%
    expect(excursionLines(ticks, 'mae')).toMatchObject({ amount: '−6.00', percent: '−3.00%' })
    expect(excursionLines(ticks, 'mfe').amount).toBe('+10.00')
    expect(excursionPlain(ticks, 'mae')).toBe('−6.00 (−3.00%)')
  })

  it('按 K 线算的：小字和复制出来的字后面标「偏宽」，悬停写数据来源', () => {
    if (bars.kind !== 'ready') throw new Error('应该算得出')
    expect(excursionLines(bars, 'mfe').percent).toMatch(/偏宽$/)
    expect(excursionPlain(bars, 'mfe')).toMatch(/偏宽$/)
    expect(excursionTitle(bars, 'mfe')).toContain('最大浮盈')
    expect(excursionTitle(bars, 'mfe')).toContain('偏宽')
  })

  it('取不到：复制是空，悬停和读屏名给原因', () => {
    const none = excursionState(TRIP, SPEC, { kind: 'none', reason: 'no-source' })
    expect(excursionPlain(none, 'mae')).toBe('')
    expect(excursionPlain({ kind: 'loading' }, 'mae')).toBe('')
    expect(excursionTitle(none, 'mae')).toContain('没有行情源')
    expect(excursionTitle({ kind: 'loading' }, 'mfe')).toContain('正在取行情')
  })

  it('同一份行情、同一笔只算一次（两列共用）', () => {
    const prices: TripPrices = { kind: 'ticks', points: [{ time: at(2), high: '97', low: '97' }] }
    const first = cachedExcursionState(TRIP, SPEC, prices)
    expect(cachedExcursionState(TRIP, SPEC, prices)).toBe(first)
    // 规格换了要重算
    expect(cachedExcursionState(TRIP, { ...SPEC, contractSize: '2' }, prices)).not.toBe(first)
  })

  it('单笔页概要：先最大浮盈后最大浮亏，取不到时写「—」和原因', () => {
    if (ticks.kind !== 'ready') throw new Error('应该算得出')
    const [mfe, mae] = excursionItems(ticks)
    expect([mfe.label, mae.label]).toEqual(['最大浮盈', '最大浮亏'])
    expect(mae.value).toBe('−6.00 (−3.00%)')
    expect(mae.note).toBe('按逐笔算')
    const empty = excursionItems(excursionState(TRIP, SPEC, { kind: 'none', reason: 'no-data' }))
    expect(empty.map((item) => item.value)).toEqual(['—', '—'])
    expect(empty[0].note).toContain('超出回溯范围')
  })
})

describe('交易表的最大浮盈 / 最大浮亏两列', () => {
  const row = { id: TRIP.id, instrument: TRIP.instrument } as TripRow
  const settled: TripPrices = {
    kind: 'ticks',
    points: [
      { time: at(2), high: '97', low: '97' },
      { time: at(5), high: '108', low: '108' },
    ],
  }
  const build = (peeked: boolean) =>
    tripsColumns({
      accountName: (id) => id,
      playbooks: [],
      tags: [],
      places: () => ({ price: 2, qty: 3 }),
      excursion: {
        trips: new Map([[TRIP.id, TRIP]]),
        specs: new Map([[TRIP.instrument, SPEC as unknown as InstrumentSpec]]),
        peek: (trip, spec) => (peeked ? cachedExcursionState(trip, spec, settled) : undefined),
      },
    })

  it('列配置里有这两列，先浮盈后浮亏，和表的列一一对应', () => {
    const ids = tripsColumnSpecs.map((spec) => spec.id)
    expect(ids.indexOf('trips-mfe')).toBeGreaterThan(-1)
    expect(ids.indexOf('trips-mfe')).toBeLessThan(ids.indexOf('trips-mae'))
    expect(build(false).map((column) => column.id)).toEqual(ids)
  })

  it('取到了：复制和排序用同一个数；没取到：复制是空、排在最后', () => {
    const [mfe, mae] = ['trips-mfe', 'trips-mae'].map((id) => build(true).find((column) => column.id === id)!)
    expect(mae.text(row)).toBe('−6.00 (−3.00%)')
    expect(mae.sort!(row)).toBe('-6')
    expect(mfe.sort!(row)).toBe('16')
    const pending = build(false).find((column) => column.id === 'trips-mae')!
    expect(pending.text(row)).toBe('')
    expect(pending.sort!(row)).toBeUndefined()
  })
})
