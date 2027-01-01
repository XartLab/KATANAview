// SPDX-License-Identifier: AGPL-3.0-only
import { readFile } from 'node:fs/promises'
import { Worker, parentPort, workerData } from 'node:worker_threads'
import { loadPine, type PineEngine, type PineRun, type PineTargets, type PineTarget } from '@katanaview/pine-wasm'

let engine: Promise<PineEngine> | undefined
export function preparePine() {
  engine ??= readFile(new URL(import.meta.resolve('@katanaview/pine-wasm/pine.wasm'))).then((bytes) => loadPine(bytes))
  return engine
}

type Request = { request: PineRun; first: number }
type Result =
  | { ok: false; error?: string; series?: boolean }
  | { ok: true; frame: PineTarget; missed: number; floor: number }
function summarize(result: PineTargets): Result {
  if (!result.ok) {
    const error = result.error ?? result.diagnostics?.[0]?.message
    return { ok: false, ...(error ? { error } : {}) }
  }
  if (result.requests.length) return { ok: false, series: true }
  const frame = result.targets.at(-1)
  if (!frame) return { ok: false }
  let missed = 0
  let floor = Math.abs(frame.target)
  for (const row of result.targets) {
    if (row === frame) break
    floor = row.target * frame.target <= 0 ? 0 : Math.min(floor, Math.abs(row.target))
    for (const entry of row.lots) if (entry.fresh) missed++
    for (const entry of row.pending) if (entry.fresh) missed++
  }
  return { ok: true, frame, missed, floor }
}

if (parentPort && workerData?.paperTargets) {
  const { request, first }: Request = workerData.paperTargets
  const pine = await preparePine()
  parentPort.postMessage(summarize(pine.targets(request, first)))
}

export async function targets(request: PineRun, first: number): Promise<Result> {
  // 大段回补的 WASM、序列化与逐根归并都在线程内完成，只把最后仍有效的目标送回交易线程。
  if (request.bars.length < 1500) {
    const pine = await preparePine()
    return summarize(pine.targets(request, first))
  }
  return new Promise<Result>((resolve, reject) => {
    const worker = new Worker(new URL('./paper-targets.ts', import.meta.url), {
      workerData: { paperTargets: { request, first } },
    })
    worker.once('message', resolve)
    worker.once('error', reject)
    worker.once('exit', (code) => reject(new Error(`paper targets worker exited ${code}`)))
  })
}
