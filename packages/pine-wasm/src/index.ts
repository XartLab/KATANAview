// SPDX-License-Identifier: GPL-3.0-only
// Pine Script v6 引擎（wasm/pine.wasm，来历见 README.md）的加载器。宿主把 .wasm 的字节交进来（浏览器 fetch、Node 读文件，
// 这里不碰 DOM 与 Node 内置），拿回一个能反复跑脚本的引擎。
// 引擎是 WASI 目标（wasm32-wasip1）：它用系统时钟给脚本计超时，裸的 wasm 目标上一调时钟就崩（2026-11-19 试过）。
// 它向宿主只要下面六个函数；没有文件、没有网络。

/** 一根 K 线：开盘时间（毫秒）、开、高、低、收、量。 */
export type PineBar = readonly [time: number, open: number, high: number, low: number, close: number, volume: number]

export type PinePlot = { title: string | null; values: (number | null)[] }

export type PineStrategySummary = { trades: number; open: number; equity_last: number | null }

export type PineResult =
  | { ok: true; bars: number; overlay: boolean; plots: PinePlot[]; strategy: PineStrategySummary | null }
  | { ok: false; diagnostics?: string[]; error?: string }

export type PineRun = {
  source: string
  bars: readonly PineBar[]
  /** 一根的时长（毫秒）。 */
  intervalMs: number
  /** 品种代码，脚本里的 syminfo.ticker。 */
  ticker: string
  /** 最小价位，脚本里的 syminfo.mintick。 */
  tick: number
}

export type PineEngine = {
  run: (request: PineRun) => PineResult
  /** 引擎现在占的线性内存（字节）：wasm 的内存只涨不缩，宿主拿它看有没有一直涨。 */
  memoryBytes: () => number
}

type Exports = {
  memory: WebAssembly.Memory
  _initialize?: () => void
  pine_alloc: (len: number) => number
  pine_free: (pointer: number, len: number) => void
  pine_free_result: (pointer: number) => void
  pine_run: (
    source: number,
    sourceLen: number,
    ticker: number,
    tickerLen: number,
    bars: number,
    values: number,
    intervalMs: number,
    tick: number,
  ) => number
}

const FIELDS = 6

/** now：单调时钟（毫秒），不给就用 performance.now；测试里可以换成固定的。 */
export async function loadPine(wasm: BufferSource, now: () => number = () => performance.now()): Promise<PineEngine> {
  let exports: Exports | undefined
  const view = () => new DataView(exports!.memory.buffer)
  const wasi = {
    clock_time_get: (_id: number, _precision: bigint, out: number) => {
      view().setBigUint64(out, BigInt(Math.round(now() * 1e6)), true)
      return 0
    },
    random_get: (pointer: number, len: number) => {
      crypto.getRandomValues(new Uint8Array(exports!.memory.buffer, pointer, len))
      return 0
    },
    environ_sizes_get: (count: number, size: number) => {
      view().setUint32(count, 0, true)
      view().setUint32(size, 0, true)
      return 0
    },
    environ_get: () => 0,
    // 引擎不往标准输出写东西；崩溃时 Rust 会写一行，这里收下不显示（照实报写了多少，不然它会重试）。
    fd_write: (_fd: number, iovs: number, count: number, written: number) => {
      let total = 0
      for (let index = 0; index < count; index++) total += view().getUint32(iovs + index * 8 + 4, true)
      view().setUint32(written, total, true)
      return 0
    },
    proc_exit: (code: number) => {
      throw new Error(`Pine 引擎退出（${code}）`)
    },
  }
  const { instance } = await WebAssembly.instantiate(wasm, { wasi_snapshot_preview1: wasi })
  exports = instance.exports as unknown as Exports
  exports._initialize?.()
  const api = exports
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()

  const put = (bytes: Uint8Array) => {
    const pointer = api.pine_alloc(bytes.length)
    new Uint8Array(api.memory.buffer, pointer, bytes.length).set(bytes)
    return pointer
  }

  return {
    memoryBytes: () => api.memory.buffer.byteLength,
    run({ source, bars, intervalMs, ticker, tick }) {
      const sourceBytes = encoder.encode(source)
      const tickerBytes = encoder.encode(ticker)
      const sourcePointer = put(sourceBytes)
      const tickerPointer = put(tickerBytes)
      // f64 要 8 字节对齐：多要 8 个字节，从对齐的位置开始放。
      const values = bars.length * FIELDS
      const barsLen = values * 8 + 8
      const barsPointer = api.pine_alloc(barsLen)
      const aligned = (barsPointer + 7) & ~7
      const target = new Float64Array(api.memory.buffer, aligned, values)
      bars.forEach((bar, index) => target.set(bar, index * FIELDS))
      try {
        const result = api.pine_run(
          sourcePointer,
          sourceBytes.length,
          tickerPointer,
          tickerBytes.length,
          aligned,
          values,
          intervalMs,
          tick,
        )
        const length = new DataView(api.memory.buffer).getUint32(result, true)
        const text = decoder.decode(new Uint8Array(api.memory.buffer, result + 4, length))
        api.pine_free_result(result)
        return JSON.parse(text) as PineResult
      } finally {
        api.pine_free(sourcePointer, sourceBytes.length)
        api.pine_free(tickerPointer, tickerBytes.length)
        api.pine_free(barsPointer, barsLen)
      }
    },
  }
}
