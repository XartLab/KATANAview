import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { defineVerb, type Verb } from '../verb-registry'
import { runEvidenceSchema, snapshotHash } from '../flows/run-evidence'
import { workspaceFor } from './state'

export const evidenceVerbs: readonly Verb[] = [
  defineVerb({
    id: 'evidence.capture',
    description: '捕获指定工作区 L0 快照哈希，以服务端会话身份追加运行证据；不支持截图。',
    risk: 'read',
    input: z.strictObject({ workspaceId: z.string().min(1), kind: z.literal('snapshot') }),
    output: runEvidenceSchema,
    handler: ({ workspaceId, kind }, { state, sessionId }) => {
      const expectedRevision = state.revision()
      const previous = state.snapshot()
      const workspace = workspaceFor(previous, workspaceId, 'evidence.capture')
      // 与 state.snapshot 的指定工作区投影一致，哈希包含已有证据，不包含自身。
      const snapshot = { ...previous, workspaces: [workspace] }
      const evidence = {
        id: randomUUID(), kind, at: Date.now(), signedBy: sessionId, verb: 'evidence.capture',
        ref: JSON.stringify({ workspaceId, revision: expectedRevision + 1, sha256: snapshotHash(snapshot) }),
      }
      state.replace({ ...previous, runEvidence: [...(previous.runEvidence ?? []), evidence] }, expectedRevision)
      return evidence
    },
  }),
]
