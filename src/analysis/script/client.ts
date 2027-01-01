// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { attachWorkerLogging } from '../../logging/global'
import type { FromScript, ObjectKind, ScriptObject, ToScript } from './protocol'

// 主线程这一头的指标脚本 Worker（决策记录 0036）：第一次用到时建；引擎加载失败或编译好开始跑以后超过 RUN_TIMEOUT 没交回，
// 就整个结束这个 Worker（死循环停不下来，只能这样），这个实例上在等的请求各自结算失败，下次用到时重建。

export const RUN_TIMEOUT = 2000

export type RunResult = { ok: true; outputs: Float64Array[]; objects: ScriptObject[][] } | { ok: false; error: string }

type Pending = { owner: Worker; resolve: (result: RunResult) => void; timer: ReturnType<typeof setTimeout> | null }

let worker: Worker | null = null
let next = 1
const pending = new Map<number, Pending>()

function settle(id: number, result: RunResult) {
  const item = pending.get(id)
  if (!item) return
  if (item.timer) clearTimeout(item.timer)
  pending.delete(id)
  item.resolve(result)
}

function settleFor(owner: Worker, id: number, result: RunResult) {
  if (pending.get(id)?.owner !== owner) return
  settle(id, result)
}

function kill(target: Worker, error: string) {
  if (worker !== target) return
  worker = null
  target.terminate()
  for (const [id, item] of [...pending]) {
    if (item.owner === target) settle(id, { ok: false, error })
  }
}

function ensureWorker(): Worker {
  if (worker) return worker
  const created = new Worker(new URL('../../script-worker.ts', import.meta.url), { type: 'module' })
  created.onmessage = ({ data }: MessageEvent<FromScript>) => {
    if (worker !== created) return
    if (data.type === 'init-error') {
      kill(created, t`脚本引擎加载失败`)
      return
    }
    if (data.type === 'started') {
      const item = pending.get(data.id)
      if (item && item.owner === created && item.timer === null) {
        item.timer = setTimeout(() => kill(created, `timeout: ran over ${RUN_TIMEOUT} ms`), RUN_TIMEOUT)
      }
    } else if (data.type === 'result') {
      settleFor(created, data.id, { ok: true, outputs: data.outputs, objects: data.objects })
    } else if (data.type === 'error') {
      settleFor(created, data.id, { ok: false, error: data.error })
    }
  }
  created.onerror = (event) => kill(created, event.message || 'script worker failed')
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
    const target = ensureWorker()
    pending.set(id, { owner: target, resolve, timer: null })
    target.postMessage(message, [bars.buffer])
  })
}
