// SPDX-License-Identifier: AGPL-3.0-only
import { attachWorkerLogging } from '../../logging/global'
import type { CompileOnly, FromScript, ObjectKind, ScriptObject, ToScript } from './protocol'

// 主线程这一头的指标脚本 Worker（决策记录 0036）：第一次用到时建；编译好开始跑以后超过 RUN_TIMEOUT 没交回，
// 就整个结束这个 Worker（死循环停不下来，只能这样），在等的请求都按超时失败，下次用到时重建。

export const RUN_TIMEOUT = 2000

export type RunResult = { ok: true; outputs: Float64Array[]; objects: ScriptObject[][] } | { ok: false; error: string }

type Pending = {
  resolve: (result: RunResult | CompileResult) => void
  timer: ReturnType<typeof setTimeout> | null
}

/** 只编译的结果：WASM 字节（base64），给告警交给本机服务（#1991）。 */
export type CompileResult = { ok: true; wasm: string } | { ok: false; error: string }

let worker: Worker | null = null
let next = 1
const pending = new Map<number, Pending>()

function settle(id: number, result: RunResult | CompileResult) {
  const item = pending.get(id)
  if (!item) return
  if (item.timer) clearTimeout(item.timer)
  pending.delete(id)
  item.resolve(result)
}

function kill(error: string) {
  worker?.terminate()
  worker = null
  for (const id of pending.keys()) settle(id, { ok: false, error })
}

function ensureWorker(): Worker {
  if (worker) return worker
  const created = new Worker(new URL('../../script-worker.ts', import.meta.url), { type: 'module' })
  created.onmessage = ({ data }: MessageEvent<FromScript>) => {
    if (data.type === 'started') {
      const item = pending.get(data.id)
      if (item) item.timer = setTimeout(() => kill(`timeout: ran over ${RUN_TIMEOUT} ms`), RUN_TIMEOUT)
    } else if (data.type === 'compiled') settle(data.id, { ok: true, wasm: toBase64(data.wasm) })
    else if (data.type === 'result') settle(data.id, { ok: true, outputs: data.outputs, objects: data.objects })
    else if (data.type === 'error') settle(data.id, { ok: false, error: data.error })
  }
  created.onerror = (event) => kill(event.message || 'script worker failed')
  attachWorkerLogging(created, 'script')
  worker = created
  return created
}

/** 编译（Worker 里按源码缓存）并跑一遍；bars 随消息转移，调用方之后不能再用它。 */
export function runInWorker(
  source: string,
  bars: Float64Array,
  slots: number,
  inputs: Float64Array = new Float64Array(0),
  objectKinds: ObjectKind[] = [],
): Promise<RunResult> {
  const id = next++
  const message: ToScript = { type: 'run', id, source, bars, slots, inputs, objectKinds }
  return new Promise((resolve) => {
    pending.set(id, { resolve: resolve as Pending['resolve'], timer: null })
    ensureWorker().postMessage(message, [bars.buffer])
  })
}

function toBase64(bytes: Uint8Array): string {
  let text = ''
  for (const byte of bytes) text += String.fromCharCode(byte)
  return btoa(text)
}

/** 编译（同一个 Worker、同一份缓存），交回 WASM 字节。编译不算运行超时（同 runInWorker 里第一次下载编译器）。 */
export function compileInWorker(source: string): Promise<CompileResult> {
  const id = next++
  const message: CompileOnly = { type: 'compile', id, source }
  return new Promise((resolve) => {
    pending.set(id, { resolve: resolve as Pending['resolve'], timer: null })
    ensureWorker().postMessage(message)
  })
}
