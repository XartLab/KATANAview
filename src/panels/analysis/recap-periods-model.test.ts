// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { recapClosed } from '@katanaview/market/cn-recap-periods'
import { intradayStillMoving, percentText, periodWindow, shareText } from './recap-periods-model'

const point = (clock: string, changePercent: number | null) => ({ clock, price: null, changePercent, cumAmount: null })

describe('四段条的画法数据', () => {
  it('下午的窗口从 11:30 直接接 13:00（午休不在里面），缺的分钟是 null、不插值', () => {
    const window = periodWindow([point('11:30', 0.5), point('13:00', 0.6), point('13:02', 0.4)], 'afternoon')
    expect(window.clocks.slice(0, 4)).toEqual(['11:30', '13:00', '13:01', '13:02'])
    expect(window.clocks).toHaveLength(92)
    expect(window.values.slice(0, 4)).toEqual([0.5, 0.6, null, 0.4])
  })

  it('开盘段没有起点，从 09:30 起 31 格', () => {
    expect(periodWindow([], 'open').clocks).toHaveLength(31)
  })

  it('涨跌幅先取两位再定颜色：0.004 不上色，负数用减号', () => {
    expect(percentText(0.004)).toEqual({ text: '0.00%', tone: 'flat' })
    expect(percentText(-0.456)).toEqual({ text: '−0.46%', tone: 'down' })
    expect(percentText(1.2)).toEqual({ text: '+1.20%', tone: 'up' })
    expect(percentText(null)).toEqual({ text: '—', tone: 'flat' })
  })

  it('成交占比写整数百分比，太小写 <1%', () => {
    expect(shareText(0.304)).toBe('30%')
    expect(shareText(0.003)).toBe('<1%')
    expect(shareText(null)).toBeNull()
  })
})

describe('取到分时后还要不要再取（#2980 Codex 指出的问题）', () => {
  const BEIJING = 8 * 3_600_000
  const at = (date: string, clock: string) => Date.parse(`${date}T${clock}:00Z`) - BEIJING
  const rows = (date: string, until: string) =>
    ['09:30', '10:00', until].map((clock) => ({
      symbol: '000001.XSHG',
      time: at(date, clock),
      clock,
      changePercent: 0.1,
    }))

  it('盘中打开昨天的复盘：复盘的日子早收了盘，可分时是今天、还在走，要接着取', () => {
    const now = at('2026-09-30', '10:50')
    // 原来按复盘格的日子（昨天）判收没收盘：昨天早收了，取一次就停，15:05 复盘切到今天时还画着早上的那一份。
    expect(recapClosed('2026-09-29', now)).toBe(true)
    expect(intradayStillMoving(rows('2026-09-30', '10:47'), now)).toBe(true)
  })

  it('分时那天收了盘就不再取；还没有行（开盘前、上游空着）照样再取', () => {
    expect(intradayStillMoving(rows('2026-09-30', '15:00'), at('2026-09-30', '15:10'))).toBe(false)
    expect(intradayStillMoving([], at('2026-09-30', '09:00'))).toBe(true)
  })
})
