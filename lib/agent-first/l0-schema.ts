import { z } from 'zod'

export const panelModeSchema = z.enum(['FIXTURE', 'LIVE', 'PARTIAL', 'STALE', 'SNAPSHOT'])
export const panelTierSchema = z.enum(['HOT', 'WARM', 'SLOW', 'HYBRID', 'AUDIT'])
export const panelTransportSchema = z.enum(['kd-feed', 'amarket', 'query', 'worker-job', 'local'])
export const linkGroupSchema = z.union([z.enum(['A', 'B', 'C', 'D']), z.null()])
export const feedModeSchema = z.enum(['FIXTURE PLAYBACK', 'REPLAY', 'LIVE'])
export const accountKindSchema = z.enum(['模拟交易账户', '实盘交易账户', '回放账户'])
export const evidenceKindSchema = z.enum(['snapshot', 'screenshot', 'verb-result'])

const instrumentSchema = z
  .object({
    code: z.string(),
    venue: z.string(),
    marketType: z.string().optional(),
  })
  .strict()

const panelInstanceSchema = z
  .object({
    id: z.string(),
    panelType: z.string(),
    containerId: z.string(),
    linkGroup: linkGroupSchema,
    pinnedInstrument: instrumentSchema.nullable().optional(),
    settings: z.record(z.string(), z.unknown()),
    mode: panelModeSchema,
    tier: panelTierSchema.optional(),
    transport: panelTransportSchema.optional(),
  })
  .strict()

const containerSchema = z
  .object({
    id: z.string(),
    memberIds: z.array(z.string()).min(1),
    activeId: z.string(),
  })
  .strict()

const layoutItemSchema = z.object({
  i: z.string(),
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
  minW: z.number().optional(),
  minH: z.number().optional(),
}).strict()

const workspaceSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    templateId: z.string().optional(),
    universe: z.string().optional(),
    panelInstances: z.array(panelInstanceSchema),
    containers: z.array(containerSchema),
    layout: z.array(layoutItemSchema).optional(),
    groupQuotes: z
      .object({
        A: instrumentSchema,
        B: instrumentSchema,
        C: instrumentSchema,
        D: instrumentSchema,
      })
      .strict(),
  })
  .strict()

const laneStateSchema = z
  .object({
    status: z.enum(['LIVE', 'STALE', 'PARTIAL', 'EMPTY', 'ERROR', 'UNAVAILABLE', 'FIXTURE']),
    source: z.string().optional(),
    lastUpdated: z.number().int().nullable().optional(),
  })
  .strict()

const feedConnectionSchema = z
  .object({
    mode: feedModeSchema,
    quality: z.string(),
    seq: z.number().int().optional(),
    clock: z.number().optional(),
    replay: z.boolean(),
    playing: z.boolean().optional(),
    lanes: z
      .object({
        dom: laneStateSchema.optional(),
        tape: laneStateSchema.optional(),
        footprint: laneStateSchema.optional(),
        liquidity: laneStateSchema.optional(),
        quote: laneStateSchema.optional(),
      })
      .strict()
      .optional(),
  })
  .strict()

const replaySessionSchema = z
  .object({
    status: z.string(),
    instrument: instrumentSchema,
    interval: z.string().nullable().optional(),
    cursor: z.number().int(),
    windowBars: z.number().int(),
    playing: z.boolean(),
    stepIntervalMs: z.number().int().optional(),
    candlesLoaded: z.number().int().optional(),
    aggTradesTruncated: z.boolean().optional(),
  })
  .strict()

const tradingLockSchema = z
  .object({
    locked: z.boolean(),
    changedAt: z.number().int().nullable().optional(),
    changedBy: z.union([z.enum(['human', 'system']), z.null()]).optional(),
  })
  .strict()

const tradingAccountSchema = z
  .object({
    kind: accountKindSchema,
    accountId: z.string().optional(),
  })
  .strict()

const runEvidenceSchema = z
  .object({
    id: z.string(),
    kind: evidenceKindSchema,
    at: z.number().int(),
    signedBy: z.string(),
    verb: z.string().optional(),
    ref: z.string().optional(),
  })
  .strict()

export const l0StateSchema = z
  .object({
    schemaVersion: z.literal(1),
    capturedAt: z.number().int(),
    activeWorkspaceId: z.string(),
    workspaces: z.array(workspaceSchema),
    feedConnection: feedConnectionSchema,
    replaySession: replaySessionSchema.nullable().optional(),
    tradingLock: tradingLockSchema,
    tradingAccount: tradingAccountSchema.nullable().optional(),
    runEvidence: z.array(runEvidenceSchema).optional(),
  })
  .strict()

export type L0State = z.infer<typeof l0StateSchema>
