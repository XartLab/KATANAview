import type { Bar, ChartApi, StudyData } from '@katanaview/chart'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { downloadText } from '../kit/download'
import type { MenuEntry, PanelContext } from '../kit/types'
import { exportChartData, liveCharts } from './LiveChart'
import { chartSpec } from './spec'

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

function context(symbol: string | null): PanelContext {
  return {
    instance: {
      id: 'p1',
      symbol,
      config: {
        layers: [{ id: 'ma', ref: 'sma', hidden: false }],
      },
    },
    settings: { timeframe: 'M5' },
  } as unknown as PanelContext
}

afterEach(() => {
  liveCharts.clear()
  vi.mocked(downloadText).mockClear()
})

describe('导出图表数据', () => {
  it('工具条上截图的右边有一个「导出图表数据」，在右组', () => {
    const ids = chartSpec.tools!.map((tool) => tool.id)
    expect(ids.indexOf('exportData')).toBe(ids.indexOf('screenshot') + 1)
    expect(chartSpec.tools![ids.indexOf('exportData')].side).toBe('right')
  })

  it('没选品种时按钮和 ⋮ 里的那一项都置灰，写明为什么；选了品种就能点', () => {
    const tool = chartSpec.tools!.find((item) => item.id === 'exportData')!
    const off = renderToStaticMarkup(<>{tool.render(context(null))}</>)
    expect(off).toContain('aria-label="导出图表数据"')
    expect(off).toContain('disabled=""')
    expect(off).toContain('没有图表数据')
    expect(renderToStaticMarkup(<>{tool.render(context('X@sim'))}</>)).not.toContain('disabled')

    const item = (symbol: string | null) => tool.menu(context(symbol)) as Extract<MenuEntry, { type: 'item' }>
    expect(item(null)).toMatchObject({ label: '导出图表数据', disabled: true, hint: '没有图表数据' })
    expect(item('X@sim')).toMatchObject({ label: '导出图表数据', disabled: false, hint: 'CSV' })
  })

  it('点了就下载：已载入的全部柱加看得见的指标，文件名是品种、周期、时刻', () => {
    liveCharts.set('p1', fakeChart(bars, [sma]))
    const tool = chartSpec.tools!.find((item) => item.id === 'exportData')!
    ;(tool.menu(context('SIM1USDT.P@sim')) as Extract<MenuEntry, { type: 'item' }>).onSelect()
    expect(downloadText).toHaveBeenCalledTimes(1)
    const [text, name] = vi.mocked(downloadText).mock.calls[0]
    expect(name).toMatch(/^SIM1USDT\.P_sim-M5-\d{4}-\d{2}-\d{6}\.csv$/)
    expect(text.split('\r\n')).toEqual([
      'time,open,high,low,close,volume,SMA 20 收盘',
      '2026-10-08T03:00:00Z,100.00,102.00,99.00,101.00,5,',
      '2026-10-08T03:05:00Z,101.00,103.00,100.00,102.00,6,100.50',
      '2026-10-08T03:10:00Z,102.00,104.00,101.00,103.00,7,101.50',
      '',
    ])
  })

  it('引擎里没有对应图层的指标不出列；图上没有柱时什么也不下载', () => {
    liveCharts.set('p1', fakeChart(bars, [{ ...sma, id: 'orphan' }]))
    exportChartData(context('X@sim'))
    expect(vi.mocked(downloadText).mock.calls[0][0].split('\r\n')[0]).toBe('time,open,high,low,close,volume')

    vi.mocked(downloadText).mockClear()
    liveCharts.set('p1', fakeChart([], [sma]))
    exportChartData(context('X@sim'))
    liveCharts.clear()
    exportChartData(context('X@sim'))
    expect(downloadText).not.toHaveBeenCalled()
  })
})
