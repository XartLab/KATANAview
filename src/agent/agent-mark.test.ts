// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { createLedger, createMemoryPort } from '@katanaview/ledger'
import { activateLocale } from '../i18n/i18n'
import {
  decodeWorkspaceState,
  emptyWorkspaceState,
  findWidget,
  serializeWorkspaceState,
  WORKSPACE_STORAGE_KEY,
  type StoragePort,
} from '../workspace/model'
import { agentOrigin, markAgentWrites } from '../workspace/agent-origin'
import { mapWidgets } from '../workspace/model'
import { createLinkBridge } from '../panels/kit/link-bridge'
import { createConsoleController } from '../workspace/store'
import { OPS, type Spec, type SpecTree } from './ops'
import { connectTestAgent } from './test-agent'

// 「Agent 生成 · 未核对」（#712）经真的 Agent 句柄（window.katana 的 connect，gate.ts 判权限）测：
// 标记由控制器按授权键填，Agent 交的 origin / verified 不认；「标为已核对」只有界面能做；Agent 再改回到未核对。
// 「功能不在就会失败」：把 agent/ops.ts 里传给控制器的 { agent } 去掉，这里的「带标记」断言全红。

beforeAll(() => activateLocale('zh-CN'))

const memory = (): StoragePort & { data: Map<string, string> } => {
  const data = new Map<string, string>([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState())]])
  return { data, getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) }
}

async function setup() {
  const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()) })
  await ledger.ready
  const storage = memory()
  const controller = createConsoleController(storage, ledger)
  const agent = connectTestAgent(controller, { name: 'bot' })
  const widget = (id: string) => findWidget(controller.store.state.workspace, id)!.widget
  /** 存档里的那份（刷新后读回的就是它）。 */
  const saved = (id: string) => findWidget(decodeWorkspaceState(storage.data.get(WORKSPACE_STORAGE_KEY)!)!, id)!.widget
  return { controller, agent, widget, saved, storage }
}

const flatten = (tree: SpecTree, path: string[] = []): string[] =>
  Object.entries(tree).flatMap(([name, node]) =>
    typeof (node as Spec).kind === 'string' ? [[...path, name].join('.')] : flatten(node as SpecTree, [...path, name]),
  )

describe('Agent 做的面板带标记', () => {
  it('Agent 经 addPanel 加的面板带 origin、未核对，并存进存档', async () => {
    const { agent, widget, saved } = await setup()
    const result = agent.addPanel('chart') as { ok: true; widgetId: string }
    expect(result.ok).toBe(true)
    const added = widget(result.widgetId)
    expect(added.origin).toMatchObject({ kind: 'agent', agent: 'script:bot' })
    expect(Number.isFinite(Date.parse(added.origin!.at))).toBe(true)
    expect(added.verified).toBe(false)
    expect(saved(result.widgetId)).toMatchObject({ origin: { kind: 'agent', agent: 'script:bot' }, verified: false })
  })

  it('setWorkspace 搭出来的每个面板都带标记', async () => {
    const { agent, widget } = await setup()
    const result = agent.setWorkspace({
      layout: { split: 'row', children: [{ panels: [{ kind: 'chart' }] }, { panels: [{ kind: 'dom' }] }] },
    }) as { ok: true; ids: string[] }
    expect(result.ids).toHaveLength(2)
    for (const id of result.ids) expect(widget(id)).toMatchObject({ origin: { kind: 'agent' }, verified: false })
  })

  it('Agent 自己交的 verified: true、伪造的 origin 都不认', async () => {
    const { agent, widget } = await setup()
    const forged = { origin: { kind: 'agent', agent: 'someone-else', at: '2000-01-01T00:00:00.000Z' }, verified: true }
    const spec = { layout: { panels: [{ kind: 'chart', ...forged }] }, ...forged }
    const { ids } = agent.setWorkspace(spec) as { ok: true; ids: string[] }
    const chart = ids[0]
    expect(widget(chart)).toMatchObject({ origin: { agent: 'script:bot' }, verified: false })
    // 图层也一样：动作里夹带的 origin / verified 不会进存档。
    const layer = agent.exec(chart, { type: 'addLayer', ref: 'rsi', ...forged } as never) as { ok: true; id: string }
    const added = widget(chart).config.layers.find((item) => item.id === layer.id)!
    expect(added).toMatchObject({ origin: { kind: 'agent', agent: 'script:bot' }, verified: false })
    expect(added.origin!.at).not.toBe(forged.origin.at)
    // 设置里也塞不进去。
    expect(agent.exec(chart, { type: 'set', key: 'verified', value: true })).toMatchObject({ ok: false })
    expect(widget(chart).verified).toBe(false)
  })

  it('「先问」档下试穿：画出来就带标记，人接受后标记跟着存进存档', async () => {
    const { controller, saved } = await setup()
    const asker = connectTestAgent(controller, { name: 'asker', levels: { panels: 'ask' } })
    const result = asker.addPanel('chart') as { ok: true; status: string; widgetId: string }
    expect(result.status).toBe('trial')
    expect(controller.acceptTrial()).toEqual({ ok: true })
    expect(saved(result.widgetId)).toMatchObject({ origin: { agent: 'script:asker' }, verified: false })
  })

  it('人在界面上做的面板、图层不带标记', async () => {
    const { controller, widget } = await setup()
    const workspace = controller.activeWorkspace()
    const id = controller.addWidget(workspace.id, workspace.layout.focusedPaneId, 'chart')!
    controller.panelAction(id, { type: 'addLayer', ref: 'rsi' })
    expect(widget(id).origin).toBeUndefined()
    expect(widget(id).verified).toBeUndefined()
    expect(widget(id).config.layers[0].origin).toBeUndefined()
  })

  it('Agent 给人做的分析组件写了工具定义：这个面板算 Agent 做的；只换品种、加图层不算', async () => {
    const { controller, agent, widget } = await setup()
    const workspace = controller.activeWorkspace()
    const analysis = controller.addWidget(workspace.id, workspace.layout.focusedPaneId, 'analysis')!
    const chart = controller.addWidget(workspace.id, workspace.layout.focusedPaneId, 'chart')!
    expect(agent.exec(chart, { type: 'symbol', symbol: 'SIM1USDT-PERP.SIM' })).toMatchObject({ ok: true })
    const layer = agent.exec(chart, { type: 'addLayer', ref: 'rsi' }) as { ok: true; id: string }
    expect(widget(chart).origin).toBeUndefined()
    // 图层是 Agent 加的，带自己的标记。
    expect(widget(chart).config.layers.find((item) => item.id === layer.id)).toMatchObject({ verified: false })
    expect(widget(analysis).origin).toBeUndefined()
    const definition = JSON.stringify({ version: 1, title: '测试', data: [], view: { type: 'table' } })
    expect(agent.exec(analysis, { type: 'set', key: 'definition', value: definition })).toMatchObject({ ok: true })
    expect(widget(analysis)).toMatchObject({ origin: { kind: 'agent', agent: 'script:bot' }, verified: false })
  })
})

describe('「标为已核对」只有人能做', () => {
  it('Agent 的句柄上没有核对的调用；exec 交「verify」被拒，标记不变', async () => {
    const { agent, widget } = await setup()
    const names = flatten(OPS)
    expect(names.filter((name) => /verif|核对/i.test(name))).toEqual([])
    expect(Object.keys(agent).filter((name) => /verif/i.test(name))).toEqual([])
    const { widgetId } = agent.addPanel('chart') as { ok: true; widgetId: string }
    expect(agent.exec(widgetId, { type: 'verify' } as never)).toMatchObject({ ok: false })
    expect(agent.exec(widgetId, { type: 'verifyAgentWork' } as never)).toMatchObject({ ok: false })
    expect(widget(widgetId).verified).toBe(false)
  })

  it('人点「标为已核对」：面板、图层各自变成已核对，存进存档', async () => {
    const { controller, agent, widget, saved } = await setup()
    const { widgetId } = agent.addPanel('chart') as { ok: true; widgetId: string }
    const layer = agent.exec(widgetId, { type: 'addLayer', ref: 'rsi' }) as { ok: true; id: string }
    expect(controller.verifyAgentWork(widgetId)).toEqual({ ok: true })
    expect(widget(widgetId).verified).toBe(true)
    expect(saved(widgetId).verified).toBe(true)
    expect(saved(widgetId).config.layers[0].verified).toBe(false)
    expect(controller.verifyAgentWork(widgetId, layer.id)).toEqual({ ok: true })
    expect(saved(widgetId).config.layers[0].verified).toBe(true)
    // 已经核对过、人做的：没有要核对的。
    expect(controller.verifyAgentWork(widgetId)).toMatchObject({ ok: false })
  })
})

describe('Agent 再改回到未核对', () => {
  it('核对过的面板，Agent 又改了它 → 未核对，时间换成这一次', async () => {
    const { controller, agent, widget } = await setup()
    const { widgetId } = agent.addPanel('chart') as { ok: true; widgetId: string }
    controller.verifyAgentWork(widgetId)
    expect(widget(widgetId).verified).toBe(true)
    expect(agent.exec(widgetId, { type: 'set', key: 'timeframe', value: 'H1' })).toMatchObject({ ok: true })
    expect(widget(widgetId)).toMatchObject({ origin: { agent: 'script:bot' }, verified: false })
  })

  it('核对过的图层，Agent 又改了它的参数 → 未核对；同一张图上别的图层不动', async () => {
    const { controller, agent, widget } = await setup()
    const workspace = controller.activeWorkspace()
    const chart = controller.addWidget(workspace.id, workspace.layout.focusedPaneId, 'chart')!
    const first = agent.exec(chart, { type: 'addLayer', ref: 'rsi' }) as { ok: true; id: string }
    const second = agent.exec(chart, { type: 'addLayer', ref: 'ema' }) as { ok: true; id: string }
    controller.verifyAgentWork(chart, first.id)
    controller.verifyAgentWork(chart, second.id)
    expect(agent.exec(chart, { type: 'layer', id: first.id, params: { length: 21 } })).toMatchObject({ ok: true })
    const layers = widget(chart).config.layers
    expect(layers.find((item) => item.id === first.id)!.verified).toBe(false)
    expect(layers.find((item) => item.id === second.id)!.verified).toBe(true)
  })

  it('Agent 改的时候把标记省掉（比如加载留着图层 id、没有 origin 的模板）：照写入前的出处，仍然回到未核对', async () => {
    const { controller, agent } = await setup()
    const workspace = controller.activeWorkspace()
    const chart = controller.addWidget(workspace.id, workspace.layout.focusedPaneId, 'chart')!
    const { id } = agent.exec(chart, { type: 'addLayer', ref: 'rsi' }) as { ok: true; id: string }
    controller.verifyAgentWork(chart, id)
    const before = controller.store.state.workspace
    // 模拟这一次写入的结果：同一个图层 id，参数变了，origin / verified 都没了。
    const after = mapWidgets(before, workspace.id, (widget) =>
      widget.id === chart
        ? {
            ...widget,
            config: {
              ...widget.config,
              layers: widget.config.layers.map((layer) =>
                layer.id === id ? { ...layer, origin: undefined, verified: undefined, params: { length: 30 } } : layer,
              ),
            },
          }
        : widget,
    )
    const marked = markAgentWrites(before, after, workspace.id, agentOrigin({ agent: 'script:bot' }))
    const layer = findWidget(marked, chart)!.widget.config.layers.find((item) => item.id === id)!
    expect(layer).toMatchObject({ origin: { agent: 'script:bot' }, verified: false })
  })

  it('Agent 新加的面板从默认模板带来的图层：伪造的出处、「已核对」都不认，重新打上标记', async () => {
    const { controller } = await setup()
    const workspace = controller.activeWorkspace()
    const before = controller.store.state.workspace
    const forged = { kind: 'agent' as const, agent: 'someone-else', at: new Date(0).toISOString() }
    // 模拟这一次写入的结果：新面板照默认模板带着一个自称已核对的图层。
    const chart = controller.addWidget(workspace.id, workspace.layout.focusedPaneId, 'chart')!
    controller.panelAction(chart, { type: 'addLayer', ref: 'rsi' })
    const after = mapWidgets(controller.store.state.workspace, workspace.id, (widget) =>
      widget.id === chart
        ? {
            ...widget,
            config: {
              ...widget.config,
              layers: widget.config.layers.map((layer) => ({ ...layer, origin: forged, verified: true })),
            },
          }
        : widget,
    )
    const marked = markAgentWrites(before, after, workspace.id, agentOrigin({ agent: 'script:bot' }))
    const { widget } = findWidget(marked, chart)!
    expect(widget).toMatchObject({ origin: { agent: 'script:bot' }, verified: false })
    expect(widget.config.layers).toHaveLength(1)
    for (const layer of widget.config.layers)
      expect(layer).toMatchObject({ origin: { agent: 'script:bot' }, verified: false })
  })

  it('人加的图层被 Agent 改时，夹带的标记不认', async () => {
    const { controller } = await setup()
    const workspace = controller.activeWorkspace()
    const chart = controller.addWidget(workspace.id, workspace.layout.focusedPaneId, 'chart')!
    controller.panelAction(chart, { type: 'addLayer', ref: 'rsi' })
    const before = controller.store.state.workspace
    const id = findWidget(before, chart)!.widget.config.layers[0].id
    const forged = { kind: 'agent' as const, agent: 'script:bot', at: new Date(0).toISOString() }
    const after = mapWidgets(before, workspace.id, (widget) =>
      widget.id === chart
        ? {
            ...widget,
            config: {
              ...widget.config,
              layers: widget.config.layers.map((layer) => ({
                ...layer,
                origin: forged,
                verified: true,
                params: { length: 30 },
              })),
            },
          }
        : widget,
    )
    const marked = markAgentWrites(before, after, workspace.id, agentOrigin({ agent: 'script:bot' }))
    const layer = findWidget(marked, chart)!.widget.config.layers.find((item) => item.id === id)!
    expect(layer.origin).toBeUndefined()
    expect(layer.verified).toBeUndefined()
    expect(layer.params).toMatchObject({ length: 30 })
  })

  it('人改核对过的东西不动标记', async () => {
    const { controller, agent, widget } = await setup()
    const { widgetId } = agent.addPanel('chart') as { ok: true; widgetId: string }
    controller.verifyAgentWork(widgetId)
    controller.panelAction(widgetId, { type: 'set', key: 'timeframe', value: 'H1' })
    expect(widget(widgetId).verified).toBe(true)
  })
})

describe('存档里的标记', () => {
  it('形状不对的标记让存档读不出来（跟别的字段一样严格），合规的原样读回', () => {
    const state = emptyWorkspaceState()
    const pane = state.workspaces[0].layout.panes[0]
    const widget = {
      id: 'w1',
      kind: 'chart' as const,
      symbol: null,
      group: null,
      config: { settings: {}, columns: [], toolbar: { hidden: [], order: [] }, layers: [], template: null },
    }
    const withMark = (mark: object) => {
      const copy = structuredClone(state)
      copy.workspaces[0].layout.panes[0] = { ...pane, widgets: [{ ...widget, ...mark }], activeWidgetIndex: 0 }
      return decodeWorkspaceState(serializeWorkspaceState(copy))
    }
    const origin = { kind: 'agent', agent: 'script:bot', at: '2026-10-26T00:00:00.000Z' }
    expect(withMark({})).not.toBeNull()
    expect(withMark({ origin, verified: true })?.workspaces[0].layout.panes[0].widgets[0]).toMatchObject({
      origin,
      verified: true,
    })
    expect(withMark({ origin })).toBeNull()
    expect(withMark({ verified: true })).toBeNull()
    expect(withMark({ origin: { ...origin, kind: 'human' }, verified: false })).toBeNull()
  })
})

describe('联动组跨窗口：Agent 换品种、周期也让别的窗口里跟着换的 Agent 面板回到未核对（#1266）', () => {
  /** 一对互通的通道（BroadcastChannel 的样子：发的人自己不收，对面收到的是克隆）。 */
  function channelPair() {
    type End = {
      onmessage: ((event: { data: unknown }) => void) | null
      postMessage(data: unknown): void
      close(): void
    }
    const a: End = {
      onmessage: null,
      postMessage: (data) => b.onmessage?.({ data: structuredClone(data) }),
      close() {},
    }
    const b: End = {
      onmessage: null,
      postMessage: (data) => a.onmessage?.({ data: structuredClone(data) }),
      close() {},
    }
    return [a, b] as unknown as [BroadcastChannel, BroadcastChannel]
  }

  async function twoWindows() {
    const [left, right] = channelPair()
    const open = async (channel: BroadcastChannel) => {
      const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()) })
      await ledger.ready
      return createConsoleController(memory(), ledger, undefined, { bridge: createLinkBridge(channel) })
    }
    const sender = await open(left)
    const receiver = await open(right)
    // 接收端：一张 Agent 做的图、人核对过、在 A 组（开了周期同步）
    const receiverAgent = connectTestAgent(receiver, { name: 'maker' })
    const { widgetId: target } = receiverAgent.addPanel('chart') as { ok: true; widgetId: string }
    receiver.panelAction(target, { type: 'group', group: 'A' })
    receiver.setSync(receiver.activeWorkspace().id, 'interval', true)
    receiver.verifyAgentWork(target)
    // 发送端：人加的一张图，同在 A 组（开了周期同步）；Agent 去改它
    const workspace = sender.activeWorkspace()
    const source = sender.addWidget(workspace.id, workspace.layout.focusedPaneId, 'chart')!
    sender.panelAction(source, { type: 'group', group: 'A' })
    sender.setSync(workspace.id, 'interval', true)
    const agent = connectTestAgent(sender, { name: 'bot' })
    const read = (id: string) => findWidget(receiver.store.state.workspace, id)!.widget
    return { sender, receiver, agent, source, target, read }
  }

  it('Agent 换品种：接收端那张已核对的 Agent 图跟着换，回到未核对，origin 是这一次的；人换品种时不变', async () => {
    const { sender, agent, source, target, read } = await twoWindows()
    expect(read(target)).toMatchObject({ origin: { agent: 'script:maker' }, verified: true })
    // 人换：接收端跟着换品种，标记不动
    expect(sender.panelAction(source, { type: 'symbol', symbol: 'SIM2USDT-PERP.SIM' })).toMatchObject({ ok: true })
    expect(read(target)).toMatchObject({
      symbol: 'SIM2USDT-PERP.SIM',
      origin: { agent: 'script:maker' },
      verified: true,
    })
    // Agent 换：接收端那张回到未核对，origin 换成这一次（谁、什么时候）
    const startedAt = Date.now()
    expect(agent.exec(source, { type: 'symbol', symbol: 'SIM1USDT-PERP.SIM' })).toMatchObject({ ok: true })
    const after = read(target)
    expect(after).toMatchObject({
      symbol: 'SIM1USDT-PERP.SIM',
      origin: { kind: 'agent', agent: 'script:bot' },
      verified: false,
    })
    expect(Date.parse(after.origin!.at)).toBeGreaterThanOrEqual(startedAt - 1000)
  })

  it('Agent 换周期（周期同步开着）：接收端那张也回到未核对；人换周期时不变', async () => {
    const { sender, receiver, agent, source, target, read } = await twoWindows()
    expect(sender.panelAction(source, { type: 'set', key: 'timeframe', value: 'H4' })).toMatchObject({ ok: true })
    expect(read(target).config.settings.timeframe).toBe('H4')
    expect(read(target).verified).toBe(true)
    expect(agent.exec(source, { type: 'set', key: 'timeframe', value: 'H1' })).toMatchObject({ ok: true })
    expect(read(target)).toMatchObject({ origin: { agent: 'script:bot' }, verified: false })
    expect(read(target).config.settings.timeframe).toBe('H1')
    // 人核对以后，人在发送端再换：不变
    receiver.verifyAgentWork(target)
    sender.panelAction(source, { type: 'set', key: 'timeframe', value: 'D' })
    expect(read(target)).toMatchObject({ verified: true })
  })
})
