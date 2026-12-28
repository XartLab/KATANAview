// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import type { AssetRow, InstrumentRow } from '@katanaview/market/instruments'
import { newConnection } from './connection'
import type { Channel, ChannelStatus } from './connection-state'
import {
  connectionCapabilities,
  preferBoundMarkets,
  publishCapabilities,
  readCapabilities,
} from './connection-capabilities'

const channel = (status: ChannelStatus): Channel => ({ status, led: 'off', text: '', detail: 'private' })
const ready = channel({ kind: 'connected', stale: false })

it('公开行情、账户与交易分别判定，未填密钥或过期不优先，断开后不再返回', () => {
  const item = { ...newConnection({ id: 'x', provider: 'okx', name: 'private' }), on: true }
  const rows = (account: Channel) =>
    connectionCapabilities(
      [item, { ...item, on: false }],
      new Map([['x', { market: ready, account, trading: channel({ kind: 'manual' }) }]]),
      [{ id: 'service:okx', venues: ['OKX'] }],
    )
  const publicOnly = rows(channel({ kind: 'unconfigured', noCredentials: true, reason: 'private' }))
  expect(publicOnly).toHaveLength(1)
  expect(publicOnly[0]).toMatchObject({
    preferred: false,
    account: { state: 'missingCredentials' },
    market: { state: 'connected' },
  })
  expect(JSON.stringify(publicOnly)).not.toContain('private')
  expect(rows(channel({ kind: 'connected', stale: true }))[0].preferred).toBe(false)
  const owner = {}
  const stop = publishCapabilities(owner, rows(ready))
  expect(readCapabilities(owner)[0]).toMatchObject({ preferred: true, venues: ['OKX'], trading: { state: 'manual' } })
  expect(readCapabilities({})).toEqual([])
  stop()
  expect(readCapabilities(owner)).toEqual([])
})

it('优先已绑定的同合约，现货、计价币和原始目录不变', () => {
  const make = (venue: string, product = 'perpetual', quote = 'USDT') =>
    ({ instrument: { venue, code: 'BTCUSDT', product, quote }, quote: null }) as InstrumentRow
  const row = {
    base: 'BTC',
    category: 'crypto',
    volume: 0,
    instruments: [make('A'), make('B', 'spot'), make('C', 'perpetual', 'USD'), make('D')],
  } as AssetRow
  const input = [row]
  expect(preferBoundMarkets(input, '')).toBe(input)
  expect(preferBoundMarkets(input, 'B,C,D')[0].instruments.map((x) => x.instrument.venue)).toEqual(['D', 'B', 'C', 'A'])
  expect(row.instruments[0].instrument.venue).toBe('A')
})
