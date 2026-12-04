// SPDX-License-Identifier: AGPL-3.0-only
// 日 K cn.dailyBars（#2661）：假 K 线，不连外网。
import { describe, expect, it } from 'vite-plus/test'
import type { BarsRequest } from '@katanaview/market/datafeed'
import { createDailyBars, dailyRows } from './daily-bars.ts'

const day = (date: string) => Date.parse(`${date}T00:00:00Z`)
const bar = (date: string, close: number) => ({
  time: day(date),
  open: close,
  high: close,
  low: close,
  close,
  volume: 1,
})

describe('日 K（#2661）', () => {
  it('每根的涨跌幅对前一根收盘；起点之前多取的那根只用来算第一根，不出表', () => {
    const rows = dailyRows(
      '000001.XSHG',
      [bar('2026-11-11', 100), bar('2026-11-13', 99), bar('2026-11-12', 102)],
      '2026-11-12',
      10,
    )
    expect(rows.map((row) => [row.date, row.changePercent])).toEqual([
      ['2026-11-12', 2],
      ['2026-11-13', -2.9412],
    ])
  })

  it('没有前一根时第一根的涨跌幅是空，不写 0；超过上限只留最近的', () => {
    const rows = dailyRows('000001.XSHG', [bar('2026-11-12', 102), bar('2026-11-13', 99)], undefined, 1)
    expect(rows.map((row) => row.date)).toEqual(['2026-11-13'])
    expect(dailyRows('000001.XSHG', [bar('2026-11-12', 102)], undefined, 5)[0]!.changePercent).toBeNull()
  })

  it('不写起点：最近 120 根多取一根；写了起点：从起点往前多取 20 天；区间里没有日 K 写原因', async () => {
    const requests: BarsRequest[] = []
    const source = createDailyBars({
      bars: {
        getBarsSourced: async (request) => {
          requests.push(request)
          const bars = request.start === undefined ? [bar('2026-11-12', 1), bar('2026-11-13', 2)] : []
          return { bars, provider: 'tencent', fallback: null }
        },
      },
      now: () => Date.parse('2026-11-13T08:00:00Z'),
    })
    const table = await source.query({ symbol: '000001.XSHG' })
    expect(table.rows.map((row) => row.changePercent)).toEqual([null, 100])
    expect(requests[0]).toMatchObject({ symbol: '000001.XSHG', interval: 'D', limit: 121, end: day('2026-11-13') })
    await expect(source.query({ symbol: '000001.XSHG', start: '2026-10-01', end: '2026-10-09' })).rejects.toThrow(
      '000001.XSHG 在 2026-10-01 到 2026-10-09 之间没有日 K',
    )
    expect(requests[1]).toMatchObject({ start: day('2026-10-01') - 20 * 86_400_000, end: day('2026-10-09') })
    await expect(source.query({ symbol: '000001.XSHG', start: '2026-10-09', end: '2026-10-01' })).rejects.toThrow(
      '起点 2026-10-09 晚于终点 2026-10-01',
    )
  })

  it('表的来源写实际用的那一家：主源写腾讯；备源（东方财富）写 fallback 与口径（#2661 审查）', async () => {
    const make = (provider: 'tencent' | 'eastmoney', fallback: string | null) =>
      createDailyBars({
        bars: { getBarsSourced: async () => ({ bars: [bar('2026-11-13', 2)], provider, fallback }) },
        now: () => Date.parse('2026-11-13T08:00:00Z'),
      })
    expect((await make('tencent', null).query({ symbol: '000001.XSHG' })).source).toEqual({
      provider: 'tencent',
      fallback: false,
    })
    expect((await make('eastmoney', null).query({ symbol: '899050.BJSE' })).source).toEqual({
      provider: 'eastmoney',
      fallback: false,
    })
    expect((await make('eastmoney', '腾讯没取到').query({ symbol: '000001.XSHG' })).source).toEqual({
      provider: 'eastmoney',
      fallback: true,
      difference: '腾讯没取到',
    })
  })
})
