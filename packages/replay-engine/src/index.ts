// SPDX-License-Identifier: AGPL-3.0-only
/**
 * TypeScript bridge and pure BigInt fixed-point reference engine for
 * `@katanaview/replay-engine` (`SCALE = 10^8`).
 */
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const FIXED_SCALE = 100_000_000n
const DAY_MS = 86_400_000

/** Input order submitted to the fixed-point replay matching engine. */
export interface ReplayOrderSpec {
  readonly id: string
  readonly side: 'buy' | 'sell'
  readonly type: 'market' | 'limit' | 'stop' | 'stop_limit'
  readonly qty: string
  readonly price?: string
  readonly stopPrice?: string
  readonly tif?: 'GTC' | 'DAY' | 'IOC' | 'FOK' | 'post_only'
  readonly ocoGroupId?: string
  readonly closeOnTrigger?: boolean
  readonly watchMode?: 'last' | 'mark' | 'bid_ask'
  readonly placedAtMs: number
}

/** Single trade print input. */
export interface ReplayPrintSpec {
  readonly timeMs: number
  readonly price: string
  readonly qty: string
}

/** Output event emitted by the matching engine. */
export interface ReplayMatchEvent {
  readonly kind: 'fill' | 'expire' | 'cancel'
  readonly orderId: string
  readonly price?: string
  readonly qty?: string
  readonly commission?: string
  readonly reason?: string
  readonly timeMs: number
}

/** Matching engine interface shared by the native Rust NAPI addon and BigInt reference. */
export interface ReplayEngineHandle {
  readonly backend: 'rust-napi' | 'ts-bigint-fallback'
  submit(order: ReplayOrderSpec): void
  onPrints(prints: readonly ReplayPrintSpec[]): readonly ReplayMatchEvent[]
}

/** Parses an ASCII decimal string into a BigInt scaled by `10^8`. */
export function parseFixed8(raw: string): bigint {
  const s = raw.trim()
  const neg = s.startsWith('-')
  const body = neg || s.startsWith('+') ? s.slice(1) : s
  const [intPart = '0', fracPart = ''] = body.split('.')
  const padded = fracPart.slice(0, 8).padEnd(8, '0')
  const val = BigInt(intPart || '0') * FIXED_SCALE + BigInt(padded)
  return neg ? -val : val
}

/** Formats a `10^8`-scaled BigInt to canonical stripped decimal string. */
export function formatFixed8(value: bigint): string {
  if (value === 0n) return '0'
  const neg = value < 0n
  const abs = neg ? -value : value
  const intPart = abs / FIXED_SCALE
  const fracPart = abs % FIXED_SCALE
  const sign = neg ? '-' : ''
  if (fracPart === 0n) return `${sign}${intPart.toString()}`
  const trimmed = fracPart.toString().padStart(8, '0').replace(/0+$/, '')
  return `${sign}${intPart.toString()}.${trimmed}`
}

function mulFixed8(a: bigint, b: bigint): bigint {
  const prod = a * b
  const half = prod >= 0n ? FIXED_SCALE / 2n : -(FIXED_SCALE / 2n)
  return (prod + half) / FIXED_SCALE
}

interface NativeBinding {
  NativeReplayEngine: new (
    commissionRate: string,
    commissionPerUnit: string,
  ) => {
    submit(input: {
      id: string
      side: string
      kind: string
      qty: string
      price?: string
      stopPrice?: string
      tif?: string
      ocoGroupId?: string
      closeOnTrigger?: boolean
      watchMode?: string
      placedAtMs: number
    }): void
    onPrintsColumnar(
      times: Float64Array,
      prices: Float64Array,
      qtys: Float64Array,
    ): ReadonlyArray<{
      kind: 'fill' | 'expire' | 'cancel'
      orderId: string
      price?: string
      qty?: string
      commission?: string
      reason?: string
      timeMs: number
    }>
  }
}

function tryLoadNative(): NativeBinding | null {
  const here = dirname(fileURLToPath(import.meta.url))
  const candidate = resolve(here, '..', 'native', `replay-engine.${process.platform}-${process.arch}.node`)
  if (!existsSync(candidate)) return null
  const req = createRequire(import.meta.url)
  return req(candidate) as NativeBinding
}

/** Creates a Rust NAPI engine when the native binary is built, otherwise returns `null`. */
export function createNativeReplayEngine(
  commissionRate: string,
  commissionPerUnit: string,
): ReplayEngineHandle | null {
  const binding = tryLoadNative()
  if (!binding) return null
  const engine = new binding.NativeReplayEngine(commissionRate, commissionPerUnit)
  return {
    backend: 'rust-napi',
    submit(order: ReplayOrderSpec): void {
      engine.submit({
        id: order.id,
        side: order.side,
        kind: order.type,
        qty: order.qty,
        price: order.price,
        stopPrice: order.stopPrice,
        tif: order.tif,
        ocoGroupId: order.ocoGroupId,
        closeOnTrigger: order.closeOnTrigger,
        watchMode: order.watchMode,
        placedAtMs: order.placedAtMs,
      })
    },
    onPrints(prints: readonly ReplayPrintSpec[]): readonly ReplayMatchEvent[] {
      const n = prints.length
      const times = new Float64Array(n)
      const prices = new Float64Array(n)
      const qtys = new Float64Array(n)
      for (let i = 0; i < n; i++) {
        const p = prints[i]!
        times[i] = p.timeMs
        prices[i] = Number(p.price)
        qtys[i] = Number(p.qty)
      }
      return engine.onPrintsColumnar(times, prices, qtys)
    },
  }
}

/** Pure BigInt `10^8` reference matching engine mirroring `src/engine.rs`. */
export function createReferenceReplayEngine(
  commissionRate: string,
  commissionPerUnit: string,
): ReplayEngineHandle {
  const rate = parseFixed8(commissionRate)
  const perUnit = parseFixed8(commissionPerUnit)
  const orders = new Map<string, ReplayOrderSpec & { triggered: boolean }>()

  const utcDay = (ms: number): number => Math.floor(ms / DAY_MS)

  return {
    backend: 'ts-bigint-fallback',
    submit(order: ReplayOrderSpec): void {
      orders.set(order.id, { ...order, triggered: false })
    },
    onPrints(prints: readonly ReplayPrintSpec[]): readonly ReplayMatchEvent[] {
      const events: ReplayMatchEvent[] = []
      for (const tick of prints) {
        const tickPx = parseFixed8(tick.price)
        const nowDay = utcDay(tick.timeMs)

        for (const [id, ord] of [...orders.entries()]) {
          if (ord.tif === 'DAY' && nowDay > utcDay(ord.placedAtMs)) {
            orders.delete(id)
            events.push({ kind: 'expire', orderId: id, reason: 'day_expired', timeMs: tick.timeMs })
          }
        }

        for (const id of [...orders.keys()]) {
          const ord = orders.get(id)
          if (!ord) continue
          let fillPx: bigint | null = null
          if (ord.type === 'market') {
            fillPx = tickPx
          } else if (ord.type === 'limit' && ord.price !== undefined) {
            const lim = parseFixed8(ord.price)
            if ((ord.side === 'buy' && tickPx <= lim) || (ord.side === 'sell' && tickPx >= lim)) {
              fillPx = lim
            }
          } else if (ord.type === 'stop' && ord.stopPrice !== undefined) {
            const st = parseFixed8(ord.stopPrice)
            if ((ord.side === 'buy' && tickPx >= st) || (ord.side === 'sell' && tickPx <= st)) {
              fillPx = tickPx
            }
          } else if (ord.type === 'stop_limit' && ord.stopPrice !== undefined && ord.price !== undefined) {
            const st = parseFixed8(ord.stopPrice)
            if (!ord.triggered && ((ord.side === 'buy' && tickPx >= st) || (ord.side === 'sell' && tickPx <= st))) {
              ord.triggered = true
            }
            if (ord.triggered) {
              const lim = parseFixed8(ord.price)
              if ((ord.side === 'buy' && tickPx <= lim) || (ord.side === 'sell' && tickPx >= lim)) {
                fillPx = lim
              }
            }
          }

          if (fillPx !== null) {
            orders.delete(id)
            const qty = parseFixed8(ord.qty)
            const comm = mulFixed8(mulFixed8(fillPx, qty), rate) + mulFixed8(qty, perUnit)
            events.push({
              kind: 'fill',
              orderId: id,
              price: formatFixed8(fillPx),
              qty: formatFixed8(qty),
              commission: formatFixed8(comm),
              timeMs: tick.timeMs,
            })
            if (ord.ocoGroupId) {
              for (const [otherId, other] of [...orders.entries()]) {
                if (other.ocoGroupId === ord.ocoGroupId) {
                  orders.delete(otherId)
                  events.push({ kind: 'cancel', orderId: otherId, reason: 'oco_rival_filled', timeMs: tick.timeMs })
                }
              }
            }
            if (ord.closeOnTrigger) {
              for (const otherId of [...orders.keys()]) {
                orders.delete(otherId)
                events.push({ kind: 'cancel', orderId: otherId, reason: 'close_on_trigger', timeMs: tick.timeMs })
              }
            }
          }
        }
      }
      return events
    },
  }
}

/** Returns the native Rust NAPI engine when compiled, otherwise falls back to the BigInt engine. */
export function createReplayEngine(commissionRate: string, commissionPerUnit: string): ReplayEngineHandle {
  return createNativeReplayEngine(commissionRate, commissionPerUnit) ??
    createReferenceReplayEngine(commissionRate, commissionPerUnit)
}
