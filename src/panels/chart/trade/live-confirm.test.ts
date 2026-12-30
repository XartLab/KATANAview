// SPDX-License-Identifier: AGPL-3.0-only
import { createStore } from '@tanstack/react-store'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import { activateLocale } from '../../../i18n/i18n'
import type { PanelHost } from '../../kit/host'
import type { PanelContext } from '../../kit/types'
import { requestPositionAction } from '../../ledger-tables/position-action'
import { tradeOrderEntries } from './trade-menu'

// 实盘账户、确认门槛空着（默认）：新单和反手一律先确认；模拟账户和平仓照旧直接做（#3625）。

const PERP = 'BTCUSDT-PERP.OKX'

beforeAll(() => activateLocale('zh-CN'))
afterEach(() => vi.restoreAllMocks())

function setup(source: 'live' | 'sim') {
  const account = { id: 'a1', name: '账户', source, external: { provider: 'okx', ref: 'okx:1' } }
  const queryAll = (request: { kind: string }) => (request.kind === 'accounts' ? [account] : [])
  const ok = async () => ({ ok: true })
  const execution = {
    place: vi.fn(ok),
    close: vi.fn(ok),
    reverse: vi.fn(ok),
    replayAccount: () => null,
    tradable: () => true,
    positions: () => [{ accountId: 'a1', instrument: PERP, leg: 'net', qty: '1', last: '100', avgPrice: '100' }],
  }
  const dialogs: string[] = []
  const host = {
    ledger: { store: createStore({ version: 1, status: 'ready' }), query: queryAll, queryAll },
    store: { get: () => ({ prefs: { confirmAbove: '', tradeAccount: 'a1' } }) },
    execution,
  } as unknown as PanelHost
  const ctx = {
    instance: { id: 'chart-1', symbol: PERP },
    settings: { orderQty: 1 },
    openPanelDialog: (name: string) => dialogs.push(name),
  } as unknown as PanelContext
  return { host, ctx, execution, dialogs }
}

const menuBuy = (env: ReturnType<typeof setup>) => {
  const entry = tradeOrderEntries(env.host, env.ctx, 90, 100, false).find(
    (item) => item.type === 'item' && item.label.startsWith('买入'),
  )
  if (entry?.type !== 'item') throw new Error('菜单里没有买入')
  entry.onSelect()
}

describe('实盘账户，确认门槛空着', () => {
  it('图上菜单下新单：先弹确认，不发单', () => {
    const env = setup('live')
    menuBuy(env)
    expect(env.dialogs).toEqual(['orderConfirm'])
    expect(env.execution.place).not.toHaveBeenCalled()
  })

  it('反手：先弹确认，不发单', () => {
    const env = setup('live')
    requestPositionAction(env.host, env.ctx, { accountId: 'a1', instrument: PERP, leg: 'net' }, 'reverse')
    expect(env.dialogs).toEqual(['close'])
    expect(env.execution.reverse).not.toHaveBeenCalled()
  })

  it('平仓不加确认', () => {
    const env = setup('live')
    requestPositionAction(env.host, env.ctx, { accountId: 'a1', instrument: PERP, leg: 'net' }, 'close')
    expect(env.dialogs).toEqual([])
    expect(env.execution.close).toHaveBeenCalledOnce()
  })

  it('交易所模拟账户照旧直接做', () => {
    const env = setup('sim')
    menuBuy(env)
    requestPositionAction(env.host, env.ctx, { accountId: 'a1', instrument: PERP, leg: 'net' }, 'reverse')
    expect(env.dialogs).toEqual([])
    expect(env.execution.place).toHaveBeenCalledOnce()
    expect(env.execution.reverse).toHaveBeenCalledOnce()
  })
})
