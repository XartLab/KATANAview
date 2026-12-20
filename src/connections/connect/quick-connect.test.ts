// SPDX-License-Identifier: AGPL-3.0-only
import { CAPABILITY_IDS, type SourceInfo } from '@katanaview/market/wire/protocol'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { firstSymbol, quickConnectSource } from './quick-connect'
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
  it('取品种目录的第一个', async () => {
    const result = await firstSymbol(
      source(() => Promise.resolve({ instruments: [{ ref: 'A.SIM' }, { ref: 'B.SIM' }] as never, quotes: new Map() })),
    )
    expect(result).toBe('A.SIM')
  })

  it('目录是空的或取失败：返回 null，让用户自己选，不抛', async () => {
    expect(await firstSymbol(source(() => Promise.resolve({ instruments: [], quotes: new Map() })))).toBeNull()
    expect(await firstSymbol(source(() => Promise.reject(new Error('断了'))))).toBeNull()
  })
})
