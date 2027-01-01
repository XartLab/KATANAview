// SPDX-License-Identifier: AGPL-3.0-only
import type { KeyboardEvent } from 'react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import { rawPrint } from '@katanaview/execution/testing'
import { setReplay, startReplay } from '../../connections/sources/replay'
import { activateLocale } from '../../i18n/i18n'
import type { ConfirmRequest } from '../kit/order/confirm-rule'
import type { PanelHost } from '../kit/host'
import type { MenuEntry, PanelContext } from '../kit/types'
import { handleChartKeyDown, type ChartKeyDownDeps } from '../chart/parts/chart-keydown'
import { placeMarket } from '../chart/trade/trade-actions'
import { tradeLineEntries } from '../chart/trade/trade-menu'
import { isLive, POSITION_LINE } from '../chart/trade/trade-overlay'
import { tradeRig } from './panel-trading-fixture'
import { disposeEnvs, ordersOf, PERP, t, tradeEnv } from '../chart/trade/trade-test-env'

// 撤到止损要确认，只撤普通挂单不问（#3677）。行情是测试放的逐笔，网关与台账是真的。

const CHART = 'chart-1'
beforeAll(() => activateLocale('zh-CN'))
afterEach(() => {
  setReplay(null)
  disposeEnvs()
})

async function setup() {
  const env = await tradeEnv()
  env.fake.feed(PERP, [rawPrint(t(1), 100, 9)])
  await env.settle()
  setReplay(startReplay({ session: 1, scope: 'single', owner: CHART, start: t(0), step: 60_000, speed: 1 }, 0))
  const host = {
    execution: env.gateway,
    ledger: env.ledger,
    store: { get: () => ({ prefs: { confirmAbove: '' } }) },
  } as unknown as PanelHost
  const opened: ConfirmRequest[] = []
  const ctx = {
    instance: { id: CHART, symbol: PERP },
    settings: { orderQty: 0 },
    openPanelDialog: (name: string, params: unknown) => {
      expect(name).toBe('orderConfirm')
      opened.push(params as ConfirmRequest)
    },
  } as unknown as PanelContext
  const scope = { accountId: env.account, instrument: PERP }
  await placeMarket(env.gateway, scope, 'buy', '1')
  env.fake.feed(PERP, [rawPrint(t(2), 100, 9)])
  await env.settle()
  await env.gateway.setProtection(env.account, PERP, { takeProfit: '110', stopLoss: '90' })
  await env.gateway.place({ account: env.account, instrument: PERP, side: 'buy', type: 'limit', qty: '1', price: '94' })
  await env.settle()
  const live = () =>
    ordersOf(env.ledger)
      .filter(isLive)
      .map((order) => order.price ?? order.stopPrice)
      .map(Number)
      .sort((a, b) => a - b)
  return { ...env, host, ctx, opened, live }
}

function press(host: PanelHost, ctx: PanelContext, key: string) {
  const event = {
    key,
    code: `Key${key.toUpperCase()}`,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    currentTarget: { contains: () => true },
    target: { closest: () => null },
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
  }
  const deps = { ctx, host, typing: { isOpen: () => false }, readout: { on: false }, reviewing: false }
  handleChartKeyDown(event as unknown as KeyboardEvent, deps as unknown as ChartKeyDownDeps)
}

const menu = (host: PanelHost, ctx: PanelContext, label: string) =>
  (tradeLineEntries(host, ctx, POSITION_LINE) as Extract<MenuEntry, { type: 'item' }>[])
    .find((entry) => entry.label === label)!
    .onSelect()

describe('图上批量撤单', () => {
  it.each([
    ['按 X', (host: PanelHost, ctx: PanelContext) => press(host, ctx, 'x'), 1, [94, 110]],
    ['按 E', (host: PanelHost, ctx: PanelContext) => press(host, ctx, 'e'), 3, []],
    ['菜单撤全部挂单', (host: PanelHost, ctx: PanelContext) => menu(host, ctx, '撤全部挂单'), 3, []],
    ['菜单撤全部卖单', (host: PanelHost, ctx: PanelContext) => menu(host, ctx, '撤全部卖单'), 2, [94]],
  ])('%s 会撤到止损：先问，取消不发撤单，确认才发', async (_name, act, total, after) => {
    const { host, ctx, opened, live, settle } = await setup()
    act(host, ctx)
    await settle()
    expect(opened).toHaveLength(1)
    expect(opened[0]!.lines[0]).toBe(`${PERP} 撤 ${total} 张挂单，其中 1 张是止损`)
    // 取消就是什么都不做
    expect(opened[0]!.cancel).toBeUndefined()
    expect(live()).toEqual([90, 94, 110])
    opened[0]!.run()
    await settle()
    expect(live()).toEqual(after)
  })

  it('框开着时新挂的止损不跟着撤：只撤框里数过的那几张', async () => {
    const { host, ctx, opened, live, settle, gateway, account } = await setup()
    press(host, ctx, 'x')
    await gateway.place({ account, instrument: PERP, side: 'sell', type: 'stop', qty: '1', stopPrice: '85' })
    await settle()
    expect(live()).toEqual([85, 90, 94, 110])
    opened[0]!.run()
    await settle()
    expect(live()).toEqual([85, 94, 110])
  })

  it('交易所同步来、认不出类型的单按止损处理：先问并注明类型未知', async () => {
    const { host, ctx, opened, live, settle } = await setup()
    const synced = {
      id: 'ext',
      instrument: PERP,
      side: 'buy',
      type: 'limit',
      state: 'working',
      filledQty: '0',
      exchangeOrderId: '123',
      by: 'external',
    }
    const ledger = { ...host.ledger, queryAll: ({ kind }: { kind: string }) => (kind === 'orders' ? [synced] : []) }
    press({ ...host, ledger } as unknown as PanelHost, ctx, 'z')
    await settle()
    expect(opened).toHaveLength(1)
    expect(opened[0]!.title).toBe('撤单可能撤掉止损')
    expect(opened[0]!.lines.slice(0, 2)).toEqual([
      `${PERP} 撤 1 张挂单`,
      '类型未知 1 张（交易所同步来的单，可能是止损）',
    ])
    expect(live()).toEqual([90, 94, 110])
  })

  it.each([
    ['按 Z', (host: PanelHost, ctx: PanelContext) => press(host, ctx, 'z'), [90]],
    ['菜单撤全部买单', (host: PanelHost, ctx: PanelContext) => menu(host, ctx, '撤全部买单'), [90, 110]],
  ])('%s 碰不到止损：不问，直接撤', async (_name, act, after) => {
    const { host, ctx, opened, live, settle } = await setup()
    act(host, ctx)
    await settle()
    expect(opened).toHaveLength(0)
    expect(live()).toEqual(after)
  })
})

describe('快捷交易与盘口两边的 ×', () => {
  it('会撤到止损时不直接发，只撤普通挂单直接发', () => {
    const guarded = tradeRig(vi, false, undefined, '', 'paper', undefined, false, true)
    guarded.trading.cancelAll()
    guarded.trading.cancelSide('sell')
    expect(guarded.execution.cancelAll).not.toHaveBeenCalled()
    // 买单那一边只有限价单
    guarded.trading.cancelSide('buy')
    expect(guarded.execution.cancelAll).toHaveBeenCalledExactlyOnceWith('paper', 'okx:BTCUSDT.P', { side: 'buy' })
    const plain = tradeRig(vi)
    plain.trading.cancelAll()
    expect(plain.execution.cancelAll).toHaveBeenCalledExactlyOnceWith('paper', 'okx:BTCUSDT.P', {})
  })
})
