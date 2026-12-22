// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { draftAccountOf } from './use-trade-scope'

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
