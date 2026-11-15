// SPDX-License-Identifier: AGPL-3.0-only
// 服务里跑指标脚本（#1991「告警对齐 TradingView」：指标输出上的告警由服务判定，页面关着也算）。
// 脚本在页面里编译（编译器约 15 MB，只在页面的 Worker 里，决策记录 0036），告警带着编好的 WASM 字节来；服务在一条自己的线程里跑：
// 死循环停不下来，只能整条线程结束（同页面的 analysis/script/client.ts），所以不在主线程跑，免得一个坏脚本卡住整个服务。
// 线程的代码是下面这段字符串（eval 起线程）：服务要打成单个 service.cjs（desktop 的打包检查只许三个入口），另放一个文件会被打包丢掉。
// 运行的约定与页面的 analysis/script/engine.ts 的 runScript 一样（只许导入 katana 的六个函数、必须导出 onBar、逐根调 onBar、
// 没写的槽是 NaN）；告警只要输出槽，画对象的四个函数在这里什么都不做。两边一致由 scripts/alert-script-parity.test.ts 比着跑金样例证明。

import { Worker } from 'node:worker_threads'

/** 一次运行的上限：同页面的 RUN_TIMEOUT（2 秒，analysis/script/client.ts）；服务里每次 K 线更新都跑一遍，够不够待测（#2018）。 */
export const SCRIPT_TIMEOUT_MS = 2000
/** 一根 K 线在数组里占几格：time、open、high、low、close、volume（同页面 analysis/script/protocol.ts 的 BAR_FIELDS）。 */
export const BAR_FIELDS = 6

const THREAD = `
const { parentPort } = require('node:worker_threads')
const ALLOWED = new Set(['out', 'input', 'seg', 'rect', 'stop', 'remove'])
const modules = new Map()
function load(wasm) {
  let found = modules.get(wasm)
  if (found) return found
  const module = new WebAssembly.Module(Buffer.from(wasm, 'base64'))
  const extra = WebAssembly.Module.imports(module).filter((item) => !(item.module === 'katana' && ALLOWED.has(item.name)))
  if (extra.length > 0) throw new Error('not allowed: ' + extra.map((item) => item.module + '.' + item.name).join(', '))
  if (!WebAssembly.Module.exports(module).some((item) => item.name === 'onBar' && item.kind === 'function'))
    throw new Error('missing export: onBar')
  if (modules.size > 64) modules.clear()
  modules.set(wasm, module)
  return module
}
parentPort.on('message', ({ id, wasm, bars, slots, inputs }) => {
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
  /** 跑一遍：bars 每根 BAR_FIELDS 格；inputs 是参数的值。超时就结束线程（下次用到再起），在等的都按超时失败。 */
  run(wasm: string, bars: Float64Array, slots: number, inputs: readonly number[]): Promise<ScriptRun>
  close(): void
}

export function createScriptRunner(timeoutMs = SCRIPT_TIMEOUT_MS): ScriptRunner {
  let thread: Worker | null = null
  let next = 1
  const pending = new Map<number, { resolve: (run: ScriptRun) => void; timer: ReturnType<typeof setTimeout> }>()

  const settle = (id: number, result: ScriptRun) => {
    const item = pending.get(id)
    if (!item) return
    clearTimeout(item.timer)
    pending.delete(id)
    item.resolve(result)
  }
  const kill = (error: string) => {
    const old = thread
    thread = null
    void old?.terminate()
    for (const id of pending.keys()) settle(id, { ok: false, error })
  }
  const ensure = () => {
    if (thread) return thread
    const created = new Worker(THREAD, { eval: true })
    created.unref()
    created.on('message', (message: { id: number } & ScriptRun) => {
      const { id, ...result } = message
      settle(id, result as ScriptRun)
    })
    created.on('error', (error) => {
      if (thread === created) kill(error.message)
    })
    created.on('exit', () => {
      if (thread === created) kill('script thread exited')
    })
    thread = created
    return created
  }

  return {
    run(wasm, bars, slots, inputs) {
      const id = next++
      return new Promise((resolve) => {
        const timer = setTimeout(() => kill(`timeout: ran over ${timeoutMs} ms`), timeoutMs)
        timer.unref()
        pending.set(id, { resolve, timer })
        ensure().postMessage({ id, wasm, bars, slots, inputs: [...inputs] }, [bars.buffer as ArrayBuffer])
      })
    },
    close: () => kill('closed'),
  }
}
