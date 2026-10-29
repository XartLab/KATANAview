// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { SAVED_VIEWS } from '@katanaview/market'
import { visibleViews } from './saved-views'

// 品种搜索的已保存视图（#722）：正式构建只列已连数据源撑得起的；开发构建全列，没支撑的标出来。
const ids = (entries: ReturnType<typeof visibleViews>) => entries.map((entry) => entry.view.id)

describe('已保存视图列哪些', () => {
  it('正式构建没连数据源时只剩「全部」', () => {
    expect(ids(visibleViews(true, []))).toEqual(['all'])
  })

  it('正式构建只列目录里有品种的交易所圈得到的视图', () => {
    const entries = visibleViews(true, [{ venue: 'binance' }, { venue: 'szse' }])
    expect(ids(entries)).toEqual(['all', 'ashare'])
    for (const entry of entries) expect(entry.backed, entry.view.id).toBe(true)
  })

  it('开发构建全列，没支撑的标 backed: false', () => {
    const entries = visibleViews(false, [{ venue: 'sim' }])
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
