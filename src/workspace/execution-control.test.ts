// SPDX-License-Identifier: AGPL-3.0-only
import { createServiceSources, serviceSources } from '../connections/sources/service-sources'
import { simWire } from '../connections/service/test-service'
import { withServiceConnections } from './monitors/test-connections'
import { publishCapabilities } from '../connections/connect/connection-capabilities'
import { vi, afterEach, describe, expect, it } from 'vite-plus/test'
import { connectTestAgent } from '../agent/test-agent'
import { rawPrint } from '@katanaview/execution/testing'
import { PERP, START, tradingEnv, type TradingEnv } from '../execution/test-env'
import type { StoragePort } from './model'
import { createConsoleController } from './store'

// 控制器与 Agent 接口上的交易（决策记录 0006、0016、0029）：Agent 只能读订单与持仓、提交待确认的订单；下单要人接受。
// 订单、锁、待确认队列都在服务里（内存里的交易主机），控制器经执行客户端发命令。

let env: TradingEnv
afterEach(() => env?.dispose())

async function setup(options: Parameters<typeof tradingEnv>[0] = {}) {
  const data = new Map<string, string>()
  const storage: StoragePort = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
  }
  env = await tradingEnv(options)
  const controller = createConsoleController(storage, env.ledger, env.client)
  return { controller, api: connectTestAgent(controller), fake: env.fake, settle: env.settle }
}

describe('Agent 接口：交易', () => {
  it('Agent 手里只能读和提交申请，不能直接交易、接受或开关交易锁', async () => {
    const { api } = await setup()
    expect(Object.keys(api.execution).sort()).toEqual([
      'connections',
      'orders',
      'positions',
      'requestCancel',
      'requestClose',
      'requestPaperCycle',
      'search',
      'status',
      'submit',
    ])
  })

  it('Agent 查连接、搜索、切图、申请挂单撤单、成交和平仓，确认时重验仓位', async () => {
    const wire = simWire()
    const sources = createServiceSources(wire)
    sources.set([wire.info])
    using listing = vi.spyOn(serviceSources, 'list').mockImplementation(sources.list)
    const tapes = new Set<(prints: ReturnType<typeof rawPrint>[]) => void>()
    let now = START
    const ref = 'SIM1USDT-PERP.SIM'
    const { controller, api, settle } = await setup({
      now: () => now,
      specs: {
        [ref]: { ref, kind: 'linear', base: 'SIM1', quote: 'USDT', tickSize: '1', contractSize: '1', qtyStep: '0' },
      },
      paper: {
        feed: {
          now: () => now,
          tape: (_, cb) => {
            tapes.add(cb)
            return () => void tapes.delete(cb)
          },
        },
        rules: {
          market: () => 'crypto',
          ashare: () => {
            throw new Error('unexpected A-share')
          },
          settled: () => null,
          sealed: () => null,
        },
      },
    })
    withServiceConnections(controller, [])
    controller.setConnection('service:sim', true)
    publishCapabilities(controller, [
      {
        provider: 'sim',
        env: 'demo',
        venues: ['SIM'],
        preferred: false,
        market: { state: 'connected' },
        account: { state: 'missingCredentials' },
        trading: { state: 'unconfigured' },
      },
    ])
    const e = api.execution
    expect(e.connections()).toMatchObject({ locked: false, connections: [{ venues: ['SIM'] }] })
    const reader = connectTestAgent(controller, { name: 'reader', levels: { tradeRead: 'deny' } })
    expect(() => reader.execution.connections()).toThrow()
    expect(await reader.execution.search('SIM1')).toMatchObject({
      unavailable: 0,
      matches: expect.arrayContaining([expect.objectContaining({ ref })]),
    })
    const selected = (await e.search('SIM1')).matches.find((item) => item.ref === ref)
    expect(listing).toHaveBeenCalled()
    expect(selected).toBeDefined()
    const chart = controller.addWidget(
      controller.store.state.workspace.activeWorkspaceId,
      controller.activeWorkspace().layout.focusedPaneId,
      'chart',
    )!
    const chartSymbol = () =>
      api
        .describe()
        .workspaces.flatMap((workspace) => workspace.panes.flatMap((pane) => pane.widgets))
        .find((widget) => widget.id === chart)?.symbol
    const other = (await e.search('')).matches.find((item) => item.ref !== ref)!
    expect(api.exec(chart, { type: 'symbol', symbol: other.ref })).toMatchObject({ ok: true })
    expect(chartSymbol()).toBe(other.ref)
    expect(api.exec(chart, { type: 'symbol', symbol: selected!.ref })).toMatchObject({ ok: true })
    expect(chartSymbol()).toBe(ref)
    const opened = await controller.execution.openPaperAccount({
      name: '练习',
      market: 'crypto',
      initialCash: '100000',
      slippageBps: '0',
    })
    if (!opened.ok) throw new Error(opened.message)
    const account = opened.id!
    await settle()
    const confirm = async (kind: string, request: { ok: boolean; id?: string }) => {
      expect(request).toMatchObject({ ok: true })
      await settle()
      expect(await controller.acceptPending(kind + ':' + request.id)).toMatchObject({ ok: true })
      await settle()
    }
    const tick = async () => {
      now += 1000
      for (const send of tapes) send([rawPrint(now, 100, 10)])
      await settle()
    }
    const buy = { account, instrument: ref, side: 'buy', qty: '2' } as const
    await confirm('order', await e.submit({ ...buy, type: 'limit', price: '90' }))
    const orders = () => e.orders({ account }) as { id: string; state: string }[]
    const cancel = await e.requestCancel(account, orders()[0].id)
    expect(orders()[0].state).toBe('working')
    await confirm('action', cancel)
    expect(orders()[0].state).toBe('canceled')
    await confirm('order', await e.submit({ ...buy, type: 'market' }))
    await tick()
    expect(e.positions(account)).toMatchObject([{ qty: '2' }])
    const stale = await e.requestClose(account, ref, '2')
    await confirm('order', await e.submit({ ...buy, type: 'market' }))
    await tick()
    expect(await controller.acceptPending('action:' + ('id' in stale && stale.id))).toMatchObject({ ok: false })
    expect(e.positions(account)).toMatchObject([{ qty: '4' }])
    await confirm('action', await e.requestClose(account, ref, '4'))
    await tick()
    expect(e.positions(account)).toMatchObject([{ instrument: ref, qty: '0' }])
    expect(orders().filter((item) => item.state === 'filled')).toHaveLength(3)
  })

  it('提交的订单先待确认，不在订单里；人接受后才下单、成交，Agent 读得到订单与仓位；提交记进操作日志', async () => {
    const { controller, api, fake, settle } = await setup()
    const id = await env.openReplay()

    const submitted = await api.execution.submit(
      { account: id, instrument: PERP, side: 'buy', type: 'limit', qty: '2', price: '100' },
      '回踩买入',
    )
    expect(submitted).toMatchObject({ ok: true })
    await settle()
    expect(api.execution.status()).toEqual({ locked: false, pending: 1 })
    expect(api.execution.orders({ account: id })).toEqual([])
    expect(api.pending()).toMatchObject([{ kind: 'order', state: 'pending', note: '回踩买入', agent: 'script:test' }])

    // 锁上以后，增加仓位的单接受不了；解锁后人接受
    await controller.execution.setLocked(true)
    await settle()
    expect(api.execution.status().locked).toBe(true)
    expect(await controller.execution.acceptPending(submitted.ok ? submitted.id! : '')).toMatchObject({ ok: false })
    await controller.execution.setLocked(false)
    expect(await controller.execution.acceptPending(submitted.ok ? submitted.id! : '')).toMatchObject({ ok: true })
    await settle()
    expect(api.execution.orders({ account: id })).toMatchObject([{ state: 'working', qty: '2' }])

    fake.feed(PERP, [rawPrint(START + 10, 99, 5)])
    await settle()
    expect(api.execution.orders({ account: id })).toMatchObject([{ state: 'filled', filledQty: '2' }])
    expect(api.execution.positions(id)).toMatchObject([{ qty: '2', avgPrice: '100', last: '99' }])
    expect(api.history()).toMatchObject([{ execution: true, action: { type: 'order.submit' }, result: { ok: true } }])
  })
})
