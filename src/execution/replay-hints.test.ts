// SPDX-License-Identifier: AGPL-3.0-only
import { loadSimDirectory } from '@katanaview/market/sim'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { loadDirectory } from '../connections/sources/data-sources'
import { serviceSources } from '../connections/sources/service-sources'
import { simInfo } from '../connections/service/test-service'
import { appDefaultQty, appSpecFor, defaultQtyFor } from './replay-hints'

// 下单的默认数量照 TradingView 帮助中心 Replay Trading（2026-10-11 读）：1，外汇 1000。

describe('默认下单数量', () => {
  it('外汇 1000，其余 1', () => {
    expect(defaultQtyFor('forex')).toBe('1000')
    for (const category of ['crypto', 'stock', 'futures', 'commodity', '']) expect(defaultQtyFor(category)).toBe('1')
  })
})

describe('品种规格与默认数量来自拉到的品种目录', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    serviceSources.set([])
  })

  const SIM1 = 'SIM1USDT-PERP.SIM'

  it('目录还没到：认不得，规格是 null，数量按 1', () => {
    expect(appSpecFor(SIM1)).toBeNull()
    expect(appDefaultQty('NOPE.NOWHERE')).toBe('1')
  })

  it('目录到了：永续按 U 本位线性合约（不认交易所，#394）；外汇品种默认 1000；目录里没有的品种不认', async () => {
    const directory = loadSimDirectory({ now: () => Date.UTC(2026, 9, 8, 3) })
    const sim1 = directory.instruments.find((item) => item.ref === SIM1)!
    const forex = { ...sim1, ref: 'EURUSD.SIM', category: 'forex' as const }
    const foreign = { ...sim1, ref: 'BTCUSDT@other', venue: 'other' }
    serviceSources.set([simInfo()])
    vi.spyOn(serviceSources.get('service:sim')!, 'directory').mockResolvedValue({
      instruments: [sim1, forex, foreign],
      quotes: new Map(),
    })
    loadDirectory(['service:sim'], true)
    await vi.waitFor(() => expect(appSpecFor(SIM1)).not.toBeNull())
    expect(appSpecFor(SIM1)).toMatchObject({ ref: SIM1, kind: 'linear', base: sim1.base, quote: sim1.quote })
    expect(appDefaultQty('EURUSD.SIM')).toBe('1000')
    expect(appDefaultQty(SIM1)).toBe('1')
    expect(appSpecFor('BTCUSDT@other')).toMatchObject({ ref: 'BTCUSDT@other', kind: 'linear' })
    expect(appSpecFor('ETHUSDT@other')).toBeNull()
  })
})

describe('沪深北股票的默认数量是一手', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    serviceSources.set([])
  })

  it('主板 100 股、科创板 200 股，不是应用默认的 1', async () => {
    const directory = loadSimDirectory({ now: () => Date.UTC(2026, 9, 8, 3) })
    const base = directory.instruments[0]!
    const stock = (ref: string) => {
      const [code, venue] = ref.split('.') as [string, string]
      return {
        ...base,
        ref,
        code,
        symbol: code,
        venue,
        category: 'stocks' as const,
        product: 'spot' as const,
        ...(code.startsWith('688') ? { board: 'star' as const } : {}),
      }
    }
    serviceSources.set([simInfo()])
    vi.spyOn(serviceSources.get('service:sim')!, 'directory').mockResolvedValue({
      instruments: [stock('600519.XSHG'), stock('688981.XSHG')],
      quotes: new Map(),
    })
    loadDirectory(['service:sim'], true)
    await vi.waitFor(() => expect(appDefaultQty('600519.XSHG')).toBe('100'))
    expect(appDefaultQty('688981.XSHG')).toBe('200')
  })
})
