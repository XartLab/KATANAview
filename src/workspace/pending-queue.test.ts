// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { connectTestAgent } from '../agent/test-agent'
import { createGateway } from '@katanaview/execution'
import { createFakeReplayPort } from '@katanaview/execution/testing'
import { type TradeInput, createLedger, createMemoryPort } from '@katanaview/ledger'
import { BTC_PERP, T0, trade } from '@katanaview/ledger/testing'
import type { StoragePort } from './model'
import { createConsoleController } from './store'

// 顶栏「待确认」背后的合并读与人的接受 / 拒绝（决策记录 0018）：订单、台账补录、其余动作三种待确认读成同一种 PendingItem，
// 人在界面里按 id 接受或拒绝，各走各的执行（动作现在才做、订单交给 Gateway、批次入账）。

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
  const agent = connectTestAgent(controller, { name: 'q' })
  // 三种都「先问」：改面板的动作、台账补录、订单。
  controller.setAgentGrant('script:q', { levels: { panels: 'ask', watch: 'ask', ledgerWrite: 'ask', orders: 'ask' } })
  fake.start(1, START)
  const replay = execution.openReplayAccount({ name: '回放', currency: 'USDT', instrument: PERP })
  const replayId = replay.ok ? replay.id! : ''
  const manual = controller.ledgerAction({ type: 'account.create', name: '手工', currency: 'USDT' }) as { id: string }
  controller.ledgerAction({ type: 'instrument.upsert', spec: BTC_PERP })
  const widgetId = controller.addWidget(
    controller.activeWorkspace().id,
    controller.activeWorkspace().layout.focusedPaneId,
    'chart',
  )!
  // 改的是切走了的工作区里的面板：当前工作区的会试穿（决策记录 0037），这里看的是待确认。
  controller.createWorkspace('elsewhere')
  const submitAll = () => {
    const action = agent.exec(widgetId, { type: 'tool', id: 'screenshot', hidden: true }) as { id: string }
    const order = agent.execution.submit(
      { account: replayId, instrument: PERP, side: 'buy', type: 'limit', qty: '2', price: '100' },
      '回踩买入',
    ) as { id: string }
    const rows = [trade(1, 'buy', '1', '100'), trade(2, 'sell', '1', '110')] as TradeInput[]
    const batch = agent.ledger.action({ type: 'trade.add', account: manual.id, trades: rows }) as { batchId: string }
    return { action: `action:${action.id}`, order: `order:${order.id}`, batch: `batch:${batch.batchId}` }
  }
  return { controller, agent, widgetId, submitAll, replayId }
}

const hidden = (controller: Awaited<ReturnType<typeof setup>>['controller'], id: string) =>
  (
    controller.store.state.workspace.workspaces[0].layout.panes.flatMap((pane) => pane.widgets).find((w) => w.id === id)
      ?.config.toolbar as { hidden?: string[] } | undefined
  )?.hidden ?? []

describe('待确认：合并读', () => {
  it('三种读成同一种 PendingItem，最新的在前，带上是哪个 Agent、哪项资源', async () => {
    const { controller, submitAll } = await setup()
    const ids = submitAll()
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
    const { controller, agent, widgetId, submitAll } = await setup()
    const ids = submitAll()
    expect(hidden(controller, widgetId)).toEqual([])

    expect(controller.acceptPending(ids.action)).toMatchObject({ ok: true })
    expect(hidden(controller, widgetId)).toEqual(['screenshot'])
    expect(controller.acceptPending(ids.order)).toMatchObject({ ok: true, message: '已下单' })
    expect(agent.execution.orders({})).toMatchObject([{ state: 'working', qty: '2' }])
    expect(controller.acceptPending(ids.batch)).toMatchObject({ ok: true })

    expect(controller.pendingItems().filter((item) => item.state === 'pending')).toEqual([])
    // 已经处理过的不能再接受
    expect(controller.acceptPending(ids.action)).toMatchObject({ ok: false })
    expect(controller.acceptPending(ids.order)).toMatchObject({ ok: false })
  })

  it('拒绝：什么都不执行，写明原因；订单标未下单，批次去掉', async () => {
    const { controller, agent, widgetId, submitAll } = await setup()
    const ids = submitAll()
    expect(controller.rejectPending(ids.action)).toMatchObject({ ok: true })
    expect(controller.rejectPending(ids.order)).toMatchObject({ ok: true })
    expect(controller.rejectPending(ids.batch)).toMatchObject({ ok: true })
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

  it('交易锁上时订单接受不了，动作不受影响；认不得的 id 返回失败', async () => {
    const { controller, submitAll } = await setup()
    const ids = submitAll()
    controller.execution.setLocked(true)
    expect(controller.acceptPending(ids.order)).toMatchObject({ ok: false })
    expect(controller.pendingItems().find((item) => item.id === ids.order)).toMatchObject({ state: 'pending' })
    expect(controller.acceptPending(ids.action)).toMatchObject({ ok: true })
    expect(controller.acceptPending('nope:1')).toMatchObject({ ok: false })
    expect(controller.acceptPending('batch:missing')).toMatchObject({ ok: false })
  })
})

describe('待确认：改杠杆、改保证金模式（决策记录 0026）', () => {
  it('Agent 提交的改杠杆读成同一种 PendingItem（kind: order），人接受才真改；拒绝不改', async () => {
    const { controller, replayId } = await setup()
    const queued = controller.execution.submitPendingMargin(
      { kind: 'leverage', account: replayId, instrument: PERP, leverage: 5 },
      '降一降',
      'script:q',
    )
    const id = `order:${queued.ok ? queued.id : ''}`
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
    expect(controller.execution.margin.setting(replayId, PERP)?.leverage).toBe(20)
    expect(controller.acceptPending(id)).toMatchObject({ ok: true, message: 'PERP@t：全仓 5x' })
    expect(controller.execution.margin.setting(replayId, PERP)).toMatchObject({ leverage: 5, custom: true })

    const mode = controller.execution.submitPendingMargin(
      { kind: 'mode', account: replayId, instrument: PERP, mode: 'isolated' },
      '',
      'script:q',
    )
    const modeId = `order:${mode.ok ? mode.id : ''}`
    expect(controller.pendingItems().find((item) => item.id === modeId)?.summary).toBe('PERP@t 保证金模式改成逐仓')
    expect(controller.rejectPending(modeId)).toMatchObject({ ok: true })
    expect(controller.execution.margin.setting(replayId, PERP)?.mode).toBe('cross')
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
    const { controller, replayId, submitAll } = await setup()
    const ids = submitAll()
    const o = other(controller)
    const theirs = o.execution.submit(
      { account: replayId, instrument: PERP, side: 'buy', type: 'limit', qty: '1', price: '99' },
      '别家的',
    ) as { id: string }

    controller.setAgentGrant('script:q', { levels: { orders: 'deny' } })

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
    const ids = submitAll()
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
    const { controller, submitAll } = await setup()
    submitAll()
    expect(pendingIds(controller)).toHaveLength(3)
    controller.removeAgent('script:q')
    expect(pendingIds(controller)).toEqual([])
  })
})
