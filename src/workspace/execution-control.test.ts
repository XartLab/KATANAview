// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { connectTestAgent } from '../agent/test-agent'
import { rawPrint } from '@katanaview/execution/testing'
import { PERP, START, tradingEnv, type TradingEnv } from '../execution/test-env'
import type { StoragePort } from './model'
import { createConsoleController } from './store'

// 控制器与 Agent 接口上的交易（决策记录 0006、0016、0029）：Agent 只能读订单与持仓、提交待确认的订单；下单要人接受。
// 订单、锁、待确认队列都在服务里（内存里的交易主机），控制器经执行客户端发命令。

let env: TradingEnv
afterEach(() => env?.dispose())

async function setup() {
  const data = new Map<string, string>()
  const storage: StoragePort = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
  }
  env = await tradingEnv()
  const controller = createConsoleController(storage, env.ledger, env.client)
  return { controller, api: connectTestAgent(controller), fake: env.fake, settle: env.settle }
}

describe('Agent 接口：交易', () => {
  it('Agent 手里只有读和提交待确认订单：没有下单、改单、撤单、接受、开关交易锁', async () => {
    const { api } = await setup()
    expect(Object.keys(api.execution).sort()).toEqual(['connections', 'orders', 'positions', 'status', 'submit'])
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
