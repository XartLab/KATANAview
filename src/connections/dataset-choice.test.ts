// SPDX-License-Identifier: AGPL-3.0-only
// 数据集选来源（#450 第 5 步）：没选是「自动」，用服务顺序里第一个能取的；选定了只用那一个，它取不到就是没有，不悄悄换来源；
// 偏好里存的选择认不得的丢掉。数据源清单是服务报的形状，不连服务（只看挑中哪一个，不取表）。
import { CAPABILITY_IDS, describeDataset, CN_INDICES, type SourceInfo } from '@katanaview/market/wire'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { serviceSources } from './service-sources'
import { datasetCandidates, datasetProvider, decodeDatasetChoices } from './sources'

const spec = (provider: string) =>
  describeDataset(CN_INDICES, {
    refresh: { kind: 'interval', seconds: 60 },
    origin: { provider, official: false, note: '' },
  })

function info(id: string, bars: boolean): SourceInfo {
  const capabilities: SourceInfo['capabilities'] = {}
  for (const capability of CAPABILITY_IDS)
    capabilities[capability] =
      bars || capability === 'query' ? { ok: true } : { ok: false, reason: { code: 'source_unsupported', text: '-' } }
  return {
    id,
    venues: ['XSHG', 'XSHE', 'BJSE'],
    name: id === 'ashare' ? 'A-share public data' : 'My indices',
    scope: '',
    note: '',
    firstTime: 0,
    state: 'ready',
    capabilities,
    datasets: [spec(id)],
  }
}

afterEach(() => serviceSources.set([]))

describe('数据集选来源', () => {
  it('自动：有行情的数据源没连上就跳过，用下一个；连上了用服务顺序里的第一个', () => {
    serviceSources.set([info('ashare', true), info('my-indices', false)])
    expect(datasetProvider('cn.indices', [])?.source).toBe('service:my-indices')
    expect(datasetProvider('cn.indices', ['service:ashare'])?.source).toBe('service:ashare')
    expect(datasetCandidates('cn.indices', []).map((item) => [item.source, item.usable])).toEqual([
      ['service:ashare', false],
      ['service:my-indices', true],
    ])
  })

  it('选定了：只用那一个；它没连上或不在了就是没有，不换成能取的那个', () => {
    serviceSources.set([info('ashare', true), info('my-indices', false)])
    const pick = { 'cn.indices': 'service:my-indices' }
    expect(datasetProvider('cn.indices', ['service:ashare'], pick)?.source).toBe('service:my-indices')
    const ashare = { 'cn.indices': 'service:ashare' }
    expect(datasetProvider('cn.indices', [], ashare)).toBeNull()
    expect(datasetProvider('cn.indices', [], { 'cn.indices': 'service:gone' })).toBeNull()
    // 别的数据集的选择不影响这一个。
    expect(datasetProvider('cn.indices', [], { 'cn.snapshot': 'service:ashare' })?.source).toBe('service:my-indices')
  })

  it('偏好里存的选择：键是数据集 id、值是数据源 id，别的丢掉', () => {
    expect(
      decodeDatasetChoices({ 'cn.indices': 'service:my', 'cn.snapshot': 'ashare', bad: 'service:x', 'cn.x': 3 }),
    ).toEqual({ 'cn.indices': 'service:my' })
    expect(decodeDatasetChoices(null)).toEqual({})
    expect(decodeDatasetChoices(['service:my'])).toEqual({})
  })
})
