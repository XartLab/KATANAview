import { describe, expect, it } from 'vitest'
import { context, fixture, verb } from './test-support'
import { mutationOutput } from './contracts'

function freeze(value: unknown) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child)
    Object.freeze(value)
  }
}

const mutations = [
  ['workspace.switch', { workspaceId: 'other' }],
  ['workspace.create', { name: '纯转换', templateId: 'multi-symbol-compare' }],
  ['workspace.applyTemplate', { workspaceId: 'ws-1', templateId: 'multi-symbol-compare' }],
  ['workspace.close', { workspaceId: 'ws-1' }],
  ['panel.open', { workspaceId: 'ws-1', containerId: 'c-1', panelType: 'chart' }],
  ['panel.close', { instanceId: 'p-3' }],
  ['panel.activate', { containerId: 'c-1', instanceId: 'p-2' }],
  ['panel.move', { instanceId: 'p-1', targetContainerId: 'c-2' }],
  ['panel.split', { instanceId: 'p-1' }],
  ['panel.configure', { instanceId: 'p-1', config: { nested: { visible: true } } }],
  ['panel.setGroup', { instanceId: 'p-1', linkGroup: null }],
  ['panel.pinSymbol', { instanceId: 'p-4', instrumentCode: '600519' }],
  ['group.setSymbol', { workspaceId: 'ws-1', linkGroup: 'B', instrumentCode: 'BTC' }],
] as const

describe('L0 纯转换与 CAS 补丁契约', () => {
  it.each(mutations)('%s 不修改冻结输入，相同输入产生相同结果，diff 可重建提交快照', async (id, input) => {
    const initial = fixture()
    initial.workspaces.push({ ...structuredClone(initial.workspaces[0]), id: 'other', panelInstances: [], containers: [], layout: [] })
    freeze(initial)
    freeze(input)
    const results = []
    for (let index = 0; index < 2; index += 1) {
      const ctx = context(initial)
      const committed = ctx.state
      const result = mutationOutput.parse(await verb(id).handler(input, {
        ...ctx, state: { ...committed, snapshot: () => initial },
      }))
      expect({ ...initial, ...result.diff }).toEqual(committed.snapshot())
      expect(committed.snapshot().feedConnection).toEqual(initial.feedConnection)
      expect(committed.snapshot().tradingLock).toEqual(initial.tradingLock)
      expect(result.revision).toBe(1)
      results.push(result)
    }
    expect(results[0]).toEqual(results[1])
  })

  it('revision 与 snapshot 两次读取之间发生提交时也必须冲突', async () => {
    const initial = fixture()
    const ctx = context(initial)
    const committed = ctx.state
    const winner = structuredClone(initial)
    winner.workspaces[0].name = '竞争方已提交'
    const interleaved = {
      ...committed,
      snapshot() {
        committed.replace(winner, 0)
        return committed.snapshot()
      },
    }
    await expect(verb('group.setSymbol').handler({ workspaceId: 'ws-1', linkGroup: 'A', instrumentCode: 'ETH' }, { ...ctx, state: interleaved }))
      .rejects.toMatchObject({ name: 'RevisionConflictError', expectedRevision: 0, actualRevision: 1 })
    expect(committed.snapshot()).toEqual(winner)
    expect(committed.revision()).toBe(1)
  })
})
