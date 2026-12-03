// SPDX-License-Identifier: AGPL-3.0-only
import { D } from '@katanaview/ledger'
import { describe, expect, it } from 'vite-plus/test'
import { createAshareHistory } from './ashare-history.ts'

describe('KiT historical paper service', () => {
  it('does not run before requested and reports preparation errors without a fabricated result', async () => {
    let calls = 0
    const service = createAshareHistory({
      load: async () => {
        calls++
        throw new Error('missing history')
      },
    })
    expect(service.snapshot()).toEqual({ status: 'idle' })
    expect(calls).toBe(0)
    await service.start()
    expect(calls).toBe(1)
    expect(service.snapshot()).toEqual({ status: 'error', message: 'missing history' })
    service.close()
  })

  it('coalesces repeated starts while loading and ignores a late result after close', async () => {
    let release!: () => void
    const waiting = new Promise<void>((resolve) => {
      release = resolve
    })
    let calls = 0
    const service = createAshareHistory({
      load: async () => {
        calls++
        await waiting
        throw new Error('late')
      },
    })
    const first = service.start()
    const second = service.start()
    expect(calls).toBe(1)
    expect(service.snapshot()).toEqual({ status: 'running' })
    service.close()
    release()
    await Promise.all([first, second])
    expect(service.snapshot()).toEqual({ status: 'idle' })
  })

  it.runIf(Boolean(process.env.KATANA_KIT_HISTORY_ROOT))(
    'runs the configured local KiT and TDX history through five isolated accounts',
    async () => {
      const service = createAshareHistory()
      try {
        await service.start()
        const value = service.snapshot()
        expect(value.status, value.message).toBe('ready')
        expect(value.result?.universe).toBe(100)
        expect(value.result?.runs).toHaveLength(5)
        expect(
          value.result?.runs.every((run) => run.signals.length >= 2 && run.fills.length > 0 && Number(run.cash) >= 0),
        ).toBe(true)
        for (const run of value.result!.runs) {
          let cash = new D(1_000_000)
          const holdings = new Map<string, InstanceType<typeof D>>()
          for (const fill of run.fills) {
            const qty = new D(fill.qty)
            const notional = qty.times(fill.price)
            cash = (fill.side === 'buy' ? cash.minus(notional) : cash.plus(notional)).minus(fill.fees)
            holdings.set(
              fill.symbol,
              (holdings.get(fill.symbol) ?? new D(0)).plus(fill.side === 'buy' ? qty : qty.times(-1)),
            )
            expect(cash.gte(0)).toBe(true)
          }
          expect(cash.minus(run.cash).abs().lt('0.0001')).toBe(true)
          for (const pos of run.positions) expect(holdings.get(pos.symbol)?.eq(pos.qty)).toBe(true)
          for (const [symbol, qty] of holdings)
            expect(qty.eq(run.positions.find((pos) => pos.symbol === symbol)?.qty ?? 0)).toBe(true)
          const equity = run.positions.reduce((sum, pos) => sum.plus(new D(pos.qty).times(pos.close)), cash)
          expect(equity.minus(run.equity).abs().lt('0.0001')).toBe(true)
        }
        console.log(
          JSON.stringify(
            value.result?.runs.map(({ strategy, fills, cash, equity }) => ({
              strategy,
              fills: fills.length,
              cash,
              equity,
            })),
          ),
        )
      } finally {
        service.close()
      }
    },
    60000,
  )
})
