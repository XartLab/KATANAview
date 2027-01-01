// SPDX-License-Identifier: AGPL-3.0-only
// 面板接线（#3728）：清单变化没碰到问过的数据集、品种时版本不变（面板不重建）；换了来源、后来才接上时版本加一。
// 清单是服务报的形状，直接喂给真的 serviceSources，挑来源走的是真的那一套。
import { describeDataset } from '@katanaview/market/wire/dataset'
import { CN_SNAPSHOT, CN_INDICES } from '@katanaview/market/wire/cn/market'
import { CAPABILITY_IDS, type SourceInfo } from '@katanaview/market/wire/protocol'
import { afterEach, beforeEach, expect, it } from 'vite-plus/test'
import { serviceSources } from '../../../connections/sources/service-sources'
import { datasetProvider, sourceFor } from '../../../connections/sources/sources'
import { createPanelWiring, type PanelWiring } from './panel-wiring'

const spec = (contract: typeof CN_INDICES | typeof CN_SNAPSHOT, seconds = 60) =>
  describeDataset(contract, {
    refresh: { kind: 'interval', seconds },
    origin: { provider: 'test', official: false, note: '' },
  })

function info(id: string, venues: string[], over: Partial<SourceInfo> = {}): SourceInfo {
  const capabilities: SourceInfo['capabilities'] = {}
  for (const capability of CAPABILITY_IDS) capabilities[capability] = { ok: true }
  return {
    id,
    venues,
    name: id,
    scope: '',
    note: '',
    firstTime: 0,
    state: 'ready',
    capabilities,
    datasets: [],
    ...over,
  }
}
const without = (source: SourceInfo, capability: 'query' | 'bars' | 'trades'): SourceInfo => ({
  ...source,
  capabilities: {
    ...source.capabilities,
    [capability]: { ok: false, reason: { code: 'disconnected', text: 'offline' } },
  },
})

const cn = info('cn', ['XSHG'], { datasets: [spec(CN_INDICES)] })
const backup = info('backup', ['XSHE'], { datasets: [spec(CN_INDICES)] })
const other = info('other', ['OKX'], { datasets: [spec(CN_SNAPSHOT)] })
const OPEN = ['service:cn', 'service:backup', 'service:other']

let wiring: PanelWiring
beforeEach(() => {
  wiring = createPanelWiring({
    dataset: (id) => datasetProvider(id, OPEN),
    symbol: (ref) => sourceFor(ref, OPEN),
  })
})
afterEach(() => serviceSources.set([]))

it('清单变了但没碰到用着的来源：不重建', () => {
  serviceSources.set([cn])
  expect(wiring.dataset('cn.indices')?.source).toBe('service:cn')
  expect(wiring.symbol('600519.XSHG')?.id).toBe('service:cn')
  // 别的来源接上、它的状态变了、走了；自己的来源只换了说明的字。
  for (const list of [
    [cn, other],
    [cn, without(other, 'bars')],
    [cn],
    [{ ...cn, note: '刚连上' }],
    [{ ...cn, note: '刚连上' }, backup],
  ]) {
    serviceSources.set(list)
    expect(wiring.refresh()).toBe(false)
  }
  expect(wiring.version()).toBe(0)
})

it('用着的数据集换了来源、换了表的说明：重建，再问拿到新的', () => {
  serviceSources.set([cn, backup])
  expect(wiring.dataset('cn.indices')?.source).toBe('service:cn')
  serviceSources.set([without(cn, 'query'), backup])
  expect(wiring.refresh()).toBe(true)
  expect(wiring.dataset('cn.indices')?.source).toBe('service:backup')
  expect(wiring.refresh()).toBe(false)
  serviceSources.set([without(cn, 'query'), { ...backup, datasets: [spec(CN_INDICES, 5)] }])
  expect(wiring.refresh()).toBe(true)
  expect(wiring.version()).toBe(2)
})

it('用着的品种换了来源，或同一个来源能做的事变了：重建', () => {
  serviceSources.set([cn])
  wiring.symbol('600519.XSHG')
  serviceSources.set([without(cn, 'trades')])
  expect(wiring.refresh()).toBe(true)
  wiring.symbol('600519.XSHG')
  serviceSources.set([info('backup', ['XSHG'])])
  expect(wiring.refresh()).toBe(true)
  expect(wiring.symbol('600519.XSHG')?.id).toBe('service:backup')
})

it.each([
  ['数据集', () => wiring.dataset('cn.indices')?.source ?? null],
  ['品种', () => wiring.symbol('600519.XSHG')?.id ?? null],
])('%s原来没有来源，后来才接上：重建，从没数变成有数；断开又变回没有', (_name, ask) => {
  serviceSources.set([other])
  expect(ask()).toBeNull()
  serviceSources.set([other, cn])
  expect(wiring.refresh()).toBe(true)
  expect(ask()).toBe('service:cn')
  serviceSources.set([other])
  expect(wiring.refresh()).toBe(true)
  expect(ask()).toBeNull()
})

it('清单刚变、还没重问时又有人来问：先问的那个仍算旧了', () => {
  serviceSources.set([cn, backup])
  wiring.dataset('cn.indices')
  serviceSources.set([backup])
  expect(wiring.dataset('cn.indices')?.source).toBe('service:backup')
  expect(wiring.refresh()).toBe(true)
})
