// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Loader and pure-TS fallback for `@katanaview/orderflow-wasm`.
 *
 * Mirrors `@katanaview/volume-field`: zero DOM or Node.js builtin dependencies
 * so the same loader runs inside Web Workers, browsers, and Node unit tests.
 */

/** Exact float stride per packed trade input (`[timeMs, price, qty, side]`). */
export const TRADE_INPUT_STRIDE = 4

/** Exact float stride per packed bar summary output from WASM. */
export const BAR_SUMMARY_STRIDE = 12

/** Exact float stride per GPU footprint instance (`4 x vec4<f32>`). */
export const FOOTPRINT_INSTANCE_FLOATS = 16

/** Sequential bar rule matching `OrderflowEngine` in Rust and `trade-bars.ts`. */
export type OrderflowRule =
  | { readonly type: 'time'; readonly ms: number }
  | { readonly type: 'tick'; readonly trades: number }
  | { readonly type: 'volume'; readonly volume: number }
  | { readonly type: 'delta'; readonly delta: number }
  | { readonly type: 'range'; readonly ticks: number }
  | { readonly type: 'renko'; readonly ticks: number }
  | { readonly type: 'reversal'; readonly probe: number; readonly value: number }
  | { readonly type: 'trades'; readonly merge: boolean }

/** Single trade tick input. */
export interface OrderflowTrade {
  readonly time: number
  readonly price: number
  readonly qty: number
  /** `+1` aggressive buy, `-1` aggressive sell, `0` unknown. */
  readonly side: -1 | 0 | 1
}

/** Summarized orderflow bar read back from WASM linear memory or TS fallback. */
export interface OrderflowBarSummary {
  readonly openTimeMs: number
  readonly closeTimeMs: number
  readonly openTick: number
  readonly highTick: number
  readonly lowTick: number
  readonly closeTick: number
  readonly volume: number
  readonly buyVolume: number
  readonly sellVolume: number
  readonly delta: number
  readonly pocTick: number | null
  readonly trades: number
}

/** Options for creating an orderflow engine instance. */
export interface OrderflowOptions {
  readonly rule: OrderflowRule
  readonly tickSize: number
  readonly valueArea?: number
}

/** Options for packing visible bars into a 16-float GPU `Float32Array`. */
export interface PackFootprintOptions {
  readonly fromBar: number
  readonly toBar: number
  readonly groupTicks: number
  readonly basePrice: number
  readonly imbalanceRatio: number
  readonly minImbalanceVol: number
}

/** Stateful orderflow bar builder and GPU instance packer. */
export interface OrderflowEngineHandle {
  /** Pushes an ascending batch of trades; returns first modified bar index. */
  pushTrades(trades: readonly OrderflowTrade[]): number
  /** Returns summarized bars currently held by the engine. */
  bars(): readonly OrderflowBarSummary[]
  /** Packs visible bars directly into a `Float32Array` (stride = 16 floats/instance). */
  packFootprintInstances(options: PackFootprintOptions): Float32Array
  /** Releases WASM memory handle. */
  dispose(): void
}

/** Loaded orderflow WASM module. */
export interface OrderflowModule {
  create(options: OrderflowOptions): OrderflowEngineHandle | null
}

interface WasmExports {
  readonly memory: WebAssembly.Memory
  of_alloc_f64(count: number): number
  of_free_f64(ptr: number, count: number): void
  of_new(ruleKind: number, paramA: number, paramB: number, tickSize: number, vaRatio: number): number
  of_drop(handle: number): void
  of_push_batch(handle: number, tradesPtr: number, tradeCount: number): number
  of_bar_count(handle: number): number
  of_bars_summary_ptr(handle: number): number
  of_bars_summary_len(handle: number): number
  of_pack_instances(
    handle: number,
    fromBar: number,
    toBar: number,
    groupTicks: number,
    basePrice: number,
    imbalanceRatio: number,
    minImbalanceVol: number,
  ): number
  of_instances_ptr(handle: number): number
}

function encodeRule(rule: OrderflowRule): readonly [number, number, number] {
  switch (rule.type) {
    case 'time':
      return [0, rule.ms, 0]
    case 'tick':
      return [1, rule.trades, 0]
    case 'volume':
      return [2, rule.volume, 0]
    case 'delta':
      return [3, rule.delta, 0]
    case 'range':
      return [4, rule.ticks, 0]
    case 'renko':
      return [5, rule.ticks, 0]
    case 'reversal':
      return [6, rule.probe, rule.value]
    case 'trades':
      return [7, rule.merge ? 1 : 0, 0]
  }
}

/**
 * Instantiates the compiled `orderflow.wasm` binary with raw linear-memory batching.
 */
function resolveWasmExports(raw: WebAssembly.Exports): WasmExports {
  if (!(raw.memory instanceof WebAssembly.Memory)) {
    throw new Error('orderflow.wasm missing exported WebAssembly.Memory')
  }
  return raw as unknown as WasmExports
}

export async function loadOrderflowWasm(wasm: BufferSource): Promise<OrderflowModule> {
  const { instance } = await WebAssembly.instantiate(wasm, {})
  const api = resolveWasmExports(instance.exports)
  return {
    create(options: OrderflowOptions): OrderflowEngineHandle | null {
      const [kind, paramA, paramB] = encodeRule(options.rule)
      const handle = api.of_new(kind, paramA, paramB, options.tickSize, options.valueArea ?? 0.7)
      if (handle === 0) return null
      let alive = true
      let scratchPtr = 0
      let scratchCap = 0

      const ensureScratch = (floatsNeeded: number): number => {
        if (floatsNeeded <= scratchCap && scratchPtr !== 0) return scratchPtr
        if (scratchPtr !== 0) api.of_free_f64(scratchPtr, scratchCap)
        scratchCap = Math.max(floatsNeeded, 1024)
        scratchPtr = api.of_alloc_f64(scratchCap)
        return scratchPtr
      }

      return {
        pushTrades(trades: readonly OrderflowTrade[]): number {
          if (!alive) throw new Error('OrderflowEngineHandle already disposed')
          const count = trades.length
          if (count === 0) return api.of_bar_count(handle) >>> 0
          const floatsNeeded = count * TRADE_INPUT_STRIDE
          const ptr = ensureScratch(floatsNeeded)
          const view = new Float64Array(api.memory.buffer, ptr, floatsNeeded)
          for (let i = 0; i < count; i++) {
            const tr = trades[i]!
            const base = i * TRADE_INPUT_STRIDE
            view[base] = tr.time
            view[base + 1] = tr.price
            view[base + 2] = tr.qty
            view[base + 3] = tr.side
          }
          return api.of_push_batch(handle, ptr, count) >>> 0
        },

        bars(): readonly OrderflowBarSummary[] {
          if (!alive) throw new Error('OrderflowEngineHandle already disposed')
          const len = api.of_bars_summary_len(handle) >>> 0
          const ptr = api.of_bars_summary_ptr(handle)
          if (len === 0 || ptr === 0) return []
          const raw = new Float64Array(api.memory.buffer, ptr, len)
          const count = Math.floor(len / BAR_SUMMARY_STRIDE)
          const out: OrderflowBarSummary[] = new Array(count)
          for (let i = 0; i < count; i++) {
            const b = i * BAR_SUMMARY_STRIDE
            const poc = raw[b + 10]!
            out[i] = {
              openTimeMs: raw[b]!,
              closeTimeMs: raw[b + 1]!,
              openTick: raw[b + 2]!,
              highTick: raw[b + 3]!,
              lowTick: raw[b + 4]!,
              closeTick: raw[b + 5]!,
              volume: raw[b + 6]!,
              buyVolume: raw[b + 7]!,
              sellVolume: raw[b + 8]!,
              delta: raw[b + 9]!,
              pocTick: Number.isFinite(poc) ? poc : null,
              trades: raw[b + 11]!,
            }
          }
          return out
        },

        packFootprintInstances(pack: PackFootprintOptions): Float32Array {
          if (!alive) throw new Error('OrderflowEngineHandle already disposed')
          const floatCount =
            api.of_pack_instances(
              handle,
              pack.fromBar >>> 0,
              pack.toBar >>> 0,
              Math.max(1, Math.floor(pack.groupTicks)) >>> 0,
              pack.basePrice,
              pack.imbalanceRatio,
              pack.minImbalanceVol,
            ) >>> 0
          const ptr = api.of_instances_ptr(handle)
          if (floatCount === 0 || ptr === 0) return new Float32Array()
          return new Float32Array(api.memory.buffer, ptr, floatCount).slice()
        },

        dispose(): void {
          if (!alive) return
          alive = false
          if (scratchPtr !== 0) {
            api.of_free_f64(scratchPtr, scratchCap)
            scratchPtr = 0
            scratchCap = 0
          }
          api.of_drop(handle)
        },
      }
    },
  }
}

const DAY_MS = 86_400_000

/**
 * Pure TypeScript reference implementation matching the Rust WASM kernel for
 * deterministic golden-vector testing and environments without a compiled `.wasm`.
 */
export function createReferenceOrderflowEngine(options: OrderflowOptions): OrderflowEngineHandle | null {
  if (!Number.isFinite(options.tickSize) || options.tickSize <= 0) return null
  const tickSize = options.tickSize
  const rule = options.rule
  let lastTime = Number.NEGATIVE_INFINITY
  const completed: OrderflowBarSummary[] = []

  interface Active {
    day: number
    bucket: number
    openTimeMs: number
    closeTimeMs: number
    openTick: number
    highTick: number
    lowTick: number
    closeTick: number
    volume: number
    buyVolume: number
    sellVolume: number
    delta: number
    trades: number
    cells: Map<number, number>
  }

  let active: Active | null = null

  const snapshot = (bar: Active): OrderflowBarSummary => {
    let pocTick: number | null = null
    let bestVol = -1
    const sorted = [...bar.cells.entries()].sort((a, b) => a[0] - b[0])
    for (const [tick, vol] of sorted) {
      if (vol > bestVol) {
        bestVol = vol
        pocTick = tick
      }
    }
    return {
      openTimeMs: bar.openTimeMs,
      closeTimeMs: bar.closeTimeMs,
      openTick: bar.openTick,
      highTick: bar.highTick,
      lowTick: bar.lowTick,
      closeTick: bar.closeTick,
      volume: bar.volume,
      buyVolume: bar.buyVolume,
      sellVolume: bar.sellVolume,
      delta: bar.delta,
      pocTick,
      trades: bar.trades,
    }
  }

  const closeActive = (): void => {
    if (active !== null) {
      completed.push(snapshot(active))
      active = null
    }
  }

  const openActive = (openTimeMs: number, tick: number, day: number, bucket: number): Active => ({
    day,
    bucket,
    openTimeMs,
    closeTimeMs: openTimeMs,
    openTick: tick,
    highTick: tick,
    lowTick: tick,
    closeTick: tick,
    volume: 0,
    buyVolume: 0,
    sellVolume: 0,
    delta: 0,
    trades: 0,
    cells: new Map<number, number>(),
  })

  const applyTrade = (bar: Active, tMs: number, tick: number, qty: number, side: -1 | 0 | 1): void => {
    bar.closeTimeMs = tMs
    bar.closeTick = tick
    if (tick > bar.highTick) bar.highTick = tick
    if (tick < bar.lowTick) bar.lowTick = tick
    bar.volume += qty
    if (side > 0) {
      bar.buyVolume += qty
      bar.delta += qty
    } else if (side < 0) {
      bar.sellVolume += qty
      bar.delta -= qty
    }
    bar.trades += 1
    bar.cells.set(tick, (bar.cells.get(tick) ?? 0) + qty)
  }

  return {
    pushTrades(trades: readonly OrderflowTrade[]): number {
      const firstChanged = completed.length
      for (const tr of trades) {
        if (!Number.isFinite(tr.time) || !Number.isFinite(tr.price) || !Number.isFinite(tr.qty) || tr.qty <= 0) {
          continue
        }
        const tMs = Math.trunc(tr.time)
        if (tMs < lastTime) continue
        lastTime = tMs
        const tick = Math.round(tr.price / tickSize)
        const day = Math.floor(tMs / DAY_MS)
        if (active !== null && active.day !== day) closeActive()

        if (rule.type === 'time') {
          const step = Math.max(1, Math.trunc(rule.ms))
          const bucket = Math.floor(tMs / step)
          if (active !== null && active.bucket !== bucket) closeActive()
          active ??= openActive(bucket * step, tick, day, bucket)
          applyTrade(active, tMs, tick, tr.qty, tr.side)
        } else if (rule.type === 'tick') {
          active ??= openActive(tMs, tick, day, 0)
          applyTrade(active, tMs, tick, tr.qty, tr.side)
          if (active.trades >= Math.max(1, Math.trunc(rule.trades))) closeActive()
        } else if (rule.type === 'volume') {
          active ??= openActive(tMs, tick, day, 0)
          applyTrade(active, tMs, tick, tr.qty, tr.side)
          if (active.volume >= rule.volume) closeActive()
        } else if (rule.type === 'delta') {
          active ??= openActive(tMs, tick, day, 0)
          applyTrade(active, tMs, tick, tr.qty, tr.side)
          if (Math.abs(active.delta) >= rule.delta) closeActive()
        } else if (rule.type === 'range') {
          const span = Math.max(1, Math.trunc(rule.ticks))
          if (active !== null && Math.max(active.highTick, tick) - Math.min(active.lowTick, tick) > span) {
            closeActive()
          }
          active ??= openActive(tMs, tick, day, 0)
          applyTrade(active, tMs, tick, tr.qty, tr.side)
          if (active.highTick - active.lowTick >= span) closeActive()
        } else {
          active ??= openActive(tMs, tick, day, 0)
          applyTrade(active, tMs, tick, tr.qty, tr.side)
        }
      }
      return firstChanged
    },

    bars(): readonly OrderflowBarSummary[] {
      return active === null ? [...completed] : [...completed, snapshot(active)]
    },

    packFootprintInstances(): Float32Array {
      return new Float32Array()
    },

    dispose(): void {
      active = null
      completed.length = 0
    },
  }
}
