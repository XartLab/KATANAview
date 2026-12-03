// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { connectTestAgent } from '../agent/test-agent'
import { type TradeInput } from '@katanaview/ledger'
import { BTC_PERP, trade } from '@katanaview/ledger/testing'
import { PERP, tradingEnv, type TradingEnv } from '../execution/test-env'
import type { StoragePort } from './model'
import { PENDING_TIMEOUT_MS } from './proposals'
import { createConsoleController } from './store'

// 顶栏「待确认」背后的合并读与人的接受 / 拒绝（决策记录 0018、0029）：订单、台账补录、其余动作三种待确认读成同一种 PendingItem，
// 人在界面里按 id 接受或拒绝，各走各的执行（动作现在才做、订单的队列和下单都在服务里、批次入账）。

let env: TradingEnv
afterEach(() => env?.dispose())

async function setup() {
  const data = new Map<string, string>()
  const storage: StoragePort = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
  }
  env = await tradingEnv()
  const { ledger, client: execution, settle } = env
  const controller = createConsoleController(storage, ledger, execution)
  const agent = connectTestAgent(controller, { name: 'q' })
  // 三种都「先问」：改面板的动作、台账补录、订单。
  controller.setAgentGrant('script:q', { levels: { panels: 'ask', watch: 'ask', ledgerWrite: 'ask', orders: 'ask' } })
  const replayId = await env.openReplay()
  const manual = controller.ledgerAction({ type: 'account.create', name: '手工', currency: 'USDT' }) as { id: string }
  controller.ledgerAction({ type: 'instrument.upsert', spec: BTC_PERP })
  const widgetId = controller.addWidget(
    controller.activeWorkspace().id,
    controller.activeWorkspace().layout.focusedPaneId,
    'chart',
  )!
  // 改的是切走了的工作区里的面板：当前工作区的会试穿（决策记录 0037），这里看的是待确认。
  controller.createWorkspace('elsewhere')
  const submitAll = async () => {
    const action = agent.exec(widgetId, { type: 'tool', id: 'screenshot', hidden: true }) as { id: string }
    const order = (await agent.execution.submit(
      { account: replayId, instrument: PERP, side: 'buy', type: 'limit', qty: '2', price: '100' },
      '回踩买入',
    )) as { id: string }
    await settle()
    const rows = [trade(1, 'buy', '1', '100'), trade(2, 'sell', '1', '110')] as TradeInput[]
    const batch = agent.ledger.action({ type: 'trade.add', account: manual.id, trades: rows }) as { batchId: string }
    return { action: `action:${action.id}`, order: `order:${order.id}`, batch: `batch:${batch.batchId}` }
  }
  return { controller, agent, widgetId, submitAll, replayId, settle }
}

const hidden = (controller: Awaited<ReturnType<typeof setup>>['controller'], id: string) =>
  (
    controller.store.state.workspace.workspaces[0].layout.panes.flatMap((pane) => pane.widgets).find((w) => w.id === id)
      ?.config.toolbar as { hidden?: string[] } | undefined
  )?.hidden ?? []

describe('待确认：合并读', () => {
  it('三种读成同一种 PendingItem，最新的在前，带上是哪个 Agent、哪项资源', async () => {
    const { controller, submitAll } = await setup()
    const ids = await submitAll()
    const items = controller.pendingItems()
    expect(items.map((item) => item.id).sort()).toEqual([ids.action, ids.batch, ids.order].sort())
    for (const item of items) expect(item).toMatchObject({ agent: 'script:q', agentName: 'q', state: 'pending' })
    const byId = Object.fromEntries(items.map((item) => [item.id, item]))
    expect(byId[ids.action]).toMatchObject({ kind: 'action', resource: 'panels' })
    expect(byId[ids.order]).toMatchObject({ kind: 'order', resource: 'orders', note: '回踩买入' })
    expect(byId[ids.order].summary).toContain('买入 2 PERP@t')
    expect(byId[ids.batch]).toMatchObject({ kind: 'batch', resource: 'ledgerWrite' })
  })
})

describe('待确认：人接受与拒绝', () => {
  it('接受：动作现在才执行、订单下到 Gateway、批次入账；之后不再是「在等」', async () => {
    const { controller, agent, widgetId, submitAll, settle } = await setup()
    const ids = await submitAll()
    expect(hidden(controller, widgetId)).toEqual([])

    expect(await controller.acceptPending(ids.action)).toMatchObject({ ok: true })
    expect(hidden(controller, widgetId)).toEqual(['screenshot'])
    expect(await controller.acceptPending(ids.order)).toMatchObject({ ok: true, message: '已下单' })
    await settle()
    expect(agent.execution.orders({})).toMatchObject([{ state: 'working', qty: '2' }])
    expect(await controller.acceptPending(ids.batch)).toMatchObject({ ok: true })

    expect(controller.pendingItems().filter((item) => item.state === 'pending')).toEqual([])
    // 已经处理过的不能再接受
    expect(await controller.acceptPending(ids.action)).toMatchObject({ ok: false })
    expect(await controller.acceptPending(ids.order)).toMatchObject({ ok: false })
  })

  it('拒绝：什么都不执行，写明原因；订单标未下单，批次去掉', async () => {
    const { controller, agent, widgetId, submitAll, settle } = await setup()
    const ids = await submitAll()
    expect(await controller.rejectPending(ids.action)).toMatchObject({ ok: true })
    expect(await controller.rejectPending(ids.order)).toMatchObject({ ok: true })
    expect(await controller.rejectPending(ids.batch)).toMatchObject({ ok: true })
    await settle()
    expect(hidden(controller, widgetId)).toEqual([])
    expect(agent.execution.orders({})).toEqual([])
    expect(agent.pending().map((item) => [item.kind, item.state, item.outcome])).toEqual(
      expect.arrayContaining([
        ['action', 'rejected', '人拒绝了'],
        ['order', 'rejected', '人拒绝了'],
      ]),
    )
    expect(controller.pendingItems().filter((item) => item.state === 'pending')).toEqual([])
  })

  it('交易锁上时，开仓的订单接受不了，动作不受影响；认不得的 id 返回失败', async () => {
    const { controller, submitAll, settle } = await setup()
    const ids = await submitAll()
    await controller.execution.setLocked(true)
    await settle()
    expect(await controller.acceptPending(ids.order)).toMatchObject({ ok: false })
    expect(controller.pendingItems().find((item) => item.id === ids.order)).toMatchObject({ state: 'pending' })
    expect(await controller.acceptPending(ids.action)).toMatchObject({ ok: true })
    expect(await controller.acceptPending('nope:1')).toMatchObject({ ok: false })
    expect(await controller.acceptPending('batch:missing')).toMatchObject({ ok: false })
  })
})

// 超时自动撤（#2378，TSP H04）：「功能不在就会失败」——把 store.ts 的 expirePending 里 decidePending 那一行去掉，下面头一条红（还在等）。
describe('待确认：超时自动撤回', () => {
  // 动作的提交时刻取页面的时钟，订单与批次取测试环境的固定时钟（比现在早）：「没到点」取固定时钟起算，「到点」取现在起算。
  const later = (ms: number) => Date.now() + ms
  const fixedClock = (controller: Awaited<ReturnType<typeof setup>>['controller']) =>
    Math.min(...controller.pendingItems().map((item) => item.submittedAt))

  it('没到点的不动；到点的只撤动作，原因写明是超时、Agent 读得到；订单与台账补录不动，留给人和服务端', async () => {
    const { controller, agent, widgetId, submitAll, settle } = await setup()
    const ids = await submitAll()
    expect(await controller.expirePending(fixedClock(controller) + PENDING_TIMEOUT_MS - 60_000)).toBe(0)
    expect(controller.pendingItems().filter((item) => item.state === 'pending')).toHaveLength(3)

    expect(await controller.expirePending(later(PENDING_TIMEOUT_MS))).toBe(1)
    await settle()
    expect(
      controller
        .pendingItems()
        .filter((item) => item.state === 'pending')
        .map((item) => item.id)
        .sort(),
    ).toEqual([ids.batch, ids.order].sort())
    expect(hidden(controller, widgetId)).toEqual([])
    const outcomes = Object.fromEntries(agent.pending().map((item) => [item.kind, [item.state, item.outcome]]))
    expect(outcomes.action).toEqual(['rejected', '超过 10 分钟没人处理，已自动撤回'])
    expect(outcomes.order?.[0]).toBe('pending')
    // 台账补录还在、还能由人接受（它是会计记录，不自动去掉）
    expect(await controller.acceptPending(ids.batch)).toMatchObject({ ok: true })
    // 撤回了就不能再接受
    expect(await controller.acceptPending(ids.action)).toMatchObject({ ok: false })
    // 再查一遍没有新的可撤（幂等，开着几个标签页各查也不要紧）
    expect(await controller.expirePending(later(PENDING_TIMEOUT_MS))).toBe(0)
  })

  it('人已经处理过的不算：先接受的动作还是接受，不会被改成超时撤回', async () => {
    const { controller, widgetId, submitAll } = await setup()
    const ids = await submitAll()
    expect(await controller.acceptPending(ids.action)).toMatchObject({ ok: true })
    expect(await controller.expirePending(later(PENDING_TIMEOUT_MS))).toBe(0)
    expect(hidden(controller, widgetId)).toEqual(['screenshot'])
    expect(controller.pendingItems().find((item) => item.id === ids.action)).toMatchObject({ state: 'accepted' })
  })
})

describe('待确认：改杠杆、改保证金模式（决策记录 0026）', () => {
  it('Agent 提交的改杠杆读成同一种 PendingItem（kind: order），人接受才真改；拒绝不改', async () => {
    const { controller, replayId, settle } = await setup()
    const setting = async () => {
      const result = await controller.execution.margin.setting(replayId, PERP)
      return result.ok && 'setting' in result ? result.setting : null
    }
    const queued = await controller.execution.submitPendingMargin(
      { kind: 'leverage', account: replayId, instrument: PERP, leverage: 5 },
      '降一降',
      'script:q',
    )
    const id = `order:${queued.ok ? queued.id : ''}`
    await settle()
    expect(controller.pendingItems()).toMatchObject([
      {
        id,
        kind: 'order',
        resource: 'orders',
        agent: 'script:q',
        state: 'pending',
        note: '降一降',
        summary: 'PERP@t 杠杆改成 5x',
      },
    ])
    expect((await setting())?.leverage).toBe(20)
    expect(await controller.acceptPending(id)).toMatchObject({ ok: true, message: 'PERP@t：全仓 5x' })
    expect(await setting()).toMatchObject({ leverage: 5, custom: true })

    const mode = await controller.execution.submitPendingMargin(
      { kind: 'mode', account: replayId, instrument: PERP, mode: 'isolated' },
      '',
      'script:q',
    )
    const modeId = `order:${mode.ok ? mode.id : ''}`
    await settle()
    expect(controller.pendingItems().find((item) => item.id === modeId)?.summary).toBe('PERP@t 保证金模式改成逐仓')
    expect(await controller.rejectPending(modeId)).toMatchObject({ ok: true })
    expect((await setting())?.mode).toBe('cross')
  })
})

describe('待确认：收回权限时一并拒绝（决策记录 0018）', () => {
  const other = (controller: Awaited<ReturnType<typeof setup>>['controller']) => {
    const agent = connectTestAgent(controller, { name: 'other' })
    controller.setAgentGrant('script:other', { levels: { ledgerWrite: 'ask', orders: 'ask' } })
    return agent
  }
  const pendingIds = (controller: Awaited<ReturnType<typeof setup>>['controller']) =>
    controller
      .pendingItems()
      .filter((item) => item.state === 'pending')
      .map((item) => item.id)

  it('收回 orders：这个 Agent 的待确认订单经 Gateway 标成拒绝，别的 Agent 的还在', async () => {
    const { controller, replayId, submitAll, settle } = await setup()
    const ids = await submitAll()
    const o = other(controller)
    const theirs = (await o.execution.submit(
      { account: replayId, instrument: PERP, side: 'buy', type: 'limit', qty: '1', price: '99' },
      '别家的',
    )) as { id: string }
    await settle()

    controller.setAgentGrant('script:q', { levels: { orders: 'deny' } })
    await settle()

    expect(pendingIds(controller)).not.toContain(ids.order)
    expect(pendingIds(controller)).toContain(`order:${theirs.id}`)
    expect(pendingIds(controller)).toContain(ids.batch)
    expect(controller.execution.store.state.pending.find((item) => `order:${item.id}` === ids.order)).toMatchObject({
      state: 'rejected',
      outcome: '权限被收回',
    })
  })

  it('收回 ledgerWrite：这个 Agent 的待确认补录批次去掉，别的 Agent 和人的不动', async () => {
    const { controller, submitAll } = await setup()
    const ids = await submitAll()
    const o = other(controller)
    const manual = controller.ledgerAction({ type: 'account.create', name: '手工2', currency: 'USDT' }) as {
      id: string
    }
    const theirs = o.ledger.action({
      type: 'trade.add',
      account: manual.id,
      trades: [trade(1, 'buy', '1', '100')] as TradeInput[],
    }) as { batchId: string }

    controller.setAgentGrant('script:q', { levels: { ledgerWrite: 'deny' } })

    expect(pendingIds(controller)).not.toContain(ids.batch)
    expect(pendingIds(controller)).toContain(`batch:${theirs.batchId}`)
    expect(pendingIds(controller)).toContain(ids.order)
    expect(controller.pendingItems().some((item) => item.id === ids.batch)).toBe(false)
  })

  it('删掉整个 Agent：订单、补录批次一并拒绝', async () => {
    const { controller, submitAll, settle } = await setup()
    await submitAll()
    expect(pendingIds(controller)).toHaveLength(3)
    controller.removeAgent('script:q')
    await settle()
    expect(pendingIds(controller)).toEqual([])
  })
})
