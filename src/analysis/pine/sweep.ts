// SPDX-License-Identifier: AGPL-3.0-only
import { attachWorkerLogging } from '../../logging/global'
import type { PineInputs } from './knobs'
import type { FromPine, SweepCell, ToPine } from './protocol'

// 同一份策略换着参数跑很多遍：几个 Worker 各领各的，谁先做完谁领下一组。跟图上那个 Pine Worker 分开，不占它的队。

export type SweepJob = { source: string; inputs: PineInputs }
type Market = { bars: Float64Array; intervalMs: number; tick: number }

/** 留一半核给图表和行情。 */
const workerCount = () => Math.max(2, Math.min(8, Math.floor((globalThis.navigator?.hardwareConcurrency ?? 4) / 2)))

/** order 是先算哪些（jobs 的下标）。一组算不出来交 null，不挡别的。返回停下的函数。 */
export function sweepPine(
  market: Market,
  jobs: readonly SweepJob[],
  order: readonly number[],
  onCell: (index: number, cell: SweepCell | null) => void,
  onDone: () => void,
): () => void {
  const workers = new Set<Worker>()
  let next = 0
  let left = order.length
  const stop = () => {
    for (const worker of workers) worker.terminate()
    workers.clear()
  }
  const settle = (index: number, cell: SweepCell | null) => {
    onCell(index, cell)
    left--
    if (left > 0) return
    stop()
    onDone()
  }
  const hire = () => {
    const worker = new Worker(new URL('../../pine-worker.ts', import.meta.url), { type: 'module' })
    attachWorkerLogging(worker, 'pine')
    workers.add(worker)
    let current = -1
    const give = () => {
      const index = order[next++]
      if (index === undefined) {
        worker.terminate()
        workers.delete(worker)
        return
      }
      current = index
      worker.postMessage({ type: 'sweep', id: index, ...jobs[index]! } satisfies ToPine)
    }
    worker.onmessage = ({ data }: MessageEvent<FromPine>) => {
      if (data.type !== 'swept' && data.type !== 'error') return
      settle(data.id, data.type === 'swept' ? data.cell : null)
      if (workers.has(worker)) give()
    }
    worker.onerror = () => {
      worker.terminate()
      workers.delete(worker)
      settle(current, null)
      if (left > 0 && next < order.length) hire()
    }
    worker.postMessage({ type: 'sweepBars', ...market } satisfies ToPine)
    give()
  }
  if (left === 0) onDone()
  else for (let count = Math.min(workerCount(), left); count > 0; count--) hire()
  return stop
}
