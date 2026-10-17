// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { connectTestAgent } from '../agent/test-agent'
import { createGateway } from '../execution'
import { createFakeReplayPort, rawPrint } from '../execution/test-port'
import { createLedger } from '../ledger/ledger-store'
import { createMemoryPort } from '../ledger/port'
import { T0 } from '../ledger/test-data'
import type { StoragePort } from './model'
import { createConsoleController } from './store'

// 控制器与 Agent 接口上的交易（决策记录 0006、0016）：Agent 只能读订单与持仓、提交待确认的订单；下单要人接受。

const PERP = 'PERP@t'
const START = T0 + 1000

async function setup() {
  const data = new Map<string, string>()
  const storage: StoragePort = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
  }
  let n = 0
  const ledger = createLedger({
    open: () => Promise.resolve(createMemoryPort()),
    now: () => T0 + 86_400_000,
    newId: () => `i${++n}`,
  })
  await ledger.ready
  const fake = createFakeReplayPort()
  const execution = createGateway({
    ledger,
    storage,
    replay: fake.port,
    specFor: (ref) =>
      ref === PERP
        ? { ref, kind: 'linear', base: 'P', quote: 'USDT', tickSize: '1', contractSize: '1', qtyStep: '0' }
        : null,
  })
  const controller = createConsoleController(storage, ledger, execution)
  return { controller, api: connectTestAgent(controller), fake }
}

describe('Agent 接口：交易', () => {
  it('Agent 手里只有读和提交待确认订单：没有下单、改单、撤单、接受、开关交易锁', async () => {
    const { api } = await setup()
    expect(Object.keys(api.execution).sort()).toEqual(['orders', 'positions', 'status', 'submit'])
  })

  it('提交的订单先待确认，不在订单里；人接受后才下单、成交，Agent 读得到订单与持仓；提交记进操作日志', async () => {
    const { controller, api, fake } = await setup()
    fake.start(1, START)
    const account = controller.execution.openReplayAccount({ name: '回放', currency: 'USDT', instrument: PERP })
    const id = account.ok ? account.id! : ''

    const submitted = api.execution.submit(
      { account: id, instrument: PERP, side: 'buy', type: 'limit', qty: '2', price: '100' },
      '回踩买入',
    )
    expect(submitted).toMatchObject({ ok: true })
    expect(api.execution.status()).toEqual({ locked: false, pending: 1 })
    expect(api.execution.orders({ account: id })).toEqual([])
    expect(api.pending()).toMatchObject([{ kind: 'order', state: 'pending', note: '回踩买入', agent: 'script:test' }])

    // 锁上以后接受不了；解锁后人接受
    controller.execution.setLocked(true)
    expect(api.execution.status().locked).toBe(true)
    expect(controller.execution.acceptPending(submitted.ok ? submitted.id! : '')).toMatchObject({ code: 'locked' })
    controller.execution.setLocked(false)
    expect(controller.execution.acceptPending(submitted.ok ? submitted.id! : '')).toMatchObject({ ok: true })
    expect(api.execution.orders({ account: id })).toMatchObject([{ state: 'working', qty: '2' }])

    fake.feed(PERP, [rawPrint(START + 10, 99, 5)])
    expect(api.execution.orders({ account: id })).toMatchObject([{ state: 'filled', filledQty: '2' }])
    expect(api.execution.positions(id)).toMatchObject([{ qty: '2', avgPrice: '100', last: '99' }])
    expect(api.history()).toMatchObject([{ execution: true, action: { type: 'order.submit' }, result: { ok: true } }])
  })
})
