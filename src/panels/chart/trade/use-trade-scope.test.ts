// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import type { Account } from '@katanaview/ledger'
import type { PanelHost } from '../../kit/host'
import { chartPickedAccount, draftAccountOf } from './use-trade-scope'

const simulation = { id: 'demo', source: 'sim', positionMode: 'netting' } as const
const scope = { accountId: 'demo', instrument: 'BTCUSDT.P' }

it('模拟交易所净仓尚无仓位也能预览，双向、实盘、无可交易账户不能预览', () => {
  expect(draftAccountOf(simulation, false, null)).toBe('demo')
  expect(draftAccountOf({ ...simulation, positionMode: 'hedge' }, false, null)).toBeNull()
  expect(draftAccountOf({ ...simulation, source: 'live' }, false, null)).toBeNull()
  expect(draftAccountOf(null, false, scope)).toBeNull()
})

it('跟随回放只接同一回放账户，平时的模拟盘不能穿透', () => {
  const paper = { ...simulation, source: 'paper' } as const
  const replay = { ...simulation, source: 'replay' } as const
  expect(draftAccountOf(replay, true, scope)).toBe('demo')
  expect(draftAccountOf(replay, true, { ...scope, accountId: 'other' })).toBeNull()
  expect(draftAccountOf(simulation, true, null)).toBeNull()
  expect(draftAccountOf(paper, true, scope)).toBeNull()
  expect(draftAccountOf(paper, false, scope)).toBe('demo')
})

it('交易所账户能在它那一家的图上直接下单；别家的品种、回放账户、断开的账户不给', () => {
  const okx = { id: 'okx', source: 'sim', external: { provider: 'okx', ref: 'demo' } } as Account
  const live = { ...okx, id: 'live', source: 'live' } as Account
  const replay = { id: 'replay', source: 'replay', external: null } as Account
  const host = (...ids: string[]) =>
    ({ execution: { tradable: (item: Account) => ids.includes(item.id) } }) as unknown as Pick<PanelHost, 'execution'>
  const all = [okx, live, replay]
  const on = host('okx', 'live')
  expect(chartPickedAccount(on, all, 'okx', 'BTCUSDT-PERP.OKX')?.id).toBe('okx')
  expect(chartPickedAccount(on, all, 'live', 'BTCUSDT-PERP.OKX')?.id).toBe('live')
  expect(chartPickedAccount(on, all, 'okx', 'BTCUSDT-PERP.BINANCE')).toBeNull()
  expect(chartPickedAccount(on, all, 'okx', null)).toBeNull()
  expect(chartPickedAccount(host('replay'), all, 'replay', 'BTCUSDT-PERP.OKX')).toBeNull()
  expect(chartPickedAccount(host(), all, 'okx', 'BTCUSDT-PERP.OKX')).toBeNull()
})
