// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { PRICE_VOLUME, type Bar } from '../model/types'
import { CLUSTER_ROWS, CLUSTER_STATISTICS } from './cluster-statistics'
import { computeStudy } from './registry'
import type { StudyInputs, TableRow } from './types'

const DAY = 86_400_000
const ALL = Object.fromEntries(CLUSTER_ROWS.map(([key]) => [key, true]))

/** 一根柱：levels 是 [价位, 主动买, 主动卖, 笔数]。 */
function bar(
  time: number,
  levels: readonly (readonly [number, number, number, number])[],
  extra: Partial<Bar> = {},
): Bar {
  const rows = new Float64Array(levels.length * PRICE_VOLUME.stride)
  levels.forEach(([price, buy, sell, trades], index) =>
    rows.set([price, buy + sell, trades, buy, sell], index * PRICE_VOLUME.stride),
  )
  const prices = levels.map(([price]) => price)
  const volume = levels.reduce((sum, [, buy, sell]) => sum + buy + sell, 0)
  return {
    time,
    open: prices[0],
    high: Math.max(...prices),
    low: Math.min(...prices),
    close: prices[prices.length - 1],
    volume,
    priceVolumes: rows,
    ...extra,
  }
}

function table(bars: Bar[], inputs: StudyInputs = ALL) {
  const output = computeStudy(CLUSTER_STATISTICS, bars, inputs)
  return new Map(output.table!.rows.map((row) => [row.key, row]))
}
const values = (row: TableRow | undefined) => row!.values

describe('集群统计（照 ATAS Cluster Statistics）', () => {
  it('默认三行：Delta、Session Delta、Volume，照 ATAS 的顺序', () => {
    const output = computeStudy(CLUSTER_STATISTICS, [bar(0, [[100, 1, 2, 1]])], {})
    expect(output.table!.rows.map((row) => row.title)).toEqual(['Delta', 'Session Delta', 'Volume'])
    expect(output.table).toMatchObject({ scale: 'all', align: 'left', headers: 'always' })
    expect(output.plots).toEqual([])
  })

  it('Ask / Bid / Delta / 笔数按价位明细加；Delta/Volume 取绝对值；底色看 Delta 的正负（0 算卖方）', () => {
    const rows = table([
      bar(
        0,
        [
          [100, 6, 2, 3],
          [101, 4, 0, 2],
        ],
        { maxDelta: 9, minDelta: -1 },
      ),
      bar(60_000, [[101, 1, 4, 4]]),
      bar(120_000, [[101, 2, 2, 2]]),
    ])
    expect(values(rows.get('ask'))).toEqual([10, 1, 2])
    expect(values(rows.get('bid'))).toEqual([2, 4, 2])
    expect(values(rows.get('delta'))).toEqual([8, -3, 0])
    expect(values(rows.get('deltaVolume'))).toEqual([(8 * 100) / 12, 60, 0])
    expect(values(rows.get('trades'))).toEqual([5, 4, 2])
    expect(values(rows.get('maxDelta'))).toEqual([9, null, null])
    expect(rows.get('delta')!.tones).toEqual([1, -1, -1])
    expect(rows.get('ask')!.tones).toEqual([1, -1, -1])
    expect(rows.get('volume')!.tones).toEqual([0, 0, 0])
    expect(rows.get('delta')!.weights).toEqual([8, 3, 0])
    expect(rows.get('delta')!.max).toBe(8)
  })

  it('Delta Change 跟上一根比，会话第一根是 0；会话值在 UTC 日开头清零', () => {
    const rows = table([
      bar(DAY - 120_000, [[100, 5, 1, 1]]),
      bar(DAY - 60_000, [[100, 1, 3, 1]]),
      bar(DAY, [[100, 2, 0, 1]]),
      bar(DAY + 60_000, [[100, 0, 1, 1]]),
    ])
    expect(values(rows.get('deltaChange'))).toEqual([0, -6, 0, -3])
    expect(values(rows.get('sessionDelta'))).toEqual([4, 2, 2, 1])
    expect(values(rows.get('sessionVolume'))).toEqual([6, 10, 2, 3])
    expect(values(rows.get('sessionDeltaVolume'))).toEqual([(4 * 100) / 6, 20, 100, (1 * 100) / 3])
    expect(rows.get('sessionDelta')!.tones).toEqual([1, 1, 1, 1])
    // ATAS 的 Time 行按会话成交量定深浅
    expect(rows.get('time')!.weights).toEqual([6, 10, 2, 3])
  })

  it('会话：不清零时一直累计；自定开始时间按那个整点（UTC）清零', () => {
    const bars = [
      bar(DAY - 60_000, [[100, 3, 0, 1]]),
      bar(DAY + 7 * 3_600_000, [[100, 3, 0, 1]]),
      bar(DAY + 8 * 3_600_000, [[100, 3, 0, 1]]),
    ]
    expect(values(table(bars, { ...ALL, session: 'none' }).get('sessionDelta'))).toEqual([3, 6, 9])
    expect(values(table(bars, { ...ALL, session: 'custom', sessionStart: 8 }).get('sessionDelta'))).toEqual([3, 6, 3])
    expect(values(table(bars, ALL).get('sessionDelta'))).toEqual([3, 3, 6])
  })

  it('Volume/sec 与 Duration 按最后一笔的时间；0 秒按 1 秒；没有 lastTime 是空', () => {
    const rows = table([
      bar(0, [[100, 30, 0, 3]], { lastTime: 20_500 }),
      bar(60_000, [[100, 4, 0, 1]], { lastTime: 60_000 }),
      bar(120_000, [[100, 4, 0, 1]]),
    ])
    expect(values(rows.get('volumePerSecond'))).toEqual([30 / 20.5, 4, null])
    expect(values(rows.get('duration'))).toEqual([20, 0, null])
    expect(values(rows.get('height'))).toEqual([0, 0, 0])
    expect(values(rows.get('time'))).toEqual([0, 60_000, 120_000])
  })

  it('没有价位明细时 Ask / Bid 用 buyVolume；都没有时是空，会话 Delta 不动', () => {
    const plain = (time: number, buyVolume?: number): Bar => ({
      time,
      open: 1,
      high: 2,
      low: 1,
      close: 2,
      volume: 10,
      buyVolume,
    })
    const rows = table([plain(0, 7), plain(60_000), plain(120_000, 1)])
    expect(values(rows.get('ask'))).toEqual([7, null, 1])
    expect(values(rows.get('bid'))).toEqual([3, null, 9])
    expect(values(rows.get('sessionDelta'))).toEqual([4, 4, -4])
    expect(values(rows.get('trades'))).toEqual([null, null, null])
    expect(rows.get('ask')!.weights).toEqual([7, null, 1])
  })

  it('行的先后：rowOrder 里排过的在前，没排过的接在后面按默认顺序；关着的行不出现', () => {
    const titles = (inputs: StudyInputs) =>
      computeStudy(CLUSTER_STATISTICS, [bar(0, [[100, 1, 2, 1]])], inputs).table!.rows.map((row) => row.key)
    expect(titles({ rowOrder: 'volume,delta,sessionDelta' })).toEqual(['volume', 'delta', 'sessionDelta'])
    expect(titles({ rowOrder: 'volume,delta,sessionDelta', ask: true })).toEqual([
      'volume',
      'delta',
      'sessionDelta',
      'ask',
    ])
    expect(titles({ rowOrder: 'volume,trades,nonsense', delta: false })).toEqual(['volume', 'sessionDelta'])
    expect(computeStudy(CLUSTER_STATISTICS, [], {}).table!.order).toBe('rowOrder')
  })

  it('显示选项：深浅按看得见的柱、数字居中、行名指着时才显示', () => {
    const output = computeStudy(CLUSTER_STATISTICS, [bar(0, [[100, 1, 2, 1]])], {
      visibleProportion: true,
      centerAlign: true,
      hideHeaders: true,
    })
    expect(output.table).toMatchObject({ scale: 'visible', align: 'center', headers: 'hover' })
  })
})
