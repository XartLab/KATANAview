// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { D } from '@katanaview/ledger'
import {
  annualDaysOf,
  filterOf,
  formatAmount,
  formatDateTimeOrDash,
  formatDuration,
  formatPnl,
  formatRatio,
  performanceBars,
  pickStats,
  pnlClass,
} from './journal-view'

describe('设置 → 过滤', () => {
  it('缺省是全部时间、只看真实成交、没有别的过滤', () => {
    expect(filterOf({})).toEqual({
      period: 'all',
      from: '',
      to: '',
      account: '',
      source: '',
      instrument: '',
      playbook: '',
      fills: 'real',
    })
  })
  it('成交精度：默认只看真实成交；选「两种都算」才混算', () => {
    expect(filterOf({ fills: 'estimated' }).fills).toBe('estimated')
    expect(filterOf({ fills: 'all' }).fills).toBe('')
    expect(filterOf({ fills: 'nope' }).fills).toBe('real')
  })
  it('来源：认得的留着，不认得的当没过滤', () => {
    expect(filterOf({ source: 'replay' }).source).toBe('replay')
    expect(filterOf({ source: 'nope' }).source).toBe('')
  })
  it('认得合法的区间，不认得的退回全部', () => {
    expect(filterOf({ period: '7d', account: 'a1' }).period).toBe('7d')
    expect(filterOf({ period: 'week' }).period).toBe('all')
  })
  it('年化天数：默认 252，限制在 1..366', () => {
    expect(annualDaysOf({})).toBe(252)
    expect(annualDaysOf({ annualDays: 365 })).toBe(365)
    expect(annualDaysOf({ annualDays: 0 })).toBe(252)
    expect(annualDaysOf({ annualDays: 9999 })).toBe(366)
  })
})

describe('数字与时间的写法', () => {
  it('千分位、去掉末尾的零、负号用减号', () => {
    expect(formatAmount('1234567.5000')).toBe('1,234,567.5')
    expect(formatAmount('-3')).toBe('−3')
    expect(formatAmount(null)).toBe('—')
    expect(formatAmount('1.23456', 2)).toBe('1.23')
  })
  it('盈亏：正数带加号，零不带，颜色类对应', () => {
    expect(formatPnl('12.5')).toBe('+12.5')
    expect(formatPnl('-3')).toBe('−3')
    expect(formatPnl('0')).toBe('0')
    expect(pnlClass('12.5')).toBe('is-up')
    expect(pnlClass('-1')).toBe('is-down')
    expect(pnlClass('0')).toBe('')
    expect(pnlClass(null)).toBe('')
  })
  it('比率：两位、无穷大、没有', () => {
    expect(formatRatio(1.386)).toBe('1.39')
    expect(formatRatio(Number.POSITIVE_INFINITY)).toBe('∞')
    expect(formatRatio(null)).toBe('—')
  })
  it('时长最多两级', () => {
    // 93 600 000 ms = 26 小时 = 1 天 2 小时
    expect(formatDuration(93_600_000)).toBe('1 天 2 小时')
    // 11 100 000 ms = 185 分 = 3 小时 5 分
    expect(formatDuration(11_100_000)).toBe('3 小时 5 分')
    expect(formatDuration(30_000)).toBe('30 秒')
    expect(formatDuration(null)).toBe('—')
  })
  it('按显示时区写成 年-月-日 时:分:秒（不传时区是全局显示时区，默认本地），没有是破折号', () => {
    expect(formatDateTimeOrDash(new Date(2026, 9, 8, 10, 30, 5).getTime(), 'local')).toBe('2026-10-08 10:30:05')
    expect(formatDateTimeOrDash(Date.UTC(2026, 9, 8, 10, 30, 5), 'Asia/Shanghai')).toBe('2026-10-08 18:30:05')
    expect(formatDateTimeOrDash(null)).toBe('—')
  })
})

describe('选币种', () => {
  it('设置里选的优先，不在了就用第一组', () => {
    const groups = [{ currency: 'USDT' }, { currency: 'CNY' }] as never[]
    expect(pickStats(groups, 'CNY')?.currency).toBe('CNY')
    expect(pickStats(groups, 'EUR')?.currency).toBe('USDT')
    expect(pickStats([], 'CNY')).toBeNull()
  })
})

describe('绩效曲线的条', () => {
  const DAY = 86_400_000
  const points = [
    { time: 10 * DAY, day: 'd1', equity: D('3') },
    { time: 11 * DAY, day: 'd2', equity: D('1') },
  ]
  it('累计：前一天补 0 起点，之后每天一个点', () => {
    expect(performanceBars(points, 'cumulative').map((b) => [b.time / DAY, b.close])).toEqual([
      [9, 0],
      [10, 3],
      [11, 1],
    ])
  })
  it('每日：柱从 0 到当天净盈亏（3，然后 1−3=−2）', () => {
    const bars = performanceBars(points, 'daily')
    expect(bars.map((b) => b.close)).toEqual([3, -2])
    expect(bars[1]).toMatchObject({ open: 0, high: 0, low: -2 })
  })
  it('没有成交就没有条', () => {
    expect(performanceBars([], 'cumulative')).toEqual([])
  })
})
