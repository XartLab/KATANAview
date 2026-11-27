// SPDX-License-Identifier: AGPL-3.0-only
// 服务里跑指标脚本（#1991「告警对齐 TradingView」：指标输出上的告警由服务判定，页面关着也算）。
// 脚本在页面里编译（编译器约 15 MB，只在页面的 Worker 里，决策记录 0036），告警带着编好的 WASM 字节来；服务在一条自己的线程里跑：
// 死循环停不下来，只能整条线程结束（同页面的 analysis/script/client.ts），所以不在主线程跑，免得一个坏脚本卡住整个服务。
// 线程的代码是下面这段字符串（eval 起线程）：服务要打成单个 service.cjs（desktop 的打包检查只许三个入口），另放一个文件会被打包丢掉。
// 运行的约定与 packages/script/src/engine.ts 的 runScript（页面的 Worker 用它）一样（只许导入 katana 的六个函数、必须导出 onBar、逐根调 onBar、
// 没写的槽是 NaN）；告警只要输出槽，画对象的四个函数在这里什么都不做。两边一致由 scripts/alert-script-parity.test.ts 比着跑金样例证明。

import { Worker } from 'node:worker_threads'

/** 一次运行的上限：同页面的 RUN_TIMEOUT（2 秒，analysis/script/client.ts）；服务里每次 K 线更新都跑一遍，够不够待测（#2018）。 */
export const SCRIPT_TIMEOUT_MS = 2000
/**
 * 模块的内存上限：同页面编译器的 --maximumMemory 64 页（4 MiB，packages/script/src/engine.ts 的 FLAGS）。服务收的是任意字节，
 * 所以加载时自己查内存段：必须声明上限、上限不超过它（WASM 的 memory.grow 越不过声明的上限）。
 */
export const MAX_MEMORY_PAGES = 64
/** 线程里按模块字节缓存编好的模块，最多这么多份（满了整个清掉）：生效告警最多 50 条（@katanaview/alerts 的 MAX_ACTIVE_ALERTS），每条最多 MAX_ALERT_RULES × 2 份脚本，起步值待定（#2018）。 */
const MODULE_CACHE = 64
/** 一根 K 线在数组里占几格：time、open、high、low、close、volume（同页面 analysis/script/protocol.ts 的 BAR_FIELDS）。 */
export const BAR_FIELDS = 6

// 线程代码里的 checkMemory 查内存段（id 5）：只许一块、要声明上限（limits 标志 1）、上限不超过 MAX_MEMORY_PAGES；导入内存在导入检查里已经挡掉。
const THREAD = `
const { parentPort } = require('node:worker_threads')
const ALLOWED = new Set(['out', 'input', 'seg', 'rect', 'stop', 'remove'])
const modules = new Map()
function leb(bytes, at) {
  let value = 0, shift = 0, byte
  do { byte = bytes[at.i++]; value += (byte & 0x7f) * 2 ** shift; shift += 7 } while (byte & 0x80)
  return value
}
function checkMemory(bytes) {
  const at = { i: 8 }
  while (at.i < bytes.length) {
    const id = bytes[at.i++]
    const size = leb(bytes, at)
    const end = at.i + size
    if (id === 5) {
      const count = leb(bytes, at)
      if (count > 1) return 'more than one memory'
      if (count === 1) {
        const flag = bytes[at.i++]
        if (flag !== 1) return 'memory must declare a maximum'
        leb(bytes, at)
        if (leb(bytes, at) > ${MAX_MEMORY_PAGES}) return 'memory maximum over ${MAX_MEMORY_PAGES} pages'
      }
    }
    at.i = end
  }
  return null
}
function load(wasm) {
  let found = modules.get(wasm)
  if (found) return found
  const bytes = Buffer.from(wasm, 'base64')
  const module = new WebAssembly.Module(bytes)
  const memory = checkMemory(bytes)
  if (memory) throw new Error('not allowed: ' + memory)
  const extra = WebAssembly.Module.imports(module).filter((item) => !(item.module === 'katana' && ALLOWED.has(item.name)))
  if (extra.length > 0) throw new Error('not allowed: ' + extra.map((item) => item.module + '.' + item.name).join(', '))
  if (!WebAssembly.Module.exports(module).some((item) => item.name === 'onBar' && item.kind === 'function'))
    throw new Error('missing export: onBar')
  if (modules.size >= ${MODULE_CACHE}) modules.clear()
  modules.set(wasm, module)
  return module
}
parentPort.on('message', ({ id, wasm, bars, slots, inputs }) => {
  parentPort.postMessage({ id, started: true })
  try {
    const module = load(wasm)
    const count = Math.floor(bars.length / ${BAR_FIELDS})
    const outputs = Array.from({ length: slots }, () => new Float64Array(count).fill(NaN))
    let index = 0
    const nothing = () => {}
    const instance = new WebAssembly.Instance(module, {
      katana: {
        out: (slot, value) => { if (slot >= 0 && slot < slots) outputs[slot][index] = value },
        input: (position) => (inputs[position] ?? NaN),
        seg: nothing, rect: nothing, stop: nothing, remove: nothing,
      },
    })
    const exports = instance.exports
    if (exports.onStart) exports.onStart()
    for (index = 0; index < count; index++) {
      const at = index * ${BAR_FIELDS}
      exports.onBar(bars[at], bars[at + 1], bars[at + 2], bars[at + 3], bars[at + 4], bars[at + 5])
    }
    parentPort.postMessage({ id, ok: true, outputs }, outputs.map((column) => column.buffer))
  } catch (error) {
    parentPort.postMessage({ id, ok: false, error: error instanceof Error ? error.message : String(error) })
  }
})
`

export type ScriptRun = { ok: true; outputs: Float64Array[] } | { ok: false; error: string }

export type ScriptRunner = {
  /**
   * 跑一遍：bars 每根 BAR_FIELDS 格；inputs 是参数的值。超时从线程开始跑这一条起算（排队的时间不算）：
   * 只有这一条按超时失败，线程结束重起，排在后面的照原样重发给新线程。
   */
  run(wasm: string, bars: Float64Array, slots: number, inputs: readonly number[]): Promise<ScriptRun>
  close(): void
}

type Job = {
  id: number
  message: { id: number; wasm: string; bars: Float64Array; slots: number; inputs: number[] }
  resolve: (run: ScriptRun) => void
  timer: ReturnType<typeof setTimeout> | null
}

export function createScriptRunner(timeoutMs = SCRIPT_TIMEOUT_MS): ScriptRunner {
  let thread: Worker | null = null
  let next = 1
  /** 发给线程、还没回结果的，按发的先后（线程一次跑一条，也按这个次序跑）。 */
  const pending = new Map<number, Job>()

  const settle = (id: number, result: ScriptRun) => {
    const job = pending.get(id)
    if (!job) return
    if (job.timer) clearTimeout(job.timer)
    pending.delete(id)
    job.resolve(result)
  }
  /** 结束线程；failed 是按超时失败的那一条，其余的重发给新线程。 */
  const restart = (failed: number | null, error: string) => {
    const old = thread
    thread = null
    void old?.terminate()
    if (failed !== null) settle(failed, { ok: false, error })
    const rest = [...pending.values()]
    if (rest.length === 0) return
    const created = ensure()
    for (const job of rest) {
      if (job.timer) clearTimeout(job.timer)
      job.timer = null
      created.postMessage(job.message)
    }
  }
  const ensure = () => {
    if (thread) return thread
    const created = new Worker(THREAD, { eval: true })
    created.unref()
    created.on('message', (message: { id: number; started?: true } & ScriptRun) => {
      const { id, started, ...result } = message
      if (started) {
        const job = pending.get(id)
        if (job && thread === created) {
          job.timer = setTimeout(() => restart(id, `timeout: ran over ${timeoutMs} ms`), timeoutMs)
          job.timer.unref()
        }
        return
      }
      settle(id, result as ScriptRun)
    })
    // 线程自己出错退出（不是我们结束的）：在等的都失败，下次用到再起。
    const broke = (error: string) => {
      if (thread !== created) return
      thread = null
      for (const id of pending.keys()) settle(id, { ok: false, error })
    }
    created.on('error', (error) => broke(error.message))
    created.on('exit', () => broke('script thread exited'))
    thread = created
    return created
  }

  return {
    run(wasm, bars, slots, inputs) {
      const id = next++
      return new Promise((resolve) => {
        // 不转移 bars：超时重起线程时排着的要原样重发。
        const job: Job = { id, message: { id, wasm, bars, slots, inputs: [...inputs] }, resolve, timer: null }
        pending.set(id, job)
        ensure().postMessage(job.message)
      })
    },
    close() {
      const old = thread
      thread = null
      void old?.terminate()
      for (const id of pending.keys()) settle(id, { ok: false, error: 'closed' })
    },
  }
}
