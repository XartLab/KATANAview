// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { SAVED_VIEWS } from '@katanaview/market/catalog'
import { providerForView, visibleViews } from './saved-views'

// 品种搜索的已保存视图（#722）：正式构建只列已连数据源撑得起的；开发构建全列，没支撑的标出来。
const ids = (entries: ReturnType<typeof visibleViews>) => entries.map((entry) => entry.view.id)

describe('已保存视图列哪些', () => {
  it('正式构建没连数据源时只剩「全部」', () => {
    expect(ids(visibleViews(true, []))).toEqual(['all'])
  })

  it('正式构建只列目录里有品种的交易所圈得到的视图', () => {
    const entries = visibleViews(true, [{ venue: 'BINANCE' }, { venue: 'XSHE' }])
    expect(ids(entries)).toEqual(['all', 'ashare'])
    for (const entry of entries) expect(entry.backed, entry.view.id).toBe(true)
  })

  it('开发构建全列，没支撑的标 backed: false', () => {
    const entries = visibleViews(false, [{ venue: 'SIM' }])
    expect(ids(entries)).toEqual(SAVED_VIEWS.map((view) => view.id))
    expect(entries.filter((entry) => !entry.backed).map((entry) => entry.view.id)).toEqual([
      'hyperliquid',
      'cme',
      'us',
      'hk',
      'ashare',
    ])
  })
})

describe('点「无数据源」预选哪个提供方（#1652）', () => {
  const view = (id: string) => SAVED_VIEWS.find((item) => item.id === id)!
  const sources = [
    { id: 'service:sim', venues: ['SIM', 'XSHG', 'CME'] },
    { id: 'service:okx', venues: ['OKX'] },
    { id: 'service:ashare', venues: ['XSHG', 'XSHE', 'BJSE'] },
  ]

  it('有数据源声明了这个视图圈的交易所：预选它（去掉 service: 前缀），模拟行情不算', () => {
    expect(providerForView(view('ashare'), sources)).toBe('ashare')
  })

  it('没有数据源供这个视图：不预选', () => {
    expect(providerForView(view('cme'), sources)).toBeUndefined()
    expect(providerForView(view('all'), sources)).toBeUndefined()
  })
})
