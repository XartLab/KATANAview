// SPDX-License-Identifier: AGPL-3.0-only
// Public read-only RFQ provider wire contract (#2038, #2629, #2445).
// Strictly distinct from continuous exchange L2 orderbook and synthetic spread messages (#2316).
// Pure module: zero Node builtins, zero DOM, import strictly via @katanaview/market/wire/rfq.

import { z } from 'zod'
import {
  fixingPublicationSchema,
  otcForwardBookingSchema,
  otcLoanOrRepoBookingSchema,
  predictionEventQuoteSchema,
  rfqExecutionReceiptSchema,
  rfqProviderCapabilitiesSchema,
  rfqQuoteSchema,
  rfqRequestSchema,
} from '@katanaview/rfq-core'

export const rfqWireEnvelopeSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('rfq.capabilities'),
    protocolKind: z.literal('otc_rfq'),
    payload: rfqProviderCapabilitiesSchema,
  }),
  z.object({
    kind: z.literal('rfq.request'),
    protocolKind: z.literal('otc_rfq'),
    payload: rfqRequestSchema,
  }),
  z.object({
    kind: z.literal('rfq.quote'),
    protocolKind: z.literal('otc_rfq'),
    payload: rfqQuoteSchema,
  }),
  z.object({
    kind: z.literal('rfq.fixing'),
    protocolKind: z.literal('otc_rfq'),
    payload: fixingPublicationSchema,
  }),
  z.object({
    kind: z.literal('rfq.receipt'),
    protocolKind: z.literal('otc_rfq'),
    payload: rfqExecutionReceiptSchema,
  }),
  z.object({
    kind: z.literal('rfq.prediction_quote'),
    protocolKind: z.literal('otc_rfq'),
    payload: predictionEventQuoteSchema,
  }),
  z.object({
    kind: z.literal('rfq.forward_booking'),
    protocolKind: z.literal('otc_rfq'),
    payload: otcForwardBookingSchema,
  }),
  z.object({
    kind: z.literal('rfq.loan_booking'),
    protocolKind: z.literal('otc_rfq'),
    payload: otcLoanOrRepoBookingSchema,
  }),
])

export type RfqWireEnvelope = z.infer<typeof rfqWireEnvelopeSchema>

export interface RfqWireSnapshot {
  readonly protocolKind: 'otc_rfq'
  readonly capabilities: readonly z.infer<typeof rfqProviderCapabilitiesSchema>[]
  readonly requests: readonly z.infer<typeof rfqRequestSchema>[]
  readonly quotes: readonly z.infer<typeof rfqQuoteSchema>[]
  readonly fixings: readonly z.infer<typeof fixingPublicationSchema>[]
  readonly receipts: readonly z.infer<typeof rfqExecutionReceiptSchema>[]
}

export const rfqWireSnapshotSchema = z.object({
  protocolKind: z.literal('otc_rfq'),
  capabilities: z.array(rfqProviderCapabilitiesSchema),
  requests: z.array(rfqRequestSchema),
  quotes: z.array(rfqQuoteSchema),
  fixings: z.array(fixingPublicationSchema),
  receipts: z.array(rfqExecutionReceiptSchema),
})

export function parseRfqWireEnvelope(raw: unknown): RfqWireEnvelope | null {
  const res = rfqWireEnvelopeSchema.safeParse(raw)
  return res.success ? res.data : null
}

export function parseRfqWireSnapshot(raw: unknown): RfqWireSnapshot | null {
  const res = rfqWireSnapshotSchema.safeParse(raw)
  return res.success ? res.data : null
}
