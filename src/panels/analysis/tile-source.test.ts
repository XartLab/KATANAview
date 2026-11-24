// SPDX-License-Identifier: AGPL-3.0-only
// 看板格底下的来源行写的是真正取数的那个来源，不是服务清单里第一个声明了这个数据集的（真上游验证 2026-11-14：连的是 A 股公开数据、格底写「模拟行情」）。
import { CAPABILITY_IDS, type SourceInfo } from '@katanaview/market/wire/protocol'
import { describeDataset } from '@katanaview/market/wire/dataset'
import { CN_INDICES } from '@katanaview/market/wire/cn/market'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { serviceSources } from '../../connections/service-sources'
import { providedSpecs } from './tile-source'

function info(id: string, provider: string): SourceInfo {
  const capabilities: SourceInfo['capabilities'] = {}
  for (const capability of CAPABILITY_IDS)
    capabilities[capability] =
      capability === 'query' ? { ok: true } : { ok: false, reason: { code: 'source_unsupported', text: '-' } }
  return {
    id,
    venues: ['XSHG'],
    name: id,
    scope: '',
    note: '',
    firstTime: 0,
    state: 'ready',
    capabilities,
    datasets: [
      describeDataset(CN_INDICES, {
        refresh: { kind: 'interval', seconds: 60 },
        origin: { provider, official: false, note: '' },
      }),
    ],
  }
}

afterEach(() => serviceSources.set([]))

describe('providedSpecs：来源行取真正提供数据的来源的说明', () => {
  it('清单里排在前面的是模拟源、选了 A 股公开数据：说明来自后者', () => {
    serviceSources.set([info('sim', 'sim'), info('ashare', 'tencent')])
    const specs = providedSpecs(['cn.indices'], [], { 'cn.indices': 'service:ashare' })
    expect(specs?.map((spec) => spec.origin.provider)).toEqual(['tencent'])
  })

  it('没有来源能取：null', () => {
    expect(providedSpecs(['cn.indices'], [])).toBeNull()
  })
})
