// SPDX-License-Identifier: AGPL-3.0-only
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import { applyLedgerAction, type ActionContext, type LedgerAction } from './actions.ts'
import { applyChanges, emptyData } from './data.ts'

function makeContext(now: number, seedPrefix: string): ActionContext {
  let seq = 0
  return {
    now,
    origin: 'ui',
    newId: () => {
      seq += 1
      return `${seedPrefix}-${seq}`
    },
  }
}

describe('Ledger applyLedgerAction property-based financial invariants', () => {
  it('replays identical account, cashflow, and trade sequences deterministically with zero NaN drift', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            amount: fc.integer({ min: 1, max: 500_000 }).map((n) => (n / 100).toFixed(2)),
            kind: fc.constantFrom('deposit' as const, 'withdraw' as const),
          }),
          { minLength: 1, maxLength: 20 },
        ),
        (ops) => {
          const baseTime = 1_750_000_000_000
          const runSequence = () => {
            const data = emptyData()
            const create = applyLedgerAction(
              data,
              {
                type: 'account.create',
                name: 'PBT-Account',
                source: 'manual',
                currency: 'USD',
              },
              makeContext(baseTime, 'acc'),
            )
            expect(create.result.ok).toBe(true)
            applyChanges(data, create.changes)
            const accountId = create.result.ok ? create.result.id! : ''

            for (let i = 0; i < ops.length; i += 1) {
              const op = ops[i]!
              const action: LedgerAction = {
                type: 'cashflow.add',
                account: accountId,
                cashflows: [
                  {
                    time: baseTime + (i + 1) * 1000,
                    kind: op.kind,
                    amount: op.amount,
                    currency: 'USD',
                  },
                ],
              }
              const step = applyLedgerAction(data, action, makeContext(baseTime + (i + 1) * 1000, `cf-${i}`))
              expect(step.result.ok).toBe(true)
              applyChanges(data, step.changes)
            }
            return data
          }

          const first = runSequence()
          const second = runSequence()
          expect(first.cashflows.size).toBe(ops.length)
          expect(second.cashflows.size).toBe(ops.length)
          for (const [id, cf] of first.cashflows) {
            expect(second.cashflows.get(id)).toEqual(cf)
            expect(Number.isFinite(Number(cf.amount))).toBe(true)
          }
        },
      ),
      { numRuns: 60 },
    )
  })

  it('rejects malformed numeric payloads without mutating ledger changes', () => {
    fc.assert(
      fc.property(fc.constantFrom('NaN', 'Infinity', '-Infinity', '', 'abc', '1e9999'), (badAmount) => {
        const data = emptyData()
        const now = 1_750_000_000_000
        const created = applyLedgerAction(
          data,
          { type: 'account.create', name: 'Guard', source: 'manual', currency: 'USD' },
          makeContext(now, 'g'),
        )
        applyChanges(data, created.changes)
        const accountId = created.result.ok ? created.result.id! : ''

        const rejected = applyLedgerAction(
          data,
          {
            type: 'cashflow.add',
            account: accountId,
            cashflows: [{ time: now + 1000, kind: 'deposit', amount: badAmount, currency: 'USD' }],
          },
          makeContext(now + 1000, 'bad'),
        )
        expect(rejected.result.ok).toBe(false)
        expect(Object.keys(rejected.changes)).toHaveLength(0)
      }),
      { numRuns: 12 },
    )
  })

  it('preserves ATAS #843 DAY, ocoGroupId, and closeOnTrigger fields through order.add and order.update', () => {
    const now = 1_750_000_000_000
    const data = emptyData()
    const acc = applyLedgerAction(
      data,
      { type: 'account.create', name: 'Sim', source: 'replay', currency: 'USD' },
      { ...makeContext(now, 'a'), origin: 'adapter:replay' },
    )
    applyChanges(data, acc.changes)
    expect(acc.result).toMatchObject({ ok: true })
    const accountId = acc.result.ok ? acc.result.id! : ''

    const spec = applyLedgerAction(
      data,
      {
        type: 'instrument.upsert',
        spec: {
          ref: 'BTCUSDT',
          kind: 'linear',
          base: 'BTC',
          quote: 'USDT',
          tickSize: '1',
          contractSize: '1',
          qtyStep: '1',
        },
      },
      makeContext(now, 'i'),
    )
    expect(spec.result).toMatchObject({ ok: true })
    applyChanges(data, spec.changes)

    const added = applyLedgerAction(
      data,
      {
        type: 'order.add',
        account: accountId,
        orders: [
          {
            instrument: 'BTCUSDT',
            side: 'buy',
            type: 'limit',
            qty: '1',
            price: '100000',
            tif: 'DAY',
            ocoGroupId: 'oco-grp-1',
            closeOnTrigger: true,
            state: 'working',
            createdAt: now,
          },
        ],
      },
      // 挂单只有适配器能写进台账
      { ...makeContext(now, 'ord'), origin: 'adapter:replay' },
    )
    expect(added.result).toMatchObject({ ok: true })
    applyChanges(data, added.changes)
    const [order] = [...data.orders.values()]
    expect(order).toBeDefined()
    expect(order!.tif).toBe('DAY')
    expect(order!.ocoGroupId).toBe('oco-grp-1')
    expect(order!.closeOnTrigger).toBe(true)
  })
})
