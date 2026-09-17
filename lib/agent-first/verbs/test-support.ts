import { expect } from 'vitest'
import { VERB_REGISTRY, type VerbContext } from '../verb-registry'
import type { L0State } from '../l0-schema'
import { createMemoryWorkspaceStatePort, RevisionConflictError } from '../workspace-state-port'

export function fixture(): L0State {
  return {
    schemaVersion: 1, capturedAt: 123, activeWorkspaceId: 'ws-1',
    workspaces: [{
      id: 'ws-1', name: '主工作区',
      panelInstances: [
        { id: 'p-1', panelType: 'chart', containerId: 'c-1', linkGroup: 'A', settings: { interval: '1m' }, mode: 'FIXTURE' },
        { id: 'p-2', panelType: 'tape', containerId: 'c-1', linkGroup: 'A', settings: {}, mode: 'FIXTURE' },
        { id: 'p-3', panelType: 'watchlist', containerId: 'c-2', linkGroup: null, settings: {}, mode: 'FIXTURE' },
        { id: 'p-4', panelType: 'chart', containerId: 'c-3', linkGroup: null, pinnedInstrument: { code: 'ETH-USDT', venue: 'BINANCE' }, settings: { symbol: 'ETH-USDT' }, mode: 'FIXTURE' },
      ],
      containers: [
        { id: 'c-1', memberIds: ['p-1', 'p-2'], activeId: 'p-1' },
        { id: 'c-2', memberIds: ['p-3'], activeId: 'p-3' },
        { id: 'c-3', memberIds: ['p-4'], activeId: 'p-4' },
      ],
      layout: [
        { i: 'c-1', x: 0, y: 0, w: 6, h: 13, minW: 3, minH: 8 },
        { i: 'c-2', x: 6, y: 0, w: 3, h: 13 },
        { i: 'c-3', x: 0, y: 13, w: 6, h: 13 },
      ],
      groupQuotes: {
        A: { code: 'BTC-USDT', venue: 'BINANCE' },
        B: { code: '600519.SS', venue: 'SSE' },
        C: { code: '830799.BJ', venue: 'BSE' },
        D: { code: '300750.SZ', venue: 'SZSE' },
      },
    }],
    feedConnection: { mode: 'FIXTURE PLAYBACK', quality: 'FIXTURE', replay: false },
    tradingLock: { locked: true },
  }
}

export function context(initial = fixture()): VerbContext {
  return { state: createMemoryWorkspaceStatePort(initial), sessionId: 'test-server', toolCallId: 'test-call' }
}

export function verb(id: string) {
  const entry = VERB_REGISTRY.find((item) => item.id === id)
  if (!entry) throw new Error(`Missing verb: ${id}`)
  return entry
}

export async function rejected(id: string, input: unknown, initial = fixture()) {
  const ctx = context(initial)
  await expect(verb(id).handler(input, ctx)).rejects.toMatchObject({ name: 'VerbPreconditionError', verb: id, reason: expect.any(String) })
  expect(ctx.state.snapshot()).toEqual(initial)
  expect(ctx.state.revision()).toBe(0)
}

/** 两个读者持有同一 revision 的快照；提交共用真实内存 port，而非 mock replace。 */
export async function race(id: string, input: unknown, initial = fixture()) {
  const memory = createMemoryWorkspaceStatePort(initial)
  const expectedRevision = memory.revision()
  const snapshot = memory.snapshot()
  const reader = (): VerbContext => ({
    sessionId: 'test-server', toolCallId: 'race',
    state: { snapshot: () => structuredClone(snapshot), revision: () => expectedRevision, replace: memory.replace },
  })
  const results = await Promise.allSettled([
    verb(id).handler(input, reader()),
    verb(id).handler(input, reader()),
  ])
  expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
  const failed = results.find((result) => result.status === 'rejected')
  expect(failed?.status === 'rejected' ? failed.reason : null).toBeInstanceOf(RevisionConflictError)
  expect(memory.revision()).toBe(1)
  return memory.snapshot()
}
