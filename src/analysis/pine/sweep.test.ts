// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { serviceLink } from '../../connections/sources/service-sources'
import type { FromPine, SweepCell, ToPine } from './protocol'
import { sweepPine, type SweepJob } from './sweep'

const MARKET = {
  bars: Float64Array.from([1_700_000_000_000, 100, 102, 99, 101, 50]),
  intervalMs: 60_000,
  tick: 0.01,
}

const JOBS: SweepJob[] = [
  { source: '//@version=6\nstrategy("A")', inputs: { in_0: 3 } },
  { source: '//@version=6\nstrategy("A")', inputs: { in_0: 5 } },
  { source: '//@version=6\nstrategy("B")', inputs: { in_0: 7 } },
]

function ndjsonStream(lines: unknown[]): ReadableStream<Uint8Array> {
  const encoded = new TextEncoder().encode(lines.map((line) => JSON.stringify(line)).join('\n') + '\n')
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoded)
      controller.close()
    },
  })
}

function installFakeWorker(onSweep: (id: number) => SweepCell | null) {
  const posted: number[] = []
  class FakeWorker {
    onmessage: ((event: MessageEvent<FromPine>) => void) | null = null
    onerror: ((event: Event) => void) | null = null
    postMessage(message: ToPine) {
      if (message.type !== 'sweep') return
      posted.push(message.id)
      queueMicrotask(() => {
        this.onmessage?.({
          data: { type: 'swept', id: message.id, cell: onSweep(message.id) },
        } as MessageEvent<FromPine>)
      })
    }
    terminate() {}
    addEventListener() {}
    removeEventListener() {}
  }
  vi.stubGlobal('Worker', FakeWorker)
  return posted
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('sweepPine', () => {
  it('优先走本机服务流式返回并去重源码，不拉起浏览器 Worker', async () => {
    vi.spyOn(serviceLink, 'endpoint').mockReturnValue({ url: 'http://127.0.0.1:4321', token: 'tok' })
    const posted = installFakeWorker(() => ({ net: -1, trades: 0, drawdown: 0 }))
    let capturedBody = ''
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        capturedBody = typeof init?.body === 'string' ? init.body : ''
        return new Response(
          ndjsonStream([
            { type: 'start', total: 3, backend: 'flat_ir_cpu', device: null },
            {
              type: 'cells',
              items: [
                { index: 2, cell: { net: 30, trades: 4, drawdown: -5 } },
                { index: 0, cell: { net: 10, trades: 2, drawdown: -1 } },
                { index: 1, cell: null },
              ],
            },
            { type: 'done' },
          ]),
          { status: 200 },
        )
      }),
    )

    const cells = new Map<number, SweepCell | null>()
    await new Promise<void>((resolve) => {
      sweepPine(MARKET, JOBS, [2, 0, 1], (index, cell) => cells.set(index, cell), resolve)
    })

    expect(posted).toEqual([])
    expect(cells.get(2)).toEqual({ net: 30, trades: 4, drawdown: -5 })
    expect(cells.get(0)).toEqual({ net: 10, trades: 2, drawdown: -1 })
    expect(cells.get(1)).toBeNull()

    const payload = JSON.parse(capturedBody) as { sources: string[]; jobs: { sourceIndex: number }[]; order: number[] }
    expect(payload.sources).toEqual(['//@version=6\nstrategy("A")', '//@version=6\nstrategy("B")'])
    expect(payload.jobs.map((job) => job.sourceIndex)).toEqual([0, 0, 1])
    expect(payload.order).toEqual([2, 0, 1])
  })

  it('本机服务返回 503 或半路断连时静默回退浏览器 Worker，仅补算剩余格位', async () => {
    vi.spyOn(serviceLink, 'endpoint').mockReturnValue({ url: 'http://127.0.0.1:4321', token: 'tok' })
    const posted = installFakeWorker((id) => ({ net: id * 100, trades: 1, drawdown: id === 0 ? 0 : -id }))
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        // 只吐出第 2 格后连接提前结束（无 done），应仅补算 0 和 1。
        return new Response(
          ndjsonStream([
            { type: 'start', total: 3, backend: 'flat_ir_cpu', device: null },
            { type: 'cell', index: 2, cell: { net: 999, trades: 9, drawdown: -9 } },
          ]),
          { status: 200 },
        )
      }),
    )

    const cells = new Map<number, SweepCell | null>()
    await new Promise<void>((resolve) => {
      sweepPine(MARKET, JOBS, [2, 0, 1], (index, cell) => cells.set(index, cell), resolve)
    })

    expect(posted.sort((a, b) => a - b)).toEqual([0, 1])
    expect(cells.get(2)).toEqual({ net: 999, trades: 9, drawdown: -9 })
    expect(cells.get(0)).toEqual({ net: 0, trades: 1, drawdown: 0 })
    expect(cells.get(1)).toEqual({ net: 100, trades: 1, drawdown: -1 })
  })

  it('未连上本机服务时直接走浏览器 Worker', async () => {
    vi.spyOn(serviceLink, 'endpoint').mockReturnValue(null)
    const posted = installFakeWorker((id) => ({ net: id + 1, trades: 1, drawdown: 0 }))
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)

    const cells = new Map<number, SweepCell | null>()
    await new Promise<void>((resolve) => {
      sweepPine(MARKET, JOBS, [0, 1], (index, cell) => cells.set(index, cell), resolve)
    })

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(posted.sort((a, b) => a - b)).toEqual([0, 1])
    expect(cells.get(0)).toEqual({ net: 1, trades: 1, drawdown: 0 })
    expect(cells.get(1)).toEqual({ net: 2, trades: 1, drawdown: 0 })
  })
})
