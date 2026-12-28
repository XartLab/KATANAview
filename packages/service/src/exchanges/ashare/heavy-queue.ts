// SPDX-License-Identifier: AGPL-3.0-only
// 全市场的重活排成一队（#3465）：行情、下单回报和这些计算共用一个线程，一段算完要让出事件循环。
// 必须是一条串行队：多个 setImmediate 同时排着会在同一轮里全跑完，等于没让。
// 队里的活不能再等队里另一件活（会锁死）：先等到输入，再排自己的。

/** 一件活连着算多久让一次（毫秒）；远小于 200 ms 的上限，行情不至于明显卡。 */
const SLICE_MS = 50

export type HeavyQueue = ReturnType<typeof createHeavyQueue>

export function createHeavyQueue() {
  let tail: Promise<unknown> = Promise.resolve()
  const turn = () => new Promise<void>((resolve) => setImmediate(resolve))

  /** 分步算的活：步与步之间超过 SLICE_MS 就让一次。开工前总是先让一次。 */
  function steps<T>(job: () => Iterator<unknown, T>): Promise<T> {
    const result = tail.then(async () => {
      await turn()
      const running = job()
      let from = performance.now()
      let step = running.next()
      while (!step.done) {
        if (performance.now() - from > SLICE_MS) {
          await turn()
          from = performance.now()
        }
        step = running.next()
      }
      return step.value
    })
    tail = result.catch(() => {})
    return result
  }

  /** 一段就算完的活（一个交易日）。 */
  const run = <T>(job: () => T): Promise<T> => steps(() => ({ next: () => ({ done: true, value: job() }) }))

  return { run, steps }
}

/**
 * 按（矩阵、终点那天）记下结果，只算一次；矩阵换了（存档多了一天）就是新的一份。算失败的不记。
 * prepare 是这件活要先等到的输入（它自己排它的队），等到了再排当天这一件。
 */
export function oncePerDay<M extends object, P, T>(
  queue: HeavyQueue,
  prepare: (matrix: M) => P | Promise<P>,
  compute: (matrix: M, end: number, input: P) => T,
) {
  const cache = new WeakMap<M, Map<number, Promise<T>>>()
  return (matrix: M, end: number): Promise<T> => {
    let days = cache.get(matrix)
    if (!days) cache.set(matrix, (days = new Map()))
    let found = days.get(end)
    if (!found) {
      found = Promise.resolve(prepare(matrix)).then((input) => queue.run(() => compute(matrix, end, input)))
      days.set(end, found)
      found.catch(() => days.delete(end))
    }
    return found
  }
}
