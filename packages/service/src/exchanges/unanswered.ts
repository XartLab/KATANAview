// SPDX-License-Identifier: AGPL-3.0-only
// 发出去没回话的单：什么时候能说它没送达（#3585）。直连的交易所都用这一份，不各写各的。
// 「没回话」和「现在查不到」都不等于没下成：请求可能还在路上。只有过了交易所还会收它的时限、
// 而且是过了以后才去问的，回答没有，才算没送达；在那之前一律待核实，也不自动补发。
import { retryClock, type RetryClock } from './retry-clock.ts'
import type { Order } from '@katanaview/ledger'

/**
 * 隔这么久再问一次。沿用 #3248 的 3 秒，按两头推：比最短的时限（币安 6 秒）短一半，时限内至少问得到一次；
 * 又不超限，查单最紧的是 OKX 的 order-algo，每 2 秒 20 次，3 秒一轮容得下 30 张同时待核实的。
 */
const ASK_MS = 3_000

/** settled 查到了、已经写好；missing 交易所说没有；unknown 没问到；offline 这个账户没连上，连上再问。 */
export type Answer = 'settled' | 'missing' | 'unknown' | 'offline'

/**
 * 交易所给的委托号。止盈止损、一对单发出去之前台账先写的是占位的归属（`emul:`、`bracket:`、`oco:`、`held:` 加号），
 * 都带冒号，不算。
 */
export const exchangeIdOf = (order: Pick<Order, 'exchangeOrderId'>): string | null =>
  order.exchangeOrderId && !order.exchangeOrderId.includes(':') ? order.exchangeOrderId : null
/** 推送已经报过它：交易所有过这张单，现在查不到也不能写没送达。 */
export const wasThere = (order: Pick<Order, 'exchangeOrderId' | 'filledQty'>): boolean =>
  exchangeIdOf(order) !== null || Number(order.filledQty) > 0

export type UnansweredOptions = {
  /**
   * 一个下单请求发出去以后，交易所最晚多久还可能收下它，毫秒。照官方文档的请求有效期算，
   * 把我们的钟跟它的钟允许差多少也算进去；写在各家的模块里，注释写明出处。
   */
  landsMs: number
  clock?: RetryClock
  pending: () => readonly Order[]
  /** 按我们给的客户端号去问；查到了自己把结果写好再回 settled。 */
  ask: (order: Order) => Promise<Answer>
  /** 确定没送达。 */
  undelivered: (order: Order) => void
}

export function createUnanswered(options: UnansweredOptions) {
  // 用不会往回跳的钟：校时把系统时间往前拨，不能让时限提前到
  const { now, after } = options.clock ?? retryClock
  /** 正在发、还没有结果的。 */
  const sending = new Set<string>()
  /** 从什么时候起算：知道没有回话的那一刻（请求最晚这时已经发出去了）；上次运行留下的从第一次看见起。 */
  const since = new Map<string, number>()
  let timer: ReturnType<typeof setTimeout> | null = null
  let running = false
  let again = false
  let closed = false

  async function round(): Promise<boolean> {
    const pending = options.pending()
    const ids = new Set(pending.map((order) => order.id))
    for (const id of since.keys()) if (!ids.has(id)) since.delete(id)
    for (const { id } of pending) if (!since.has(id)) since.set(id, now())
    let left = false
    for (const order of pending) {
      if (closed) return false
      const over = now() - since.get(order.id)! >= options.landsMs
      const answer = await options.ask(order)
      if (answer === 'settled' || answer === 'offline') continue
      if (answer === 'missing' && over) options.undelivered(order)
      else left = true
    }
    return left
  }
  async function verify() {
    if (running) return void (again = true)
    running = true
    let left = false
    try {
      do {
        again = false
        left = await round()
      } while (again && !closed)
    } finally {
      running = false
    }
    if (left) later()
  }
  function later() {
    if (timer || closed) return
    timer = after(ASK_MS, () => {
      timer = null
      void verify()
    })
    timer.unref?.()
  }

  return {
    /** 发一张单：回话之前撤它，查不到也不能当成没有。 */
    async sending<T>(orderId: string, send: () => Promise<T>): Promise<T> {
      sending.add(orderId)
      try {
        return await send()
      } finally {
        sending.delete(orderId)
      }
    },
    /** 没有回话：记下时刻，过一会儿去问。调用方自己把它标成待核实。 */
    lost(orderId: string) {
      since.set(orderId, now())
      later()
    },
    /** 现在就去问（连上了、状态变了）。 */
    verify: () => void verify(),
    /** 它还可能到交易所：查不到不算没有。 */
    mayStillLand: (orderId: string) => sending.has(orderId) || options.pending().some((order) => order.id === orderId),
    dispose() {
      closed = true
      if (timer) clearTimeout(timer)
    },
  }
}
