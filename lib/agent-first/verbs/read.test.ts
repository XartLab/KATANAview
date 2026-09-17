import { describe, expect, it } from 'vitest'
import { context, fixture, verb } from './test-support'

describe('workspace.list', () => {
  it('只返回摘要，不暴露布局或面板设置', async () => {
    const initial = fixture()
    initial.workspaces[0].templateId = 'saved-template'
    const ctx = context(initial)
    expect(await verb('workspace.list').handler({}, ctx)).toEqual([{ id: 'ws-1', name: '主工作区', templateId: 'saved-template' }])
    expect(ctx.state.snapshot()).toEqual(initial)
    expect(ctx.state.revision()).toBe(0)
  })
  it('拒绝额外输入，不允许自报 sessionId', async () => {
    const ctx = context()
    await expect(verb('workspace.list').handler({ sessionId: 'spoof' }, ctx)).rejects.toThrow()
    expect(ctx.state.revision()).toBe(0)
  })
  it('CAS 写竞争后只读取获胜提交，不增加 revision', async () => {
    const initial = fixture()
    const ctx = context(initial)
    const winner = structuredClone(initial)
    winner.workspaces[0].name = '已提交'
    ctx.state.replace(winner, 0)
    expect(() => ctx.state.replace(initial, 0)).toThrow('revision conflict')
    expect(await verb('workspace.list').handler({}, ctx)).toEqual([{ id: 'ws-1', name: '已提交' }])
    expect(ctx.state.revision()).toBe(1)
  })
})

describe('workspace.get', () => {
  it('返回完整 L0，包括 layout、设置和联动组', async () => {
    const ctx = context()
    expect(await verb('workspace.get').handler({ workspaceId: 'ws-1' }, ctx)).toEqual(fixture())
    expect(ctx.state.revision()).toBe(0)
  })
  it('拒绝不存在的工作区且不改真源', async () => {
    const ctx = context()
    await expect(verb('workspace.get').handler({ workspaceId: 'missing' }, ctx)).rejects.toThrow('Workspace not found')
    expect(ctx.state.snapshot()).toEqual(fixture())
    expect(ctx.state.revision()).toBe(0)
  })
  it('CAS 写竞争后读取最新布局而非失败提交', async () => {
    const initial = fixture()
    const ctx = context(initial)
    const winner = structuredClone(initial)
    winner.workspaces[0].layout = [{ i: 'c-1', x: 1, y: 2, w: 6, h: 13 }]
    ctx.state.replace(winner, 0)
    expect(() => ctx.state.replace(initial, 0)).toThrow('revision conflict')
    expect(await verb('workspace.get').handler({ workspaceId: 'ws-1' }, ctx)).toEqual(winner)
    expect(ctx.state.revision()).toBe(1)
  })
})
