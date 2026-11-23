// SPDX-License-Identifier: AGPL-3.0-only
import { CAPABILITY_IDS, type SourceInfo } from '@katanaview/market/wire/protocol'
import { CN_INDICES } from '@katanaview/market/wire/cn/market'
import { CN_NEWS } from '@katanaview/market/wire/cn/attention'
import { describeDataset, type DatasetDefinition } from '@katanaview/market/wire/dataset'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { serviceSources } from '../connections/service-sources'
import { listDatasets } from './datasets'

afterEach(() => serviceSources.set([]))

const describe0 = (definition: DatasetDefinition) =>
  describeDataset(definition, { refresh: { kind: 'once' }, origin: { provider: 'x', official: false, note: '' } })

function info(datasets: SourceInfo['datasets']): SourceInfo {
  const capabilities: SourceInfo['capabilities'] = {}
  for (const capability of CAPABILITY_IDS) capabilities[capability] = { ok: true }
  return {
    id: 'x',
    venues: ['XSHG'],
    name: 'x',
    scope: '',
    note: '',
    firstTime: 0,
    state: 'ready',
    capabilities,
    datasets,
  }
}

// 决策记录 0058：Agent 列数据集时看到形状与能画它的组件，提工具从里面挑。
describe('Agent 列数据集', () => {
  it('每个数据集带形状和能画它的组件', () => {
    serviceSources.set([info([describe0(CN_INDICES), describe0(CN_NEWS)])])
    const byId = Object.fromEntries(listDatasets().map((item) => [item.id, item]))
    expect(byId['cn.indices']).toMatchObject({ shape: 'table' })
    expect(byId['cn.indices'].views).toContain('Treemap')
    expect(byId['cn.news']).toMatchObject({ shape: 'event', views: ['Table', 'Feed', 'Timeline', 'Calendar'] })
  })

  it('没写形状的（按配置接的源、运行器）当表格', () => {
    const { shape: _omitted, ...bare } = describe0(CN_INDICES)
    serviceSources.set([info([bare])])
    expect(listDatasets()[0]).toMatchObject({ shape: 'table' })
  })
})
