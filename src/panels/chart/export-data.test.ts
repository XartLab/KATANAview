// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, ChartApi, StudyData } from '@katanaview/chart'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { downloadText } from '../kit/download'
import type { PanelContext } from '../kit/types'
import { liveCharts } from './live-charts'
import { exportChartData } from './LiveChart'

vi.mock('../kit/download', () => ({ downloadText: vi.fn() }))

const T0 = Date.UTC(2026, 9, 8, 3, 0, 0)
const bars: Bar[] = [0, 1, 2].map((index) => ({
  time: T0 + index * 300_000,
  open: 100 + index,
  high: 102 + index,
  low: 99 + index,
  close: 101 + index,
  volume: 5 + index,
}))
const sma: StudyData = {
  id: 'ma',
  pane: 'main',
  precision: 2,
  plots: [{ key: 'sma', title: 'SMA', values: [null, 100.5, 101.5] }],
}

/** 引擎只给导出用到的那几个接口；数据是定死的。 */
function fakeChart(data: readonly Bar[], studies: StudyData[]): ChartApi {
  return {
    mainSeries: () => ({ bars: () => data }),
    studyData: () => studies,
    options: () => ({ precision: 2, timeZone: 'utc' }),
  } as unknown as ChartApi
}

const context = {
  instance: { id: 'p1', symbol: 'SIM1USDT-PERP.SIM', config: { layers: [{ id: 'ma', ref: 'sma', hidden: false }] } },
  settings: { timeframe: 'M5' },
} as unknown as PanelContext

afterEach(() => {
  liveCharts.clear()
  vi.mocked(downloadText).mockClear()
})

describe('导出图表数据（右键菜单的那一项调用的 exportChartData）', () => {
  it('下载已载入的全部柱加看得见的指标，文件名是品种、周期、时刻', () => {
    liveCharts.set('p1', fakeChart(bars, [sma]))
    exportChartData(context)
    expect(downloadText).toHaveBeenCalledTimes(1)
    const [text, name] = vi.mocked(downloadText).mock.calls[0]
    expect(name).toMatch(/^SIM1USDT-PERP\.SIM-M5-\d{8}-\d{4}\.csv$/)
    expect(text.split('\r\n')).toEqual([
      'time,open,high,low,close,volume,SMA 20 收盘',
      '2026-10-08T03:00:00Z,100.00,102.00,99.00,101.00,5,',
      '2026-10-08T03:05:00Z,101.00,103.00,100.00,102.00,6,100.50',
      '2026-10-08T03:10:00Z,102.00,104.00,101.00,103.00,7,101.50',
      '',
    ])
  })

  it('引擎里没有对应图层的指标不出列', () => {
    liveCharts.set('p1', fakeChart(bars, [{ ...sma, id: 'orphan' }]))
    exportChartData(context)
    expect(vi.mocked(downloadText).mock.calls[0][0].split('\r\n')[0]).toBe('time,open,high,low,close,volume')
  })

  it('图上没有柱、图还没建出来时什么也不下载', () => {
    liveCharts.set('p1', fakeChart([], [sma]))
    exportChartData(context)
    liveCharts.clear()
    exportChartData(context)
    expect(downloadText).not.toHaveBeenCalled()
  })
})
