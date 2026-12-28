// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import vectors from './replay-engine.vectors.json' with { type: 'json' }
import {
  createNativeReplayEngine,
  createReferenceReplayEngine,
  type ReplayOrderSpec,
  type ReplayPrintSpec,
} from './index'

describe('@katanaview/replay-engine golden vectors', () => {
  it('matches reference BigInt engine across limit, DAY, OCO, and closeOnTrigger scenarios', () => {
    for (const scenario of vectors.scenarios) {
      const eng = createReferenceReplayEngine(vectors.commissionRate, vectors.commissionPerUnit)
      for (const order of scenario.orders as readonly ReplayOrderSpec[]) {
        eng.submit(order)
      }
      const events = eng.onPrints(scenario.prints as readonly ReplayPrintSpec[])
      expect(events).toEqual(scenario.expectedEvents)
    }
  })

  it('matches compiled Rust NAPI addon when native binary is present', () => {
    const probe = createNativeReplayEngine(vectors.commissionRate, vectors.commissionPerUnit)
    if (!probe) return
    for (const scenario of vectors.scenarios) {
      const eng = createNativeReplayEngine(vectors.commissionRate, vectors.commissionPerUnit)!
      for (const order of scenario.orders as readonly ReplayOrderSpec[]) {
        eng.submit(order)
      }
      const events = eng.onPrints(scenario.prints as readonly ReplayPrintSpec[])
      expect(events).toEqual(scenario.expectedEvents)
    }
  })
})
