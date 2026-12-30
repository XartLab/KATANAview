// SPDX-License-Identifier: AGPL-3.0-only
// 按权重的限频器（交易所的 REQUEST_WEIGHT 一类）：滑动窗口里花掉的权重加上这次要花的不超过容量就放行，否则排队，窗口滑过去再放。
// 排队先进先出（后来的轻请求不插队，免得重请求一直等）；后台请求（priority.ts 的 runInBackground 里发的，仓库回补）排在所有前台请求后面，
// 前台、后台各自仍是先进先出；给了 reserve 的，这么多额度后台用不到，后台再多，前台来了也马上有得用。另外两样：
// - observe：交易所在响应头里报的已用权重（币安的 X-MBX-USED-WEIGHT-1M）比自己记的大时，以它为准——限制按 IP 算，同一个 IP 上还有别的程序；
// - pause：收到 429 / 418 后整个暂停到 Retry-After 指定的时刻，排队的都等着，不在被限的时候继续发。
// 币安限频规则出处（2026-10-17 读自 binance-spot-api-docs 的 rest-api.md「IP Limits」）：限制按 IP 算；收到 429 必须退避；
// 不退避继续发会被封（418），封禁时长从 2 分钟到 3 天，Retry-After 头给出要等的秒数。

import { isBackground } from '../priority.ts'

export type LimiterOptions = {
  /** 窗口内最多花多少权重（已经给交易所的上限留了余量）。 */
  capacity: number
  /** 窗口长度，毫秒；币安的 REQUEST_WEIGHT 是 1 分钟。 */
  windowMs: number
  /** 只留给前台的权重；不给就是不留。 */
  reserve?: () => number
  now?: () => number
}

export type Limiter = {
  /** 花掉 weight；容量不够就排队。signal 取消时退出队列并以它的原因拒绝。 */
  acquire(weight: number, signal?: AbortSignal): Promise<void>
  /** 交易所报的窗口内已用权重。 */
  observe(used: number): void
  /** 暂停到这个时刻（毫秒 epoch）为止，只往后延不往前提。 */
  pause(until: number): void
  setCapacity(capacity: number): void
  state(): { used: number; queued: number; pausedUntil: number; capacity: number }
}

type Waiter = {
  weight: number
  background: boolean
  resolve: () => void
  reject: (reason: unknown) => void
  off: () => void
}

export function createLimiter(options: LimiterOptions): Limiter {
  const now = options.now ?? Date.now
  let capacity = options.capacity
  const spent: { at: number; weight: number }[] = []
  const waiting: Waiter[] = []
  let pausedUntil = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  const prune = () => {
    const edge = now() - options.windowMs
    while (spent.length > 0 && spent[0].at <= edge) spent.shift()
  }
  const used = () => {
    prune()
    return spent.reduce((sum, item) => sum + item.weight, 0)
  }

  const pump = () => {
    clearTimeout(timer)
    timer = undefined
    while (waiting.length > 0) {
      const at = now()
      if (at < pausedUntil) return arm(pausedUntil - at)
      const head = waiting.find((waiter) => !waiter.background) ?? waiting[0]
      const current = used()
      // 窗口是空的就放行，哪怕这一次比容量还重：不然永远排不上。
      const room = capacity - (head.background ? (options.reserve?.() ?? 0) : 0)
      if (current > 0 && current + head.weight > room) {
        const oldest = spent[0].at + options.windowMs
        return arm(Math.max(1, oldest - at))
      }
      waiting.splice(waiting.indexOf(head), 1)
      head.off()
      spent.push({ at, weight: head.weight })
      head.resolve()
    }
  }
  const arm = (ms: number) => {
    timer = setTimeout(pump, ms)
    timer.unref()
  }

  return {
    acquire(weight, signal) {
      if (signal?.aborted) return Promise.reject(signal.reason)
      return new Promise<void>((resolve, reject) => {
        const waiter: Waiter = {
          weight,
          background: isBackground(),
          resolve,
          reject,
          off: () => signal?.removeEventListener('abort', onAbort),
        }
        const onAbort = () => {
          const at = waiting.indexOf(waiter)
          if (at >= 0) waiting.splice(at, 1)
          reject(signal?.reason)
          if (at >= 0) pump()
        }
        signal?.addEventListener('abort', onAbort, { once: true })
        waiting.push(waiter)
        // 前台的不等后台那次定时：后台排着时额度可能正是留给它的
        if (waiting.length === 1 || !waiter.background) pump()
      })
    },
    observe(reported) {
      const own = used()
      // 交易所看到的比自己记的多：差的那部分按现在算，一个窗口以后才过期（偏保守，不会少算）。
      if (reported > own) spent.push({ at: now(), weight: reported - own })
    },
    pause(until) {
      if (until > pausedUntil) pausedUntil = until
    },
    setCapacity(next) {
      capacity = next
      if (waiting.length > 0) pump()
    },
    state: () => ({ used: used(), queued: waiting.length, pausedUntil, capacity }),
  }
}
