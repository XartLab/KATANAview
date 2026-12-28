// SPDX-License-Identifier: AGPL-3.0-only
// 数据集选来源（#450 第 5 步）：没选是「自动」，用服务顺序里第一个能取的；选定了只用那一个，它取不到就是没有，不悄悄换来源；
// 偏好里存的选择认不得的丢掉。数据源清单是服务报的形状，不连服务（只看挑中哪一个，不取表）。
import { CAPABILITY_IDS, type SourceInfo } from '@katanaview/market/wire/protocol'
import { describeDataset } from '@katanaview/market/wire/dataset'
import { CN_INDICES } from '@katanaview/market/wire/cn/market'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { newConnection, openSourceIds } from './connect/connection'
import { serviceSources } from './sources/service-sources'
import { setReplay, startReplay } from './sources/replay'
import { datasetCandidates, datasetProvider, decodeDatasetChoices } from './sources/sources'

const spec = (provider: string) =>
  describeDataset(CN_INDICES, {
    refresh: { kind: 'interval', seconds: 60 },
    origin: { provider, official: false, note: '' },
  })

/** replayDatasets：query 能力上声明回放里也按回放时刻出表（模拟行情那样）；不写是币安、OKX 那样只有行情能回放。 */
function info(id: string, bars: boolean, replayDatasets = false): SourceInfo {
  const capabilities: SourceInfo['capabilities'] = {}
  for (const capability of CAPABILITY_IDS)
    capabilities[capability] =
      bars || capability === 'query' ? { ok: true } : { ok: false, reason: { code: 'source_unsupported', text: '-' } }
  if (replayDatasets) capabilities.query = { ok: true, replay: true }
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

afterEach(() => {
  setReplay(null)
  serviceSources.set([])
  openSourceIds([])
})

describe('自定义数据源跟连接走（#1658）', () => {
  const row = (on: boolean) => ({
    ...newConnection({ id: 'c1', provider: 'custom', name: 'Mine', fields: { source: 'my-indices' } }),
    on,
  })

  it('断开后数据层不再选它，连上又选它；选定了来源的也一样', () => {
    serviceSources.set([info('my-indices', false)])
    const pick = { 'cn.indices': 'service:my-indices' }
    expect(datasetProvider('cn.indices', openSourceIds([row(true)]))?.source).toBe('service:my-indices')
    expect(datasetProvider('cn.indices', openSourceIds([row(false)]))).toBeNull()
    expect(datasetProvider('cn.indices', openSourceIds([row(false)]), pick)).toBeNull()
    expect(datasetCandidates('cn.indices', openSourceIds([row(false)])).map((item) => item.usable)).toEqual([false])
    expect(datasetProvider('cn.indices', openSourceIds([row(true)]), pick)?.source).toBe('service:my-indices')
  })

  it('没有连接行管着的只供表格的源（A 股公开数据那类）照旧服务报了就能用', () => {
    serviceSources.set([info('my-indices', false)])
    expect(datasetProvider('cn.indices', openSourceIds([]))?.source).toBe('service:my-indices')
  })
})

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

describe('数据集跟时间光标走（产品盘点「时间光标」）', () => {
  const replay = (scope: 'single' | 'all') =>
    setReplay(startReplay({ session: 7, scope, owner: 'chart-1', start: 1_000, step: 60_000, speed: 1 }, 2_000))

  /** 取一次表，问的是不是实时的取表方法（datasetProvider 在外面记一笔「最近一次」，函数本身不是同一个）。 */
  const expectLive = async (get: () => ReturnType<typeof datasetProvider>) => {
    const live = vi.fn(async () => ({ source: { provider: 'eastmoney', fallback: false } }) as never)
    const spy = vi.spyOn(serviceSources, 'query').mockReturnValue(live)
    const provider = get()
    spy.mockRestore()
    await provider!.query('cn.indices', {}, new AbortController().signal)
    expect(live).toHaveBeenCalledOnce()
  }

  it('没在回放：取实时的表', async () => {
    serviceSources.set([info('ashare', true)])
    expect(datasetProvider('cn.indices', ['service:ashare'])?.clock).toBe('live')
    await expectLive(() => datasetProvider('cn.indices', ['service:ashare']))
  })

  it('全部图表的回放开着、来源能回放：按回放时刻取（带这一段回放的编号，不是实时那一份）', () => {
    serviceSources.set([info('ashare', true, true)])
    replay('all')
    const provider = datasetProvider('cn.indices', ['service:ashare'])
    expect(provider?.clock).toBe('replay')
    expect(provider?.query).toBe(serviceSources.replayQuery('service:ashare', 7))
    expect(provider?.query).not.toBe(serviceSources.query('service:ashare'))
  })

  it('单图回放只管那张图：表照旧是实时的', () => {
    serviceSources.set([info('ashare', true, true)])
    replay('single')
    expect(datasetProvider('cn.indices', ['service:ashare'])?.clock).toBe('live')
  })

  it('全部图表的回放开着、来源不能回放：照实标出来，界面据此不显示', () => {
    serviceSources.set([info('my-indices', false)])
    replay('all')
    const provider = datasetProvider('cn.indices', openSourceIds([]))
    expect(provider?.clock).toBe('liveDuringReplay')
    expect(serviceSources.replayQuery('service:my-indices', 7)).toBeNull()
  })

  it('行情能回放、数据集不能回放（币安、OKX 的回放里没有 query）：不给回放的取表方法，照实标出来', async () => {
    serviceSources.set([info('ashare', true)])
    replay('all')
    expect(serviceSources.canReplay('service:ashare')).toBe(true)
    expect(serviceSources.replayQuery('service:ashare', 7)).toBeNull()
    const provider = datasetProvider('cn.indices', ['service:ashare'])
    expect(provider?.clock).toBe('liveDuringReplay')
    await expectLive(() => datasetProvider('cn.indices', ['service:ashare']))
  })
})
