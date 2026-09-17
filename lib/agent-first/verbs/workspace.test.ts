import { describe, expect, it } from 'vitest'
import type { L0Workspace } from './state'
import { WORKSPACE_TEMPLATES } from '@/lib/workspace-template-catalog'
import { context, fixture, race, rejected, verb } from './test-support'

function twoWorkspaces() {
  const initial = fixture()
  initial.workspaces.push({ ...structuredClone(initial.workspaces[0]), id: 'ws-2', name: '第二工作区', panelInstances: [], containers: [], layout: [] })
  return initial
}

const template = WORKSPACE_TEMPLATES[0]

function assertTemplate(workspace: L0Workspace) {
  expect(workspace.templateId).toBe(template.id)
  expect(workspace.panelInstances.map((panel) => panel.panelType).sort()).toEqual(template.panels.map((panel) => panel.type).sort())
  expect(workspace.containers.map((container) => container.memberIds.map((id) => workspace.panelInstances.find((panel) => panel.id === id)?.panelType)))
    .toEqual(template.containers?.map((container) => container.memberIds.map((id) => template.panels.find((panel) => panel.id === id)?.type)))
  expect(workspace.layout?.map(({ i, ...rect }) => ({ ...rect, memberTypes: workspace.panelInstances.filter((panel) => panel.containerId === i).map((panel) => panel.panelType) })))
    .toEqual(template.layout.map(({ i, ...rect }) => ({ ...rect, memberTypes: template.panels.filter((panel) => panel.containerId === i).map((panel) => panel.type) })))
  for (const container of workspace.containers) expect(container.memberIds).toContain(container.activeId)
}

describe('workspace.switch', () => {
  it('切到目标工作区，返回可应用的 diff，保留行情和交易锁', async () => {
    const initial = twoWorkspaces()
    const ctx = context(initial)
    expect(await verb('workspace.switch').handler({ workspaceId: 'ws-2' }, ctx)).toEqual({ revision: 1, diff: { activeWorkspaceId: 'ws-2' } })
    expect(ctx.state.snapshot()).toEqual({ ...initial, activeWorkspaceId: 'ws-2' })
  })
  it('拒绝不存在的工作区', async () => {
    await rejected('workspace.switch', { workspaceId: 'missing' })
  })
  it('CAS 冲突：同 revision 两个切换只有一个成功', async () => {
    expect((await race('workspace.switch', { workspaceId: 'ws-2' }, twoWorkspaces())).activeWorkspaceId).toBe('ws-2')
  })
})

describe('workspace.create', () => {
  it('创建并激活模板工作区，列表可见且实例集合与布局匹配模板', async () => {
    const ctx = context()
    await verb('workspace.create').handler({ name: '开盘例程', templateId: template.id }, ctx)
    const snapshot = ctx.state.snapshot()
    const created = snapshot.workspaces[1]
    expect(snapshot.activeWorkspaceId).toBe(created.id)
    expect(await verb('workspace.list').handler({}, ctx)).toContainEqual({ id: created.id, name: '开盘例程', templateId: template.id })
    assertTemplate(created)
    expect(snapshot.workspaces[0]).toEqual(fixture().workspaces[0])
  })
  it('拒绝空白名称和未知模板，不留下半个工作区', async () => {
    await rejected('workspace.create', { name: '   ' })
    await rejected('workspace.create', { name: '研究', templateId: 'missing' })
  })
  it('CAS 冲突：同 revision 仅创建一份模板工作区', async () => {
    const snapshot = await race('workspace.create', { name: '研究', templateId: template.id })
    expect(snapshot.workspaces).toHaveLength(2)
    assertTemplate(snapshot.workspaces[1])
  })
  it('无模板创建空白工作区，多次应用同模板不产生全局歧义 id', async () => {
    const ctx = context()
    await verb('workspace.create').handler({ name: '空白' }, ctx)
    expect(ctx.state.snapshot().workspaces[1]).toMatchObject({ panelInstances: [], containers: [], layout: [] })
    await verb('workspace.create').handler({ name: '模板一', templateId: template.id }, ctx)
    await verb('workspace.create').handler({ name: '模板二', templateId: template.id }, ctx)
    const panels = ctx.state.snapshot().workspaces.flatMap((workspace) => workspace.panelInstances)
    const containers = ctx.state.snapshot().workspaces.flatMap((workspace) => workspace.containers)
    expect(new Set(panels.map((panel) => panel.id)).size).toBe(panels.length)
    expect(new Set(containers.map((container) => container.id)).size).toBe(containers.length)
  })
  it('模板独立实例保留自带品种，修改工作区不污染模板目录', async () => {
    const source = WORKSPACE_TEMPLATES.find((item) => item.id === 'multi-symbol-compare')!
    const before = structuredClone(source)
    const ctx = context()
    await verb('workspace.create').handler({ name: '多资产', templateId: source.id }, ctx)
    const panel = ctx.state.snapshot().workspaces[1].panelInstances.find((item) => item.panelType === 'options')!
    expect(panel).toMatchObject({ linkGroup: null, settings: { symbol: 'SPY' }, pinnedInstrument: { code: 'SPY', venue: 'unknown' } })
    await verb('panel.configure').handler({ instanceId: panel.id, config: { symbol: 'BTC-USDT' } }, ctx)
    expect(source).toEqual(before)
  })
})

describe('workspace.applyTemplate', () => {
  it('替换实例、容器和 layout，保留名字、联动品种与其他工作区', async () => {
    const initial = twoWorkspaces()
    const ctx = context(initial)
    await verb('workspace.applyTemplate').handler({ workspaceId: 'ws-1', templateId: template.id }, ctx)
    const snapshot = ctx.state.snapshot()
    assertTemplate(snapshot.workspaces[0])
    expect(snapshot.workspaces[0].name).toBe(initial.workspaces[0].name)
    expect(snapshot.workspaces[0].groupQuotes).toEqual(initial.workspaces[0].groupQuotes)
    expect(snapshot.workspaces[1]).toEqual(initial.workspaces[1])
  })
  it('拒绝未知工作区或模板', async () => {
    await rejected('workspace.applyTemplate', { workspaceId: 'missing', templateId: template.id })
    await rejected('workspace.applyTemplate', { workspaceId: 'ws-1', templateId: 'missing' })
  })
  it('CAS 冲突：模板替换不能覆盖同 revision 的已提交写入', async () => {
    assertTemplate((await race('workspace.applyTemplate', { workspaceId: 'ws-1', templateId: template.id })).workspaces[0])
  })
})

describe('workspace.close', () => {
  it('从列表移除并选择左邻工作区，关闭非活动项不切换', async () => {
    const initial = twoWorkspaces()
    initial.activeWorkspaceId = 'ws-2'
    const ctx = context(initial)
    await verb('workspace.close').handler({ workspaceId: 'ws-2' }, ctx)
    expect(await verb('workspace.list').handler({}, ctx)).toEqual([{ id: 'ws-1', name: '主工作区' }])
    expect(ctx.state.snapshot().activeWorkspaceId).toBe('ws-1')
    const inactive = context(twoWorkspaces())
    await verb('workspace.close').handler({ workspaceId: 'ws-2' }, inactive)
    expect(inactive.state.snapshot().activeWorkspaceId).toBe('ws-1')
  })
  it('前置失败：拒绝关闭唯一工作区，快照和 revision 不变', async () => {
    await rejected('workspace.close', { workspaceId: 'ws-1' })
    await rejected('workspace.close', { workspaceId: 'missing' }, twoWorkspaces())
  })
  it('CAS 冲突：并发关闭不能重复提交', async () => {
    expect((await race('workspace.close', { workspaceId: 'ws-1' }, twoWorkspaces())).activeWorkspaceId).toBe('ws-2')
  })
})
