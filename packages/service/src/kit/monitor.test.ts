import { describe, expect, it } from 'vite-plus/test'
import { createKitMonitor } from './monitor.ts'
import type { KitRuntime, KitScale } from './process.ts'

const now = 1_800_000_000_000
const steps: Record<string, number> = {
  '1Dutc': 86_400_000,
  '1H': 3_600_000,
  '15m': 900_000,
  '5m': 300_000,
  '1m': 60_000,
}
const required: Record<KitScale, number> = { '1d': 3, '1h': 3, '15m': 3, '5m': 3, '1m': 3 }

describe('KiT live monitor', () => {
  it('uses confirmed real-source inputs and publishes model results for both instruments', async () => {
    const rest = {
      async candles({ bar }: { bar: string }) {
        const step = steps[bar]
        const end = Math.floor(now / step) * step
        return [1, 2, 3].map((n) => [String(end - n * step), '10', '12', '9', '11', '10', '1', '11', '1'])
      },
    }
    let clock = now
    let calls = 0
    const runtime: KitRuntime = {
      async start() {
        return required
      },
      async predict(_symbol, scale, bars) {
        calls++
        return [
          {
            scale,
            nativeScale: scale,
            status: 'ready',
            mode: 'native',
            inputEnd:
              bars.at(-1)![0] + steps[{ '1d': '1Dutc', '1h': '1H', '15m': '15m', '5m': '5m', '1m': '1m' }[scale]],
            generatedAt: now,
            targetStart: now,
            targetEnd: now + 60_000,
            samples: 16,
            trajectory: {
              times: [
                bars.at(-1)![0] + 2 * steps[{ '1d': '1Dutc', '1h': '1H', '15m': '15m', '5m': '5m', '1m': '1m' }[scale]],
              ],
              paths: Array.from({ length: 16 }, () => [10]),
            },
            close: { q05: 9, q50: 10, q95: 12 },
          },
        ]
      },
      close() {},
    }
    const monitor = createKitMonitor({ rest, runtime, now: () => clock, intervalMs: 60_000 })
    await monitor.start()
    expect(calls).toBe(10)
    expect(monitor.snapshot().rows.filter((row) => row.status === 'ready')).toHaveLength(10)
    expect(monitor.snapshot().source).toBe('OKX public')
    clock += 120_000
    expect(monitor.snapshot().rows.filter((row) => row.status === 'stale')).toHaveLength(10)
    monitor.close()
  })

  it('exposes worker startup failure without publishing fabricated predictions', async () => {
    const runtime: KitRuntime = {
      async start() {
        throw new Error('missing checkpoint')
      },
      async predict() {
        throw new Error('not reached')
      },
      close() {},
    }
    const monitor = createKitMonitor({
      rest: {
        async candles() {
          return []
        },
      },
      runtime,
      now: () => now,
      intervalMs: 60_000,
    })
    await monitor.start()
    expect(monitor.snapshot().message).toContain('missing checkpoint')
    expect(monitor.snapshot().rows.every((row) => row.status !== 'ready')).toBe(true)
    monitor.close()
  })

  it('ignores late worker startup after stop', async () => {
    let release!: (value: Record<KitScale, number>) => void
    const startup = new Promise<Record<KitScale, number>>((resolve) => {
      release = resolve
    })
    const runtime: KitRuntime = {
      start: () => startup,
      async predict() {
        throw new Error('not reached')
      },
      close() {},
    }
    const monitor = createKitMonitor({
      rest: {
        async candles() {
          throw new Error('not reached')
        },
      },
      runtime,
    })
    const started = monitor.start()
    monitor.close()
    release(required)
    await started
    expect(monitor.snapshot().status).toBe('idle')
    expect(monitor.snapshot().rows.every((row) => row.status === 'pending')).toBe(true)
  })
  it('stops backfill after the in-flight request completes', async () => {
    let release!: (page: string[][]) => void
    const page = new Promise<string[][]>((resolve) => {
      release = resolve
    })
    let calls = 0
    const rest = {
      candles() {
        calls++
        return page
      },
    }
    const runtime: KitRuntime = {
      async start() {
        return required
      },
      async predict() {
        throw new Error('not reached')
      },
      close() {},
    }
    const monitor = createKitMonitor({ rest, runtime, now: () => now })
    const started = monitor.start()
    await Promise.resolve()
    expect(calls).toBe(1)
    monitor.close()
    release([
      [
        String(Math.floor(now / steps['1Dutc']) * steps['1Dutc'] - steps['1Dutc']),
        '10',
        '12',
        '9',
        '11',
        '10',
        '1',
        '11',
        '1',
      ],
    ])
    await started
    expect(calls).toBe(1)
    expect(monitor.snapshot().status).toBe('idle')
  })
})
