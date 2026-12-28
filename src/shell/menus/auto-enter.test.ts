// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { autoEnterTarget } from './auto-enter'

const maotai = { code: '600519', ref: '600519.XSHG' }

describe('在图上敲完代码又敲了回车：搜索框里自动选中', () => {
  it('框里现在的词就是敲的那 6 位、第一行代码正好是它：选中', () => {
    expect(autoEnterTarget({ typed: '600519', query: '600519', edited: false, first: maotai })).toEqual({
      ref: '600519.XSHG',
    })
  })

  it('结果还没出来（目录没好、行情还在取）：接着等，不当没中', () => {
    expect(autoEnterTarget({ typed: '600519', query: '600519', edited: false, first: null })).toBe('wait')
  })

  it('退格成 60051：词变了，目录回来首行是贵州茅台也不选', () => {
    expect(autoEnterTarget({ typed: '600519', query: '60051', edited: true, first: maotai })).toBeNull()
  })

  it('改过又改回 600519：已经作废，不选', () => {
    expect(autoEnterTarget({ typed: '600519', query: '600519', edited: true, first: maotai })).toBeNull()
  })

  it('不是 6 位、或第一行代码不是敲的这个（模糊命中）：不选', () => {
    expect(autoEnterTarget({ typed: '6005', query: '6005', edited: false, first: maotai })).toBeNull()
    expect(autoEnterTarget({ typed: '600520', query: '600520', edited: false, first: maotai })).toBeNull()
  })
})
