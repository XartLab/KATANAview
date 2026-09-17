import { describe, expect, it } from 'vitest'
import { context, verb, race } from './test-support'
import { runEvidenceSchema, verifyFlowEvidence } from '../flows/run-evidence'

describe('evidence.capture', () => {
  it('签名来自会话，哈希绑定指定工作区捕获前快照，追加而不覆盖历史', async () => {
    const ctx = context()
    const capture = () => verb('evidence.capture').handler({ workspaceId: 'ws-1', kind: 'snapshot' }, ctx)
    const before = ctx.state.snapshot()
    const first = runEvidenceSchema.parse(await capture())
    expect(first).toMatchObject({ kind: 'snapshot', signedBy: ctx.sessionId, verb: 'evidence.capture' })
    expect(verifyFlowEvidence(first, before)).toBe(true)
    const changed = structuredClone(before)
    changed.workspaces[0].name = '篡改'
    expect(verifyFlowEvidence(first, changed)).toBe(false)
    const second = runEvidenceSchema.parse(await capture())
    expect(second.id).not.toBe(first.id)
    expect(ctx.state.snapshot().runEvidence).toEqual([first, second])
    expect(ctx.state.revision()).toBe(2)
    expect(ctx.state.snapshot().tradingLock).toEqual(before.tradingLock)
  })

  it('拒绝 screenshot、身份自报与不存在工作区，失败不写状态', async () => {
    const ctx = context()
    for (const input of [
      { workspaceId: 'ws-1', kind: 'screenshot' },
      { workspaceId: 'ws-1', kind: 'snapshot', sessionId: 'spoof' },
      { workspaceId: 'missing', kind: 'snapshot' },
    ]) await expect(verb('evidence.capture').handler(input, ctx)).rejects.toThrow()
    expect(ctx.state.revision()).toBe(0)
    expect(ctx.state.snapshot().runEvidence).toBeUndefined()
  })

  it('CAS 冲突不覆盖另一捕获的证据', async () => {
    const state = await race('evidence.capture', { workspaceId: 'ws-1', kind: 'snapshot' })
    expect(state.runEvidence).toHaveLength(1)
  })

  it('损坏的证据 ref 判为无效，不抛解析异常', () => {
    expect(verifyFlowEvidence({ id: 'broken', kind: 'snapshot', signedBy: 'session', at: 0, ref: '{' }, context().state.snapshot())).toBe(false)
  })
})
