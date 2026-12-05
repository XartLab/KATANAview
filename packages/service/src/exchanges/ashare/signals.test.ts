// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetTable } from '@katanaview/market/wire/dataset'
import { describe, expect, it } from 'vite-plus/test'
import { buildMatrix, type Matrix } from './day-bars-calc.ts'
import type { DayFile } from './day-bars.ts'
import { createIntradaySignals, priorCloses } from './signals.ts'

// 2026-12-04（周五）北京时间 11:00 的快照；前一个交易日 12-03。
const NOW = Date.parse('2026-12-04T03:00:00Z')

/** 截至 12-03 的 60 个工作日（周一到周五；这段没有休市日）。 */
function weekdays(end: string, count: number): string[] {
  const days: string[] = []
  for (let at = Date.parse(`${end}T00:00:00Z`); days.length < count; at -= 86_400_000) {
    const day = new Date(at)
    if (day.getUTCDay() !== 0 && day.getUTCDay() !== 6) days.unshift(day.toISOString().slice(0, 10))
  }
  return days
}

function matrixOf(calendar: string[], closes: (index: number) => number, skip?: string): Matrix {
  const files: DayFile[] = calendar
    .filter((date) => date !== skip)
    .map((date) => {
      const index = calendar.indexOf(date)
      const close = closes(index)
      const prev = index === 0 ? close : closes(index - 1)
      return { date, rows: [['600001.XSHG', '沪甲', close, close, close, close, prev, 1, 1]] }
    })
  return buildMatrix(calendar, files)
}

const snapshot = (last: number, prevClose: number): DatasetTable => ({
  dataset: 'cn.snapshot',
  asOf: NOW,
  availableAt: NOW,
  source: { provider: 'tencent', fallback: false },
  rows: [
    {
      symbol: '600001.XSHG',
      name: '沪甲',
      board: 'main',
      last,
      prevClose,
      open: prevClose,
      high: last,
      low: prevClose,
      changePercent: (last / prevClose - 1) * 100,
      volume: 10,
      volumeRatio: 1,
      amount: 1,
    },
  ],
})

describe('盘中异动聚合（服务端的输入）', () => {
  const calendar = weekdays('2026-12-03', 60)

  it('前 59 天收盘按昨收调到终点口径；不满 59 天是 null', () => {
    const matrix = matrixOf(calendar, (index) => 10 + index * 0.01)
    const closes = priorCloses(matrix.series[0]!, calendar.length - 1)!
    expect(closes).toHaveLength(59)
    expect(closes.at(-1)).toBeCloseTo(10.59, 9)
    expect(priorCloses(matrix.series[0]!, 50)).toBeNull()
  })

  it('今天收在 60 日最高上：判新高；只用今天以前的存档', async () => {
    const matrix = matrixOf(calendar, (index) => 10 + index * 0.01)
    const table = await createIntradaySignals({
      snapshot: async () => snapshot(10.7, 10.59),
      matrix: async () => matrix,
    }).query()
    expect(table.dataset).toBe('cn.intradaySignals')
    expect(table.rows).toEqual([expect.objectContaining({ symbol: '600001.XSHG', signals: 'newHigh', top: 'newHigh' })])
    expect(table.source.incomplete).toBeUndefined()
  })

  it('今天除权（昨收比存档的收盘低一截）：前 59 天跟着调，不误判新低', async () => {
    const matrix = matrixOf(calendar, (index) => 10 + index * 0.01)
    // 10 送 10：昨收 5.295，今天 5.30 仍是新高（不调的话 5.30 远低于前面的收盘，会判成新低）。
    const table = await createIntradaySignals({
      snapshot: async () => snapshot(5.3, 5.295),
      matrix: async () => matrix,
    }).query()
    expect(table.rows.map((row) => row.signals)).toEqual(['newHigh'])
  })

  it('存档缺了上一个交易日、或存档还不能用：新高新低不判，写为什么', async () => {
    const gap = matrixOf(calendar, (index) => 10 + index * 0.01, '2026-12-03')
    const one = await createIntradaySignals({
      snapshot: async () => snapshot(10.7, 10.59),
      matrix: async () => gap,
    }).query()
    expect(one.rows).toEqual([])
    expect(one.source.incomplete).toContain('2026-12-04')
    const none = await createIntradaySignals({
      snapshot: async () => snapshot(11.65, 10.59),
      matrix: async () => {
        throw new Error('还是空的')
      },
    }).query()
    expect(none.rows.map((row) => row.signals)).toEqual(['limitUp'])
    expect(none.source.incomplete).toContain('还是空的')
  })
})

describe('盘中异动的简称取当日的（#2689 审查）', () => {
  it('盘后包还是昨天的「C」新股名、腾讯快照已是去掉前缀的当日简称：按当日简称判，涨停照判', async () => {
    const { createDatasets } = await import('./datasets.ts')
    const quote = {
      last: 26.4,
      prevClose: 24,
      changePercent: 10,
      quoteVolume: 1e8,
      limitUp: 26.4,
      limitDown: 21.6,
      stamp: '20261204110000',
      name: '沪新股',
      open: 24,
      high: 26.4,
      low: 24,
      volume: 1e6,
      turnoverRate: 5,
      volumeRatio: 1,
      marketCap: null,
      floatMarketCap: null,
    }
    const datasets = createDatasets({
      // 只用到 quotes：其余方法这条测试不碰。
      tencent: { quotes: async () => new Map([['sh603999', quote]]) } as unknown as Parameters<
        typeof createDatasets
      >[0]['tencent'],
      latestPackage: async () => ({
        date: '2026-12-03',
        rows: [
          {
            venue: 'XSHG',
            code: '603999',
            name: 'C沪新股',
            prevClose: 22,
            open: 22,
            high: 24,
            low: 22,
            close: 24,
            volume: 1,
            amount: 1,
          },
        ],
      }),
      now: () => NOW,
    })
    const table = await createIntradaySignals({
      snapshot: datasets.snapshot,
      matrix: async () => {
        throw new Error('不用日线')
      },
    }).query()
    expect(table.rows).toEqual([expect.objectContaining({ symbol: '603999.XSHG', name: '沪新股', signals: 'limitUp' })])
  })
})
