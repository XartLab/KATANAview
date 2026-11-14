// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  MAX_RECENT_SYMBOLS,
  decodeRecentSymbols,
  listRecentSymbols,
  recordSymbolChange,
  rememberSymbol,
} from './recent-symbols'

describe('最近品种', () => {
  it('最新的在最前，重复选的挪到最前', () => {
    expect(rememberSymbol(['B', 'A'], 'C')).toEqual(['C', 'B', 'A'])
    expect(rememberSymbol(['C', 'B', 'A'], 'A')).toEqual(['A', 'C', 'B'])
  })

  it('最多 5 个，挤掉最老的', () => {
    let list: string[] = []
    for (const name of ['1', '2', '3', '4', '5', '6']) list = rememberSymbol(list, name)
    expect(list).toEqual(['6', '5', '4', '3', '2'])
    expect(list).toHaveLength(MAX_RECENT_SYMBOLS)
  })

  it('换品种成功才记；清空品种不记', () => {
    expect(recordSymbolChange(['B'], 'A')).toEqual(['A', 'B'])
    expect(recordSymbolChange(['B'], null)).toEqual(['B'])
  })

  it('快速搜索只列还在目录里的品种，次序不变；目录没取到不列', () => {
    const directory = new Set(['A', 'C'])
    expect(listRecentSymbols(['C', 'B', 'A'], directory)).toEqual(['C', 'A'])
    expect(listRecentSymbols(['C', 'B', 'A'], null)).toEqual([])
  })

  it('读存档：丢掉不是字符串、空的、过长的、重复的，并限制条数', () => {
    expect(decodeRecentSymbols('x')).toEqual([])
    expect(decodeRecentSymbols(['A', 1, '', 'x'.repeat(33), 'A', 'B', 'C', 'D', 'E', 'F'])).toEqual([
      'A',
      'B',
      'C',
      'D',
      'E',
    ])
  })
})
