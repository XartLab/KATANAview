import { describe, expect, it } from 'vitest'
import { resolveInstanceSymbol } from '@/components/terminal/link-groups'
import { context, fixture, race, rejected, verb } from './test-support'

describe('group.setSymbol', () => {
  it('规范化目标组品种，同组 quoteBound 成员同步，其他组和独立实例不变', async () => {
    const initial = fixture()
    const ctx = context(initial)
    await verb('group.setSymbol').handler({ workspaceId: 'ws-1', linkGroup: 'A', instrumentCode: ' 600519 ' }, ctx)
    const workspace = ctx.state.snapshot().workspaces[0]
    expect(workspace.groupQuotes).toEqual({ ...initial.workspaces[0].groupQuotes, A: { code: '600519.SS', venue: 'SSE' } })
    const groups = { A: workspace.groupQuotes.A.code, B: workspace.groupQuotes.B.code, C: workspace.groupQuotes.C.code, D: workspace.groupQuotes.D.code }
    const symbols = workspace.panelInstances.filter((panel) => panel.panelType === 'chart' || panel.panelType === 'tape')
      .map((panel) => resolveInstanceSymbol({ group: panel.linkGroup, config: panel.settings }, groups, 'fallback'))
    expect(symbols).toEqual(['600519.SS', '600519.SS', 'ETH-USDT'])
    expect(workspace.panelInstances).toEqual(initial.workspaces[0].panelInstances)
    await verb('group.setSymbol').handler({ workspaceId: 'ws-1', linkGroup: 'B', instrumentCode: 'ethusdt' }, ctx)
    expect(ctx.state.snapshot().workspaces[0].groupQuotes.B).toEqual({ code: 'ETH-USDT', venue: 'BINANCE' })
    expect(ctx.state.snapshot().workspaces[0].groupQuotes.A).toEqual({ code: '600519.SS', venue: 'SSE' })
  })
  it('拒绝无法解析的品种与缺失工作区', async () => {
    await rejected('group.setSymbol', { workspaceId: 'ws-1', linkGroup: 'A', instrumentCode: 'NOT-A-CODE' })
    await rejected('group.setSymbol', { workspaceId: 'missing', linkGroup: 'A', instrumentCode: 'BTC' })
  })
  it('CAS 冲突：同一 revision 的组品种写入仅一个成功', async () => {
    expect((await race('group.setSymbol', { workspaceId: 'ws-1', linkGroup: 'C', instrumentCode: 'btc/usdt' })).workspaces[0].groupQuotes.C)
      .toEqual({ code: 'BTC-USDT', venue: 'BINANCE' })
  })
})

describe('group.get', () => {
  it('返回四组完整交易品种，不切工作区也不写 revision', async () => {
    const ctx = context()
    expect(await verb('group.get').handler({ workspaceId: 'ws-1' }, ctx)).toEqual(fixture().workspaces[0].groupQuotes)
    expect(ctx.state.snapshot()).toEqual(fixture())
    expect(ctx.state.revision()).toBe(0)
  })
  it('缺失工作区返回前置错误而非伪造四组', async () => {
    await rejected('group.get', { workspaceId: 'missing' })
  })
  it('写竞争后读取获胜快照，不返回失败提交的值', async () => {
    const initial = fixture()
    const ctx = context(initial)
    const winner = structuredClone(initial)
    winner.workspaces[0].groupQuotes.A = { code: '600519.SS', venue: 'SSE' }
    ctx.state.replace(winner, 0)
    expect(() => ctx.state.replace(initial, 0)).toThrow('revision conflict')
    const results = await Promise.all([verb('group.get').handler({ workspaceId: 'ws-1' }, ctx), verb('group.get').handler({ workspaceId: 'ws-1' }, ctx)])
    expect(results).toEqual([winner.workspaces[0].groupQuotes, winner.workspaces[0].groupQuotes])
    expect(ctx.state.revision()).toBe(1)
  })
})
