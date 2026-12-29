// SPDX-License-Identifier: AGPL-3.0-only
import { CAPABILITY_IDS, type SourceInfo } from '@katanaview/market/wire/protocol'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { chartSources, defaultInstrument, defaultTarget, quickConnectSource } from './quick-connect'
import type { Instrument, Quote24h } from '@katanaview/market/instruments'
import { serviceSources } from '../sources/service-sources'
import { listDataSources } from '../sources/sources'
import type { DataSource } from '../sources/source-types'

function info(id: string, venue: string): SourceInfo {
  return {
    id,
    venues: [venue],
    name: id,
    scope: '开发与测试',
    note: '说明',
    firstTime: 0,
    state: 'ready',
    capabilities: Object.fromEntries(CAPABILITY_IDS.map((capability) => [capability, { ok: true }])),
  }
}

afterEach(() => serviceSources.set([]))

describe('一键连接选哪个数据源', () => {
  it('开发与测试的服务里有模拟行情就连它，不管它排第几；没有就是第一个', () => {
    serviceSources.set([info('public', 'BINANCE'), info('sim', 'SIM')])
    expect(quickConnectSource(listDataSources(), [])?.id).toBe('service:sim')
    serviceSources.set([info('public', 'BINANCE'), info('other', 'OKX')])
    expect(quickConnectSource(listDataSources(), [])?.id).toBe('service:public')
  })

  it('A 股工作区只一键连接能提供沪市行情的数据源', () => {
    serviceSources.set([info('okx', 'OKX')])
    expect(quickConnectSource(listDataSources(), [], true)).toBeNull()
    serviceSources.set([info('okx', 'OKX'), info('ashare', 'XSHG')])
    expect(quickConnectSource(listDataSources(), [], true)?.id).toBe('service:ashare')
  })

  it('只连了其他市场时仍可一键连接沪市，已有沪市行情时不重复连接', () => {
    serviceSources.set([info('okx', 'OKX'), info('ashare', 'XSHG'), info('other', 'XSHG')])
    const sources = listDataSources()
    expect(quickConnectSource(sources, ['service:okx'], true)?.id).toBe('service:ashare')
    expect(quickConnectSource(sources, ['service:okx', 'service:other'], true)).toBeNull()
  })

  it('连着多个沪市源时，只从图表实际供数的源推荐指数', () => {
    serviceSources.set([info('ashare', 'XSHG'), info('other', 'XSHG')])
    const sources = chartSources(listDataSources(), ['service:ashare', 'service:other'], true, 'chart')
    expect(sources.map((source) => source.id)).toEqual(['service:ashare'])
  })

  it('只有其他市场和需要密钥的沪市源时，不能一键连接或直接打开上证指数', async () => {
    serviceSources.set([info('okx', 'OKX'), info('bit', 'XSHG')])
    const sources = listDataSources()
    expect(quickConnectSource(sources, ['service:okx'], true)).toBeNull()
    expect(await defaultTarget(sources[0]!, true)).toBeNull()
  })

  it('只能靠密钥连的数据源不替用户连', () => {
    serviceSources.set([info('bit', 'US'), info('alpaca', 'US')])
    expect(quickConnectSource(listDataSources(), [])).toBeNull()
  })

  it('服务没报数据源：没东西可连，空态保持原样', () => {
    expect(quickConnectSource(listDataSources(), [])).toBeNull()
  })

  it('已经连着任何数据源就不再替用户连：按钮只给「首屏一个都没连」', () => {
    serviceSources.set([info('sim', 'SIM'), info('public', 'BINANCE')])
    expect(quickConnectSource(listDataSources(), ['service:sim'])).toBeNull()
    expect(quickConnectSource(listDataSources(), ['service:public'])).toBeNull()
  })
})

describe('连上之后看哪个品种', () => {
  const source = (directory: DataSource['directory']) => ({ directory }) as DataSource
  it('A 股空图推荐上证指数，其他市场仍推荐比特币永续', async () => {
    const btc = { ref: 'BTCUSDT-PERP.OKX', symbol: 'BTCUSDT', product: 'perp', base: 'BTC', quote: 'USDT' }
    const feed = {
      ...source(async () => ({ instruments: [btc, { ref: '000001.XSHG' }] as Instrument[], quotes: new Map() })),
      venues: ['OKX', 'XSHG'],
    }
    expect(await defaultTarget(feed, true)).toEqual({ ref: '000001.XSHG', label: '上证指数', perp: false })
    expect((await defaultTarget(feed, false))?.ref).toBe(btc.ref)
  })

  it('沪市源的目录只有个股时，空图不提供打不开的上证指数', async () => {
    const feed = {
      ...source(async () => ({ instruments: [{ ref: '600519.XSHG' }] as Instrument[], quotes: new Map() })),
      venues: ['XSHG'],
    }
    expect(await defaultTarget(feed, true)).toBeNull()
  })

  it('取品种目录的第一个', async () => {
    const result = await defaultTarget(
      source(() => Promise.resolve({ instruments: [{ ref: 'A.SIM' }, { ref: 'B.SIM' }] as never, quotes: new Map() })),
    )
    expect(result?.ref).toBe('A.SIM')
  })

  it('目录是空的或取失败：返回 null，让用户自己选，不抛', async () => {
    expect(await defaultTarget(source(() => Promise.resolve({ instruments: [], quotes: new Map() })))).toBeNull()
    expect(await defaultTarget(source(() => Promise.reject(new Error('断了'))))).toBeNull()
  })
})

describe('一键连接默认打开哪个品种', () => {
  const item = (ref: string, base: string, quote: string, product: 'spot' | 'perp') =>
    ({ ref, symbol: ref, base, quote, product }) as Instrument
  const volumes = (entries: Record<string, number>) =>
    new Map(Object.entries(entries).map(([ref, quoteVolume]) => [ref, { quoteVolume }])) as unknown as ReadonlyMap<
      string,
      Quote24h
    >

  it('目录排第一的是冷门现货（BTCPLN）时，不打开它，打开 BTC 的 USDT 永续', () => {
    const list = [
      item('BTCPLN', 'BTC', 'PLN', 'spot'),
      item('ETHUSDT.P', 'ETH', 'USDT', 'perp'),
      item('BTCUSDT.P', 'BTC', 'USDT', 'perp'),
    ]
    expect(defaultInstrument(list, volumes({ BTCPLN: 10, 'ETHUSDT.P': 9e9, 'BTCUSDT.P': 5e9 }))?.ref).toBe('BTCUSDT.P')
  })

  it('没有 BTC 永续：取成交额最大的永续，不取成交额更大的现货', () => {
    const list = [
      item('BTCUSDT', 'BTC', 'USDT', 'spot'),
      item('A.P', 'A', 'USDT', 'perp'),
      item('B.P', 'B', 'USDT', 'perp'),
    ]
    expect(defaultInstrument(list, volumes({ BTCUSDT: 9e9, 'A.P': 1, 'B.P': 2 }))?.ref).toBe('B.P')
  })

  it('没有永续取成交额最大的；没有行情数字取第一个；空目录是 null', () => {
    const list = [item('X', 'X', 'USD', 'spot'), item('Y', 'Y', 'USD', 'spot')]
    expect(defaultInstrument(list, volumes({ X: 1, Y: 2 }))?.ref).toBe('Y')
    expect(defaultInstrument(list, new Map())?.ref).toBe('X')
    expect(defaultInstrument([], new Map())).toBeNull()
  })

  it('币安和 OKX 都没连时，一键连接先连 OKX', () => {
    serviceSources.set([info('binance', 'BINANCE'), info('okx', 'OKX')])
    expect(quickConnectSource(listDataSources(), [])?.id).toBe('service:okx')
  })
})
