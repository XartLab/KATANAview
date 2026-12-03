// SPDX-License-Identifier: AGPL-3.0-only
import { createOkxRest, type OkxRest } from '../exchanges/okx/rest.ts'
import { fetchKitHistory, type KitBar } from './history.ts'
import { createKitProcess, type KitResult, type KitRuntime, type KitScale } from './process.ts'

const SYMBOLS = ['BTC-USDT-SWAP', 'ETH-USDT-SWAP'] as const
const FRAMES: readonly { scale: KitScale; bar: string; ms: number; output: readonly string[] }[] = [
  { scale: '1d', bar: '1Dutc', ms: 86_400_000, output: ['1d', '3d'] },
  { scale: '1h', bar: '1H', ms: 3_600_000, output: ['1h', '4h', '12h'] },
  { scale: '15m', bar: '15m', ms: 900_000, output: ['15m'] },
  { scale: '5m', bar: '5m', ms: 300_000, output: ['5m'] },
  { scale: '1m', bar: '1m', ms: 60_000, output: ['1m', '3m'] },
]

type RowStatus = 'pending' | 'loading' | 'ready' | 'insufficient_forecast_coverage' | 'error' | 'stale'
export type KitRow = Omit<Partial<KitResult>, 'status'> & {
  symbol: string
  scale: string
  nativeScale: KitScale
  status: RowStatus
  message?: string
  inputClose?: number
  history?: readonly KitBar[]
}
export type KitSnapshot = {
  status: 'idle' | 'starting' | 'running' | 'error'
  source: 'OKX public'
  message?: string
  rows: KitRow[]
}
export type KitMonitor = { start(): Promise<void>; snapshot(): KitSnapshot; close(): void }

export function createKitMonitor(
  options: { rest?: Pick<OkxRest, 'candles'>; runtime?: KitRuntime; now?: () => number; intervalMs?: number } = {},
): KitMonitor {
  const rest = options.rest ?? createOkxRest()
  const runtime = options.runtime ?? createKitProcess()
  const now = options.now ?? Date.now
  const interval = options.intervalMs ?? 10_000
  const cache = new Map<string, KitBar[]>()
  let rows: KitRow[] = SYMBOLS.flatMap((symbol) =>
    FRAMES.flatMap(({ scale, output }) =>
      output.map((frame) => ({ symbol, scale: frame, nativeScale: scale, status: 'pending' as const })),
    ),
  )
  let status: KitSnapshot['status'] = 'idle'
  let message: string | undefined
  let running = false
  let generation = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let initial: Promise<void> | null = null
  let controller: AbortController | undefined

  const mark = (symbol: string, scale: KitScale, update: (row: KitRow) => KitRow) => {
    rows = rows.map((row) => (row.symbol === symbol && row.nativeScale === scale ? update(row) : row))
  }

  const cycle = async (required: Record<KitScale, number>, mine: number, signal: AbortSignal) => {
    for (const frame of FRAMES) {
      for (const symbol of SYMBOLS) {
        if (!running || mine !== generation) return
        const key = `${symbol}|${frame.scale}`
        const previous = cache.get(key)
        if (!previous)
          mark(symbol, frame.scale, (row) => ({
            symbol,
            scale: row.scale,
            nativeScale: frame.scale,
            status: 'loading',
          }))
        try {
          let bars = await fetchKitHistory(
            rest,
            symbol,
            frame.bar,
            frame.ms,
            required[frame.scale],
            now(),
            previous,
            signal,
          )
          if (!running || mine !== generation) return
          if (!previous)
            bars = await fetchKitHistory(rest, symbol, frame.bar, frame.ms, required[frame.scale], now(), bars, signal)
          if (!running || mine !== generation) return
          cache.set(key, bars)
          if (previous && previous.at(-1)?.[0] === bars.at(-1)?.[0]) continue
          const inputEnd = bars.at(-1)![0] + frame.ms
          const result = await runtime.predict(symbol, frame.scale, bars)
          if (!running || mine !== generation) return
          for (const item of result) {
            if (!frame.output.includes(item.scale) || item.nativeScale !== frame.scale || item.inputEnd !== inputEnd)
              throw new Error('KiT 结果与输入不匹配')
            if (
              item.status === 'ready' &&
              (!item.close ||
                ![item.close.q05, item.close.q50, item.close.q95].every(Number.isFinite) ||
                item.close.q05 <= 0 ||
                item.close.q05 > item.close.q50 ||
                item.close.q50 > item.close.q95 ||
                !Number.isFinite(item.targetStart) ||
                !Number.isFinite(item.targetEnd) ||
                item.targetStart! < inputEnd ||
                item.targetEnd! <= item.targetStart! ||
                !Number.isInteger(item.samples) ||
                item.samples! <= 0)
            )
              throw new Error('KiT 结果格式无效')
            if (item.status === 'ready') {
              const trajectory = item.trajectory
              if (
                !trajectory ||
                trajectory.paths.length !== item.samples ||
                trajectory.times.length === 0 ||
                trajectory.times.some((time, index) => time !== inputEnd + (index + 1) * frame.ms) ||
                trajectory.paths.some(
                  (path) =>
                    path.length !== trajectory.times.length ||
                    path.some((value) => !Number.isFinite(value) || value <= 0),
                )
              ) {
                throw new Error('KiT 预测路径无效')
              }
            }
          }
          mark(symbol, frame.scale, (row) => {
            const item = result.find((entry) => entry.scale === row.scale)
            return item
              ? { ...item, symbol, inputClose: bars.at(-1)![4], history: bars.slice(-150) }
              : {
                  symbol,
                  scale: row.scale,
                  nativeScale: frame.scale,
                  status: 'error',
                  message: 'KiT did not return this timeframe',
                }
          })
        } catch (error) {
          if (!running || mine !== generation) return
          cache.delete(key)
          mark(symbol, frame.scale, (row) => ({
            symbol,
            scale: row.scale,
            nativeScale: frame.scale,
            status: 'error',
            message: error instanceof Error ? error.message : 'KiT computation failed',
          }))
        }
      }
    }
    if (running && mine === generation) timer = setTimeout(() => void cycle(required, mine, signal), interval)
  }

  return {
    start() {
      if (initial) return initial
      running = true
      status = 'starting'
      message = undefined
      const mine = ++generation
      const signal = (controller = new AbortController()).signal
      initial = runtime
        .start()
        .then(async (required) => {
          if (!running || mine !== generation) return
          status = 'running'
          await cycle(required, mine, signal)
        })
        .catch((error: unknown) => {
          if (!running || mine !== generation) return
          status = 'error'
          message = error instanceof Error ? error.message : 'KiT startup failed'
          running = false
          runtime.close()
          initial = null
        })
      return initial
    },
    snapshot() {
      return {
        status,
        source: 'OKX public',
        ...(message ? { message } : {}),
        rows: rows.map((row) => {
          if (row.status !== 'ready' || row.inputEnd === undefined) return row
          const frame = FRAMES.find((entry) => entry.scale === row.nativeScale)!
          return now() - row.inputEnd > frame.ms + 120_000 || (row.targetEnd !== undefined && row.targetEnd <= now())
            ? { ...row, status: 'stale' as const }
            : row
        }),
      }
    },
    close() {
      running = false
      generation++
      controller?.abort()
      clearTimeout(timer)
      runtime.close()
      cache.clear()
      initial = null
      status = 'idle'
      rows = rows.map((row) => ({
        symbol: row.symbol,
        scale: row.scale,
        nativeScale: row.nativeScale,
        status: 'pending',
      }))
    },
  }
}
