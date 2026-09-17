import { createHash } from 'node:crypto'
import { z } from 'zod'
import { l0StateSchema, type L0State } from '../l0-schema'

// 运行证据记录沿用 L0，不另造签名字段；签名是可信会话归属，不是公钥签名。
export const runEvidenceSchema = l0StateSchema.shape.runEvidence.unwrap().element
export type RunEvidence = z.infer<typeof runEvidenceSchema>
export const evidenceRefSchema = z.strictObject({
  workspaceId: z.string().min(1),
  revision: z.number().int().positive(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
})

export function snapshotHash(snapshot: L0State): string {
  return createHash('sha256').update(JSON.stringify(l0StateSchema.parse(snapshot))).digest('hex')
}

export function verifyFlowEvidence(evidence: RunEvidence, snapshot: L0State): boolean {
  try {
    const ref = evidenceRefSchema.safeParse(JSON.parse(evidence.ref ?? 'null'))
    return ref.success && evidence.kind === 'snapshot' && evidence.verb === 'evidence.capture' &&
      evidence.signedBy.length > 0 && snapshot.workspaces.length === 1 &&
      snapshot.workspaces[0].id === ref.data.workspaceId && snapshotHash(snapshot) === ref.data.sha256
  } catch {
    return false
  }
}

export const flowStepSchema = z.strictObject({
  verb: z.string().min(1),
  revision: z.number().int().nonnegative(),
  assertion: z.string().min(1),
  passed: z.boolean(),
  ref: z.string().optional(),
})
export type FlowStep = z.infer<typeof flowStepSchema>

export const flowRunEvidenceSchema = z.strictObject({
  runId: z.uuid(),
  flow: z.literal('opening-routine'),
  status: z.literal('done'),
  evidence: runEvidenceSchema,
  capturedSnapshot: l0StateSchema,
  steps: z.array(flowStepSchema).min(1),
}).refine((value) => value.steps.every((step) => step.passed) &&
  verifyFlowEvidence(value.evidence, value.capturedSnapshot), '运行证据哈希或后置断言不成立')
