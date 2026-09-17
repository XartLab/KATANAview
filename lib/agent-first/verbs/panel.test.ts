import { describe, expect, it } from 'vitest'
import { PANEL_META } from '@/lib/panel-meta'
import { context, fixture, race, rejected, verb } from './test-support'

const openInput = { workspaceId: 'ws-1', containerId: 'c-1', panelType: 'chart' }

describe('panel.open', () => {
  it('把新实例加到成员末尾并激活，不改变已有布局', async () => {
    const ctx = context()
    await verb('panel.open').handler(openInput, ctx)
    const workspace = ctx.state.snapshot().workspaces[0]
    const panel = workspace.panelInstances[4]
    expect(panel).toMatchObject({ panelType: 'chart', containerId: 'c-1', linkGroup: 'A', settings: {}, mode: PANEL_META.chart.lane.mode })
    expect(workspace.containers[0]).toEqual({ id: 'c-1', memberIds: ['p-1', 'p-2', panel.id], activeId: panel.id })
    expect(workspace.layout).toEqual(fixture().workspaces[0].layout)
  })
  it('拒绝不存在的容器、未知类型与已存在的单例面板', async () => {
    await rejected('panel.open', { ...openInput, containerId: 'missing' })
    await rejected('panel.open', { ...openInput, panelType: 'missing' })
    await rejected('panel.open', { ...openInput, panelType: 'watchlist' })
  })
  it('CAS 冲突：只追加一个实例', async () => {
    expect((await race('panel.open', openInput)).workspaces[0].panelInstances).toHaveLength(5)
  })
})

describe('panel.close', () => {
  it('删除实例与空容器及其布局，保留其他容器', async () => {
    const ctx = context()
    await verb('panel.close').handler({ instanceId: 'p-3' }, ctx)
    const workspace = ctx.state.snapshot().workspaces[0]
    expect(workspace.panelInstances.map((panel) => panel.id)).toEqual(['p-1', 'p-2', 'p-4'])
    expect(workspace.containers.map((container) => container.id)).toEqual(['c-1', 'c-3'])
    expect(workspace.layout?.map((item) => item.i)).toEqual(['c-1', 'c-3'])
    await verb('panel.close').handler({ instanceId: 'p-1' }, ctx)
    expect(ctx.state.snapshot().workspaces[0].containers[0]).toEqual({ id: 'c-1', memberIds: ['p-2'], activeId: 'p-2' })
  })
  it('拒绝不存在的实例', async () => {
    await rejected('panel.close', { instanceId: 'missing' })
  })
  it('CAS 冲突：删除不能重复提交', async () => {
    expect((await race('panel.close', { instanceId: 'p-3' })).workspaces[0].panelInstances.map((panel) => panel.id)).not.toContain('p-3')
  })
  it('关闭活动中间 tab 选择右邻，关闭末尾 tab 选择左邻', async () => {
    const initial = fixture()
    initial.workspaces[0].panelInstances.push({ ...initial.workspaces[0].panelInstances[0], id: 'p-5' })
    initial.workspaces[0].containers[0] = { id: 'c-1', memberIds: ['p-1', 'p-2', 'p-5'], activeId: 'p-2' }
    const ctx = context(initial)
    await verb('panel.close').handler({ instanceId: 'p-2' }, ctx)
    expect(ctx.state.snapshot().workspaces[0].containers[0].activeId).toBe('p-5')
    await verb('panel.close').handler({ instanceId: 'p-5' }, ctx)
    expect(ctx.state.snapshot().workspaces[0].containers[0].activeId).toBe('p-1')
  })
})

describe('panel.activate', () => {
  it('只改变目标容器激活项', async () => {
    const ctx = context()
    await verb('panel.activate').handler({ containerId: 'c-1', instanceId: 'p-2' }, ctx)
    const expected = fixture()
    expected.workspaces[0].containers[0].activeId = 'p-2'
    expect(ctx.state.snapshot()).toEqual(expected)
  })
  it('拒绝不属于容器的实例', async () => {
    await rejected('panel.activate', { containerId: 'c-2', instanceId: 'p-1' })
  })
  it('CAS 冲突：激活只提交一次', async () => {
    expect((await race('panel.activate', { containerId: 'c-1', instanceId: 'p-2' })).workspaces[0].containers[0].activeId).toBe('p-2')
  })
})

describe('panel.move', () => {
  it('移动到目标末尾并激活，收起空源容器及布局', async () => {
    const ctx = context()
    await verb('panel.move').handler({ instanceId: 'p-4', targetContainerId: 'c-1' }, ctx)
    const workspace = ctx.state.snapshot().workspaces[0]
    expect(workspace.containers).toEqual([
      { id: 'c-1', memberIds: ['p-1', 'p-2', 'p-4'], activeId: 'p-4' },
      { id: 'c-2', memberIds: ['p-3'], activeId: 'p-3' },
    ])
    expect(workspace.panelInstances.find((panel) => panel.id === 'p-4')?.containerId).toBe('c-1')
    expect(workspace.layout?.map((item) => item.i)).toEqual(['c-1', 'c-2'])
  })
  it('拒绝原容器、缺失目标与跨工作区目标', async () => {
    await rejected('panel.move', { instanceId: 'p-1', targetContainerId: 'c-1' })
    await rejected('panel.move', { instanceId: 'p-1', targetContainerId: 'missing' })
    const initial = fixture()
    initial.workspaces.push({ ...structuredClone(initial.workspaces[0]), id: 'other', panelInstances: [], containers: [{ id: 'remote', memberIds: ['remote-panel'], activeId: 'remote-panel' }] })
    await rejected('panel.move', { instanceId: 'p-1', targetContainerId: 'remote' }, initial)
  })
  it('CAS 冲突：源成员只移动一次', async () => {
    const workspace = (await race('panel.move', { instanceId: 'p-1', targetContainerId: 'c-2' })).workspaces[0]
    expect(workspace.containers[0]).toEqual({ id: 'c-1', memberIds: ['p-2'], activeId: 'p-2' })
    expect(workspace.containers[1].memberIds).toEqual(['p-3', 'p-1'])
  })
})

describe('panel.split', () => {
  it('新容器仅含拆出实例，按默认尺寸在布局底部落位', async () => {
    const ctx = context()
    await verb('panel.split').handler({ instanceId: 'p-1' }, ctx)
    const workspace = ctx.state.snapshot().workspaces[0]
    const container = workspace.containers[3]
    expect(container).toEqual({ id: container.id, memberIds: ['p-1'], activeId: 'p-1' })
    expect(workspace.containers[0]).toEqual({ id: 'c-1', memberIds: ['p-2'], activeId: 'p-2' })
    expect(workspace.panelInstances[0].containerId).toBe(container.id)
    expect(workspace.layout?.[3]).toEqual({ i: container.id, x: 0, y: 26, w: PANEL_META.chart.w, h: PANEL_META.chart.h, minW: PANEL_META.chart.minW, minH: PANEL_META.chart.minH })
  })
  it('拒绝单成员容器与缺失实例', async () => {
    await rejected('panel.split', { instanceId: 'p-4' })
    await rejected('panel.split', { instanceId: 'missing' })
  })
  it('CAS 冲突：只增加一个新容器', async () => {
    expect((await race('panel.split', { instanceId: 'p-1' })).workspaces[0].containers).toHaveLength(4)
  })
  it('旧快照无 layout 仍可拆分并生成有限坐标', async () => {
    const initial = fixture()
    delete initial.workspaces[0].layout
    const ctx = context(initial)
    await verb('panel.split').handler({ instanceId: 'p-1' }, ctx)
    expect(ctx.state.snapshot().workspaces[0].layout).toEqual([expect.objectContaining({ x: 0, y: 0, w: PANEL_META.chart.w, h: PANEL_META.chart.h })])
  })
})

describe('panel.configure', () => {
  it('浅合并 settings，保留未涉及键并整体替换嵌套值', async () => {
    const initial = fixture()
    initial.workspaces[0].panelInstances[0].settings = { interval: '1m', nested: { old: true, kept: false } }
    const ctx = context(initial)
    await verb('panel.configure').handler({ instanceId: 'p-1', config: { nested: { next: true }, visible: false } }, ctx)
    expect(ctx.state.snapshot().workspaces[0].panelInstances[0].settings).toEqual({ interval: '1m', nested: { next: true }, visible: false })
    expect(ctx.state.snapshot().workspaces[0].panelInstances[1]).toEqual(initial.workspaces[0].panelInstances[1])
  })
  it('拒绝缺失实例或不是 plain object 的 config', async () => {
    await rejected('panel.configure', { instanceId: 'missing', config: {} })
    for (const config of [null, [], 'bad', new Date(0)]) await rejected('panel.configure', { instanceId: 'p-1', config })
  })
  it('CAS 冲突：设置合并不能覆盖竞争提交', async () => {
    expect((await race('panel.configure', { instanceId: 'p-1', config: { interval: '5m' } })).workspaces[0].panelInstances[0].settings).toEqual({ interval: '5m' })
  })
})

describe('panel.setGroup', () => {
  it('设为独立时冻结原组品种，重新入组后使用目标组', async () => {
    const ctx = context()
    await verb('panel.setGroup').handler({ instanceId: 'p-1', linkGroup: null }, ctx)
    expect(ctx.state.snapshot().workspaces[0].panelInstances[0]).toMatchObject({ linkGroup: null, pinnedInstrument: { code: 'BTC-USDT', venue: 'BINANCE' }, settings: { interval: '1m', symbol: 'BTC-USDT' } })
    await verb('panel.setGroup').handler({ instanceId: 'p-1', linkGroup: 'B' }, ctx)
    expect(ctx.state.snapshot().workspaces[0].panelInstances[0]).toMatchObject({ linkGroup: 'B', pinnedInstrument: null })
    expect(ctx.state.snapshot().workspaces[0].groupQuotes).toEqual(fixture().workspaces[0].groupQuotes)
  })
  it('拒绝非 quoteBound 类型，非法组被输入契约拒绝', async () => {
    await rejected('panel.setGroup', { instanceId: 'p-3', linkGroup: 'B' })
    const ctx = context()
    await expect(verb('panel.setGroup').handler({ instanceId: 'p-1', linkGroup: 'E' }, ctx)).rejects.toThrow()
    expect(ctx.state.revision()).toBe(0)
  })
  it('CAS 冲突：改组仅提交一次', async () => {
    expect((await race('panel.setGroup', { instanceId: 'p-1', linkGroup: 'C' })).workspaces[0].panelInstances[0].linkGroup).toBe('C')
  })
})

describe('panel.pinSymbol', () => {
  it('独立实例保存规范交易品种，其他实例和组不变', async () => {
    const ctx = context()
    await verb('panel.pinSymbol').handler({ instanceId: 'p-4', instrumentCode: '600519' }, ctx)
    const expected = fixture()
    expected.workspaces[0].panelInstances[3].pinnedInstrument = { code: '600519.SS', venue: 'SSE' }
    expected.workspaces[0].panelInstances[3].settings.symbol = '600519.SS'
    expect(ctx.state.snapshot()).toEqual(expected)
  })
  it('拒绝联动中面板或无法解析的交易品种', async () => {
    await rejected('panel.pinSymbol', { instanceId: 'p-1', instrumentCode: 'BTC' })
    await rejected('panel.pinSymbol', { instanceId: 'p-4', instrumentCode: 'NOT-A-CODE' })
  })
  it('CAS 冲突：钉住品种不能覆盖竞争提交', async () => {
    expect((await race('panel.pinSymbol', { instanceId: 'p-4', instrumentCode: 'btc/usdt' })).workspaces[0].panelInstances[3].pinnedInstrument).toEqual({ code: 'BTC-USDT', venue: 'BINANCE' })
  })
})
