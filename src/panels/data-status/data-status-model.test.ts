import { describe, expect, it } from 'vite-plus/test'
import type { CustomSourceSummary } from '../../connections/custom-sources'
import type { DatasetStatus, GapStatus } from '../../connections/data-status'
import { MONTH_BINS_MAX, declaredRows, gapBins, queueRows, refetchSpan, totalsOf } from './data-status-model'

const gap = (from: number, months: { month: string; days: number }[]): GapStatus => ({
  from,
  to: from + 86_400_000,
  days: months.reduce((sum, item) => sum + item.days, 0),
  months,
  position: 'middle',
  lastFetch: { kind: 'none' },
})

describe('缺口分布条', () => {
  it('按月一根柱，几个缺口落在同一个月的加起来，全是跌色', () => {
    const bins = gapBins([
      gap(1, [{ month: '2026-05', days: 2 }]),
      gap(2, [
        { month: '2026-05', days: 1 },
        { month: '2026-06', days: 4 },
      ]),
    ])
    expect(bins).toEqual([
      { key: '2026-05', label: '2026-05', count: 3, tone: 'down' },
      { key: '2026-06', label: '2026-06', count: 4, tone: 'down' },
    ])
  })

  it(`月份超过 ${MONTH_BINS_MAX} 个就按年合并，天数合计不变`, () => {
    const months = Array.from({ length: MONTH_BINS_MAX + 1 }, (_, i) => ({
      month: `${2025 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`,
      days: 1,
    }))
    const bins = gapBins([gap(1, months)])
    expect(bins.map((bin) => bin.key)).toEqual(['2025', '2026'])
    expect(bins.reduce((sum, bin) => sum + (bin.count ?? 0), 0)).toBe(months.length)
  })

  it('没有缺口没有柱', () => expect(gapBins([])).toEqual([]))
})

describe('按配置接的源只列声明', () => {
  it('记录型 schema 区分本地文件与 HTTP，表格数据集单列；都不带覆盖与缺口', () => {
    const summary = {
      id: 'my-files',
      name: '我的文件',
      text: '',
      datasets: ['cn.indices'],
      auth: 'none',
      tokenStored: false,
      schemas: [
        { schema: 'ohlcv-1m', history: true, file: 'csv', poll: null },
        { schema: 'trades', history: true, file: null, poll: 5 },
      ],
    } as CustomSourceSummary
    const rows = declaredRows([summary])
    expect(rows.map((row) => row.kind === 'declared' && [row.schema, row.how])).toEqual([
      ['ohlcv-1m', { type: 'file', format: 'csv' }],
      ['trades', { type: 'http', poll: 5 }],
      ['cn.indices', { type: 'table' }],
    ])
  })
})

describe('限速队列来源行', () => {
  it('按来源合并 scopes，只产一行且保留零和非零计数', () => {
    expect(
      queueRows([
        { source: 'binance', scope: 'spot', queued: 2 },
        { source: 'binance', scope: 'perp', queued: 0 },
        { source: 'okx', scope: 'history', queued: 4 },
      ]),
    ).toEqual([
      {
        kind: 'queue',
        id: 'queue|binance',
        source: 'binance',
        queues: [
          { source: 'binance', scope: 'spot', queued: 2 },
          { source: 'binance', scope: 'perp', queued: 0 },
        ],
      },
      {
        kind: 'queue',
        id: 'queue|okx',
        source: 'okx',
        queues: [{ source: 'okx', scope: 'history', queued: 4 }],
      },
    ])
  })
})

describe('总览', () => {
  it('缺口数、缺的交易日、最近一次失败的序列数', () => {
    const set = (gapCount: number, gapDays: number, light: DatasetStatus['light']) =>
      ({ gapCount, gapDays, light }) as DatasetStatus
    expect(totalsOf([set(1, 3, 'warn'), set(0, 0, 'ok'), set(2, 5, 'danger')])).toEqual({
      datasets: 3,
      gaps: 3,
      gapDays: 8,
      failed: 1,
    })
  })

  it('重新取的范围是全部缺口的最早起点到最晚终点', () => {
    expect(refetchSpan([])).toBeNull()
    expect(refetchSpan([gap(100, []), gap(500, [])])).toEqual({ from: 100, to: 500 + 86_400_000 })
  })
})
