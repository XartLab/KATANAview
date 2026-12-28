// SPDX-License-Identifier: AGPL-3.0-only
// 「分钟信号」件的纯计算（#3043）：手填代码、回放原表 → 件的样子、依据各段、读数写法、CSV 是整张原表、参数与区间。
import { minuteReplayRows } from '@katanaview/market/cn-minute-rows'
import type { MinuteDay } from '@katanaview/market/cn-minute-features'
import { describe, expect, it } from 'vite-plus/test'
import {
  basisParts,
  coverageTally,
  defaultReplayParams,
  earliestOf,
  parseCodes,
  rangeProblem,
  readingText,
  replayCsv,
  replayOf,
  replayParamsOf,
  todayOf,
  tradingDaysBack,
} from './minute-signals-model'

const AFTER_CLOSE = Date.parse('2026-12-22T16:00:00+08:00')

const day = (symbol: string, date: string, closes: number[]): MinuteDay => ({
  symbol,
  date,
  prevClose: 10,
  limitUp: 11,
  limitDown: 9,
  bars: closes.map((close, index) => ({
    clock: `09:${String(31 + index).padStart(2, '0')}`,
    open: close,
    high: close,
    low: close,
    close,
    volume: 100,
    amount: close * 100,
  })),
})

const params = { feature: 'pctVsPrevClose', op: 'crossUp', threshold: 2 } as const
const rows = minuteReplayRows(
  { ...params, symbols: ['600001.XSHG', '600002.XSHG'], start: '2026-12-18', end: '2026-12-22' },
  [
    { symbol: '600001.XSHG', name: '甲', days: [day('600001.XSHG', '2026-12-22', [10, 10.1, 10.3, 10.1, 10.25])] },
    { symbol: '600002.XSHG', name: '乙', days: [day('600002.XSHG', '2026-12-21', [10, 10.05])] },
  ],
  AFTER_CLOSE,
)

describe('回放的原表 → 件', () => {
  const view = replayOf(rows, { ...defaultReplayParams('2026-12-22'), ...params })

  it('触发按时间排，读数与前一根是表里的写法（比例是百分数）', () => {
    expect(view.triggers.map((one) => [one.symbol, one.clock, one.value, one.prev])).toEqual([
      ['600001.XSHG', '09:33', (10.3 * (1 / 10) - 1) * 100, (10.1 * (1 / 10) - 1) * 100],
      ['600001.XSHG', '09:35', (10.25 * (1 / 10) - 1) * 100, (10.1 * (1 / 10) - 1) * 100],
    ])
  })

  it('覆盖按标的 × 日：区间里三个交易日，够不到的写超出回看范围、能回看的范围里没有柱写停牌', () => {
    expect(view.dates).toEqual(['2026-12-18', '2026-12-21', '2026-12-22'])
    expect(view.days.filter((one) => one.symbol === '600002.XSHG').map((one) => one.status)).toEqual([
      'outOfRange',
      'ok',
      'suspended',
    ])
    expect(coverageTally(view)).toMatchObject({ total: 6, ok: 2, outOfRange: 3, missingDays: 1 })
    expect(view.symbols.map((one) => [one.symbol, one.reason])).toEqual([
      ['600001.XSHG', null],
      ['600002.XSHG', 'notMet'],
    ])
    expect(earliestOf(view.symbols)).toBe('2026-12-21')
  })

  it('CSV 是整张原表（三种行都在，列是数据集的列），带逗号的格加引号', () => {
    const csv = replayCsv(rows)
    const lines = csv.trimEnd().split('\r\n')
    expect(lines[0].split(',').slice(0, 4)).toEqual(['kind', 'symbol', 'name', 'date'])
    expect(lines).toHaveLength(rows.length + 1)
    expect(replayCsv([{ kind: 'symbol', symbol: '600001.XSHG', name: '甲,乙"丙' }])).toContain('"甲,乙""丙"')
  })
})

describe('手填代码', () => {
  it('认六位数、带场所的、sh / sz / bj 前缀的；按首位分场所；去重；认不出的单列', () => {
    expect(parseCodes('600519 000001.xshe, sh688981，sz300750 920999 600519 abc 123')).toEqual({
      symbols: ['600519.XSHG', '000001.XSHE', '688981.XSHG', '300750.XSHE', '920999.BJSE'],
      bad: ['abc', '123'],
      dropped: 0,
    })
  })

  it('最多 200 只，多的写在 dropped', () => {
    const codes = Array.from({ length: 205 }, (_, index) => String(600000 + index)).join(' ')
    expect(parseCodes(codes)).toMatchObject({ dropped: 5 })
    expect(parseCodes(codes).symbols).toHaveLength(200)
  })
})

describe('依据与读数', () => {
  it('上穿写前一根 ≤ 阈值 < 这一根；比较类写这一根与阈值', () => {
    expect(basisParts('crossUp', 2, 3, 1)).toEqual({ kind: 'cross', prev: 1, threshold: 2, value: 3, sign: ['≤', '<'] })
    expect(basisParts('crossDown', 0, -1, 1)).toMatchObject({ sign: ['≥', '>'] })
    expect(basisParts('gte', 3, 4.2, 1)).toEqual({ kind: 'compare', value: 4.2, threshold: 3, sign: '≥', prev: 1 })
  })

  it('比例带正负号与 %，放量比带 ×，价两位小数，没有写 —', () => {
    expect(readingText('pctVsPrevClose', 2.345)).toBe('+2.35%')
    expect(readingText('dayHighDist', -0.5)).toBe('−0.50%')
    expect(readingText('volRatio1', 3)).toBe('3.00×')
    expect(readingText('vwap', 10.5)).toBe('10.50')
    expect(readingText('price', null)).toBe('—')
  })
})

describe('参数与区间', () => {
  it('默认是放量比 ≥ 3 倍、自选、最近 5 个交易日；存的参数坏了用默认', () => {
    expect(defaultReplayParams('2026-12-22')).toEqual({
      feature: 'volRatio1',
      op: 'gte',
      threshold: 3,
      universe: 'watchlist',
      codes: '',
      start: '2026-12-16',
      end: '2026-12-22',
    })
    expect(replayParamsOf({ feature: 'nope', op: 'crossUp', start: '12/01' }, '2026-12-22')).toMatchObject({
      feature: 'volRatio1',
      op: 'crossUp',
      start: '2026-12-16',
    })
  })

  it('往前数交易日跳过周末；区间起不晚于止、不超过 60 天', () => {
    expect(tradingDaysBack('2026-12-22', 3)).toBe('2026-12-18')
    expect(rangeProblem('2026-12-22', '2026-12-21')).toBe('order')
    expect(rangeProblem('2026-10-01', '2026-12-22')).toBe('tooLong')
    expect(rangeProblem('2026-11-01', '2026-12-22')).toBeNull()
  })
})

describe('今天页的状态（#3046 评审：刷新失败后留着旧数据要标停更）', () => {
  const rows = [{ symbol: '600001.XSHG', date: '2026-12-22', time: 1, clock: '09:31', price: 10, prevClose: 10 }]
  it('取到了是 ready；定时重取失败、表还是上一次的：带上停在哪一刻与原因', () => {
    expect(todayOf({ rows })).toMatchObject({ status: 'ready', stale: null })
    const reason = { id: 'x', message: '腾讯分时回了空响应' }
    expect(todayOf({ rows, stale: { at: 5, reason } })).toMatchObject({ status: 'ready', stale: { at: 5, reason } })
  })
  it('还没到是 loading；取不到是 error 带原因', () => {
    expect(todayOf(undefined)).toMatchObject({ status: 'loading', day: null })
    expect(todayOf({ unavailable: { id: 'y', message: '没有连接' } })).toMatchObject({ status: 'error', day: null })
  })
})
