// SPDX-License-Identifier: AGPL-3.0-only
// 没回话不等于没下成（#3585）：回话丢了、迟到、断线重连、查单先于收单、重复推送随机打乱，每家直连的交易所跑同一套。
// 守三条：交易所里有的单，台账不能停在「未送达」；软件自己不补发第二张；最后台账和交易所对得上。
import { clientOrderIdOf } from '@katanaview/execution'
import { DIRECT_EXCHANGES } from '@katanaview/ledger'
import fc from 'fast-check'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { SIDES, startLossy, TIMEOUT_MS, type Fate } from '../dev/lossy-exchange.ts'

beforeEach(() => void vi.useFakeTimers({ now: Date.UTC(2026, 11, 30) }))
afterEach(() => void vi.useRealTimers())

type Step =
  | { do: 'place'; type: 'limit' | 'market' | 'stop'; fate: Fate }
  | { do: 'wait'; ms: number }
  | { do: 'offline' }
  | { do: 'online' }
  | { do: 'cancel'; which: number }
  | { do: 'fill'; which: number }

const stepsFor = (windowMs: number) => {
  const orNull = (max: number) => fc.option(fc.integer({ min: 0, max }), { freq: 2 })
  const place = fc.record({
    do: fc.constant('place' as const),
    type: fc.constantFrom('limit' as const, 'market' as const, 'stop' as const),
    fate: fc.record({
      lands: orNull(windowMs - 1),
      reply: orNull(200),
      givesUp: fc.integer({ min: 1, max: TIMEOUT_MS }),
      push: fc.integer({ min: 0, max: 3_000 }),
      pushes: fc.integer({ min: 0, max: 3 }),
    }),
  })
  const step: fc.Arbitrary<Step> = fc.oneof(
    { weight: 4, arbitrary: place },
    {
      weight: 4,
      arbitrary: fc.record({ do: fc.constant('wait' as const), ms: fc.integer({ min: 1, max: windowMs }) }),
    },
    { weight: 2, arbitrary: fc.record({ do: fc.constantFrom('offline' as const, 'online' as const) }) },
    {
      weight: 2,
      arbitrary: fc.record({ do: fc.constantFrom('cancel' as const, 'fill' as const), which: fc.nat({ max: 5 }) }),
    },
  )
  return fc.array(step, { minLength: 2, maxLength: 10 })
}

async function play(provider: (typeof DIRECT_EXCHANGES)[number], steps: Step[]) {
  let fate: Fate = { lands: 0, reply: 0, givesUp: 1, push: 0, pushes: 1 }
  const rig = await startLossy(provider, () => fate)
  const asked: string[] = []
  const heldOf = (id: string) => rig.book.find((item) => item.clientId === clientOrderIdOf(id))
  const undelivered = (id: string) => rig.orders.get(id)?.comment?.includes('未送达') === true
  const check = () => {
    for (const id of asked) expect(undelivered(id) && heldOf(id), '交易所里有的单记成了未送达').toBeFalsy()
  }
  try {
    await vi.advanceTimersByTimeAsync(50)
    for (const step of steps) {
      if (step.do === 'place') {
        fate = step.fate
        const placed = await rig.place(step.type)
        if (placed.ok) asked.push(placed.id!)
        else expect(rig.book.net.up, JSON.stringify(placed.message)).toBe(false)
      } else if (step.do === 'wait') await vi.advanceTimersByTimeAsync(step.ms)
      else if (step.do === 'offline') rig.offline()
      else if (step.do === 'online') rig.online()
      else if (step.do === 'cancel') {
        const id = asked[step.which]
        if (id) void rig.cancel(id)
      } else {
        const held = rig.book.orders[step.which]
        if (held?.kind === 'order') rig.book.end(held, 'filled')
      }
      await vi.advanceTimersByTimeAsync(1)
      check()
    }
    // 连回来，等过所有时限
    await vi.advanceTimersByTimeAsync(100)
    rig.online()
    await vi.advanceTimersByTimeAsync(rig.side.windowMs * 2 + 30_000)
    rig.online()
    await vi.advanceTimersByTimeAsync(1_000)
    check()
    expect([...rig.book.sent.keys()].sort(), '发过的号就是用户下的那几张').toEqual(asked.map(clientOrderIdOf).sort())
    expect(
      [...rig.book.sent.values()].every((count) => count === 1),
      '每张只发一次',
    ).toBe(true)
    expect(rig.unverified()).toEqual([])
    expect(asked.map((id) => ({ id, state: rig.orders.get(id)?.state }))).toEqual(
      asked.map((id) => ({ id, state: heldOf(id)?.state ?? 'rejected' })),
    )
  } finally {
    rig.close()
  }
}

describe.each(DIRECT_EXCHANGES)('%s：没回话的单', (provider) => {
  it('随机打乱丢回话、迟到、断线、撤单、成交、重复推送，三条都守住', { timeout: 120_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(stepsFor(SIDES[provider].windowMs), (steps) => play(provider, steps)),
      { seed: 3585, numRuns: 150, endOnFailure: false },
    )
  })

  it.each(['limit', 'market', 'stop'] as const)('回话丢了、压着时限才收下的 %s：不记未送达', async (type) => {
    const { windowMs } = SIDES[provider]
    await play(provider, [
      { do: 'place', type, fate: { lands: windowMs - 1, reply: null, givesUp: 5, push: 0, pushes: 0 } },
    ])
  })
})
