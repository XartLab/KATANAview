// SPDX-License-Identifier: AGPL-3.0-only
// 格头 ⓘ 里写的来源（#3124）：写真正给数的那家，不是清单里第一个声明了这个数据集的（真上游验证 2026-11-14：连的是 A 股公开数据、写成「模拟行情」）。
import { msg } from '@lingui/core/macro'
import { describe, expect, it } from 'vite-plus/test'
import type { FetchFreshness } from '../../analysis/fetching'
import { sourceTrouble, tileSources } from './tile-source'

const fresh = (over: Partial<FetchFreshness>): FetchFreshness => ({
  name: 'cn.indices',
  dataset: 'cn.indices',
  source: null,
  since: null,
  session: 'always',
  lastSuccessAt: 1000,
  lastErrorAt: null,
  lastError: null,
  periodMs: 60_000,
  origin: { provider: 'tencent', fallback: null, incomplete: null },
  ...over,
})
const failed = { lastErrorAt: 2000, lastError: msg`连不上` }

describe('tileSources：一格取的数据集各一行', () => {
  it('写真正给数的那家、多久刷新一次；一次都没取到的写没有', () => {
    expect(tileSources([fresh({})])).toMatchObject([
      { dataset: 'cn.indices', provider: 'tencent', seconds: 60, error: null },
    ])
    expect(tileSources([fresh({ origin: undefined, lastSuccessAt: null })])[0]!.provider).toBeNull()
  })

  it('同一个数据集不同参数的合成一行：留最近一次取到的时刻和出错的那条', () => {
    const sources = tileSources([
      fresh({}),
      fresh({ lastSuccessAt: 1500, ...failed }),
      fresh({ dataset: 'cn.breadth' }),
    ])
    expect(sources.map((source) => source.dataset)).toEqual(['cn.indices', 'cn.breadth'])
    expect(sources[0]).toMatchObject({ lastSuccessAt: 1500 })
    expect(sources[0]!.error).not.toBeNull()
  })

  it('出错之后又取到了，就不算出错', () => {
    expect(tileSources([fresh({ ...failed, lastSuccessAt: 3000 })])[0]!.error).toBeNull()
  })
})

describe('sourceTrouble：格头要不要警示', () => {
  const fallback = fresh({ dataset: 'a', origin: { provider: 'eastmoney', fallback: 'x', incomplete: null } })
  const partial = fresh({ dataset: 'b', origin: { provider: 'eastmoney', fallback: null, incomplete: 'y' } })

  it('没取到最要紧，其次用了备用来源，再次表不全；都好是 null', () => {
    expect(sourceTrouble(tileSources([partial, fallback, fresh(failed)]))).toBe('error')
    expect(sourceTrouble(tileSources([partial, fallback]))).toBe('fallback')
    const missing = fresh({ dataset: 'c', ...failed, absent: true })
    expect(sourceTrouble(tileSources([partial, missing]))).toBe('absent')
    expect(sourceTrouble(tileSources([missing, fresh({ dataset: 'c', ...failed })]))).toBe('error')
    expect(sourceTrouble(tileSources([partial]))).toBe('incomplete')
    expect(sourceTrouble(tileSources([fresh({})]))).toBeNull()
  })
})
