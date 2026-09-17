import { describe, expect, it } from 'vitest'
import { context, fixture, verb } from '../verbs/test-support'
import { runOpeningRoutine, type FlowCall } from './opening-routine'
import { runEvidenceSchema, verifyFlowEvidence } from './run-evidence'

function harness(status: 'FIXTURE' | 'EMPTY' = 'FIXTURE') {
  const initial = fixture()
  initial.feedConnection.lanes = { dom: { status } }
  const ctx = context(initial)
  const calls: string[] = []
  const call: FlowCall = async (id, input) => {
    calls.push(id)
    return verb(id).handler(input, ctx)
  }
  return { ctx, calls, call }
}

const options = { instrumentCode: '600519.SS', name: '开盘例程测试', laneTimeoutMs: 40, pollMs: 2 }

describe('开盘例程：L0 真源驱动 L2', () => {
  it('真实 handler 完成模板、主组、两面板和会话证据，所有后置断言通过', async () => {
    const { ctx, call, calls } = harness()
    const result = await runOpeningRoutine({ ...options, call })
    expect(result.status).toBe('done')
    expect(result.steps.map((step) => step.verb)).toEqual([
      'workspace.create', 'workspace.switch', 'group.setSymbol', 'panel.open', 'panel.open',
      'panel.setGroup', 'panel.setGroup', 'state.snapshot', 'evidence.capture',
    ])
    expect(result.steps.every((step) => step.passed)).toBe(true)
    expect(result.steps.map((step) => step.revision)).toEqual([1, 2, 3, 4, 5, 6, 7, 7, 8])
    const workspace = ctx.state.snapshot().workspaces.find((entry) => entry.id === result.workspaceId)!
    expect(workspace.groupQuotes.A).toEqual({ code: '600519.SS', venue: 'SSE' })
    for (const id of result.panelIds) {
      expect(workspace.panelInstances.find((panel) => panel.id === id)?.linkGroup).toBe('A')
    }
    expect(result.panelIds.map((id) => workspace.panelInstances.find((panel) => panel.id === id)?.panelType))
      .toEqual(['orderbook', 'tape'])
    expect(ctx.state.snapshot().tradingLock.locked).toBe(true)
    const evidence = runEvidenceSchema.parse(result.evidence)
    expect(evidence.signedBy).toBe('test-server')
    expect(ctx.state.snapshot().runEvidence).toContainEqual(evidence)
    expect(verifyFlowEvidence(evidence, result.capturedSnapshot!)).toBe(true)
    expect(calls.filter((id) => id === 'state.snapshot').length).toBeGreaterThanOrEqual(18)
    expect(calls.some((id) => id.startsWith('trading.') || id.startsWith('order.'))).toBe(false)
  })

  it('lane 永远 EMPTY → failed，既不捕获证据也不写入 runEvidence', async () => {
    const { ctx, call, calls } = harness('EMPTY')
    const result = await runOpeningRoutine({ ...options, call })
    expect(result.status).toBe('failed')
    expect(result.error).toMatch(/dom.*timeout/)
    expect(result.steps.at(-1)).toMatchObject({ verb: 'state.snapshot', passed: false })
    expect(calls).not.toContain('evidence.capture')
    expect(ctx.state.snapshot().runEvidence).toBeUndefined()
    expect(result.evidence).toBeUndefined()
  })

  it('后置 snapshot 与成功 diff 不一致时立即失败，不信任返回补丁', async () => {
    const { ctx, call } = harness()
    const corrupt: FlowCall = async (id, input) => {
      const value = await call(id, input)
      if (id === 'group.setSymbol') {
        const state = ctx.state.snapshot()
        const workspace = state.workspaces.find((entry) => entry.id === state.activeWorkspaceId)!
        workspace.groupQuotes.A = { code: 'BTC-USDT', venue: 'BINANCE' }
        ctx.state.replace(state)
      }
      return value
    }
    const result = await runOpeningRoutine({ ...options, call: corrupt })
    expect(result.status).toBe('failed')
    expect(result.steps.at(-1)).toMatchObject({ verb: 'group.setSymbol', passed: false })
    expect(ctx.state.snapshot().runEvidence).toBeUndefined()
  })

  it('动词失败不重试且保留失败步骤', async () => {
    const { call, calls } = harness()
    const fail: FlowCall = async (id, input) => {
      if (id === 'panel.open') throw new Error('Precondition failed: panel.open: unavailable')
      return call(id, input)
    }
    const result = await runOpeningRoutine({ ...options, call: fail })
    expect(result.status).toBe('failed')
    expect(result.steps.at(-1)).toMatchObject({ verb: 'panel.open', passed: false })
    expect(result.error).toContain('Precondition failed: panel.open')
    expect(calls).not.toContain('evidence.capture')
  })

  it('等待期间 snapshot 悬挂仍由状态机超时终止', async () => {
    const { call, calls } = harness('EMPTY')
    let grouped = 0
    const result = await runOpeningRoutine({
      ...options,
      call: (id, args) => grouped === 2 && id === 'state.snapshot' ? new Promise(() => {}) : call(id, args),
      onStep: (step) => { if (step.verb === 'panel.setGroup') grouped += 1 },
    })
    expect(result.status).toBe('failed')
    expect(result.error).toContain('dom lane timeout')
    expect(calls).not.toContain('evidence.capture')
  })

  it('等待期间读取到新 LIVE 状态后完成，不缓存 EMPTY 快照', async () => {
    const { ctx, call } = harness('EMPTY')
    let grouped = 0
    let reads = 0
    const result = await runOpeningRoutine({
      ...options, laneTimeoutMs: 1000,
      call: async (id, args) => {
        if (grouped === 2 && id === 'state.snapshot' && ++reads === 3) {
          const state = ctx.state.snapshot()
          state.feedConnection.lanes = { dom: { status: 'LIVE' } }
          ctx.state.replace(state)
        }
        return call(id, args)
      },
      onStep: (step) => { if (step.verb === 'panel.setGroup') grouped += 1 },
    })
    expect(result.status).toBe('done')
    expect(result.capturedSnapshot?.feedConnection.lanes?.dom?.status).toBe('LIVE')
  })
})
