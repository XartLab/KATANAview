// SPDX-License-Identifier: AGPL-3.0-only
export * from './test-host.ts'
import type {
  RawBar,
  RawPrint,
  ReplayFeedState,
  ReplayFidelity,
  ReplayPort,
  Venue,
  VenueOrderIn,
  VenueRestoreIn,
} from './types.ts'

// 测试用的回放来源：测试自己决定「回放到哪一刻」「这一刻放出哪几笔逐笔成交 / 哪几根已收盘的 K 线」「有没有逐笔」。只给测试用：产品代码不许引入
// （依赖规则 no-test-data-in-product）；浏览器测试用本机服务的模拟市场回放，不用它。

export function createFakeReplayPort() {
  let current: { session: number; time: number } | null = null
  const listeners = new Set<() => void>()
  const tapes = new Map<string, Set<(prints: RawPrint[]) => void>>()
  const barTapes = new Map<string, Set<(bars: RawBar[]) => void>>()
  const states = new Map<string, Set<(state: ReplayFeedState) => void>>()
  const listen = (at: string, onState: ((state: ReplayFeedState) => void) | undefined) => {
    if (onState) states.set(at, (states.get(at) ?? new Set()).add(onState))
  }
  /** 没有逐笔（按 K 线估算）的品种。 */
  const barOnly = new Set<string>()
  const key = (session: number, instrument: string) => `${session}|${instrument}`
  const notify = () => {
    for (const listener of listeners) listener()
  }
  const port: ReplayPort = {
    current: () => (current ? { ...current } : null),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    fidelity: (_session, instrument): ReplayFidelity => (barOnly.has(instrument) ? 'bar' : 'tick'),
    tape: (session, instrument, onPrints, onState) => {
      onState?.(null)
      listen(key(session, instrument), onState)
      const set = tapes.get(key(session, instrument)) ?? new Set()
      set.add(onPrints)
      tapes.set(key(session, instrument), set)
      return () => void set.delete(onPrints)
    },
    bars: (session, instrument, onBars, onState) => {
      onState?.(null)
      listen(key(session, instrument), onState)
      const set = barTapes.get(key(session, instrument)) ?? new Set()
      set.add(onBars)
      barTapes.set(key(session, instrument), set)
      return () => void set.delete(onBars)
    },
  }
  return {
    port,
    start(session: number, time: number) {
      current = { session, time }
      notify()
    },
    stop() {
      current = null
      notify()
    },
    /** 回放走到 time（不放逐笔）。 */
    setTime(time: number) {
      if (current) current = { ...current, time }
    },
    /** 放出这几笔逐笔成交；回放时刻跟到最后一笔。 */
    feed(instrument: string, prints: RawPrint[]) {
      if (!current) throw new Error('没有在回放')
      const last = prints[prints.length - 1]
      if (last) current = { ...current, time: Math.max(current.time, last.time) }
      for (const listener of tapes.get(key(current.session, instrument)) ?? []) listener(prints)
    },
    /** 这个品种没有逐笔（之后开的回放账户按 K 线估算）；only 为 false 改回有。 */
    barsOnly(instrument: string, only = true) {
      if (only) barOnly.add(instrument)
      else barOnly.delete(instrument)
    },
    /** 撮合用的行情变成这样。 */
    feedState(instrument: string, state: ReplayFeedState) {
      if (!current) throw new Error('没有在回放')
      for (const listener of states.get(key(current.session, instrument)) ?? []) listener(state)
    },
    /** 放出这几根已收盘的 K 线；回放时刻跟到最后一根的收盘。 */
    feedBars(instrument: string, bars: RawBar[]) {
      if (!current) throw new Error('没有在回放')
      const last = bars[bars.length - 1]
      if (last) current = { ...current, time: Math.max(current.time, last.end) }
      for (const listener of barTapes.get(key(current.session, instrument)) ?? []) listener(bars)
    },
    /** 订阅着的逐笔数（看订阅有没有撤掉）。 */
    tapeCount: () => [...tapes.values()].reduce((sum, set) => sum + set.size, 0),
    /** 订阅着的 K 线数。 */
    barTapeCount: () => [...barTapes.values()].reduce((sum, set) => sum + set.size, 0),
  }
}

export const rawPrint = (
  time: number,
  price: number,
  amount: number,
  quote?: { bid: number; ask: number },
): RawPrint => ({
  id: `t${time}`,
  time,
  price,
  amount,
  side: 'unknown',
  ...(quote ? quote : {}),
})

/**
 * 测试用的场所间谍（决策记录 0029 的验收：锁着时场所收到 0 次 submit）：包一层场所，记下每一次发往场所的 submit、amend、cancel、restore，
 * 再原样交给里面的场所。onSubmit 在 submit 到达场所之前调（测试用它卡住发单，模拟「发出去了还没回话」）；
 * onRestore 在接回挂单（续上回放交易）到达场所之前调：待核实的单不能被接回去，也是「不自动重发」。
 */
export function createVenueSpy(
  hooks: { onSubmit?: (order: VenueOrderIn) => void; onRestore?: (orders: VenueRestoreIn[]) => void } = {},
) {
  const calls = {
    submit: [] as VenueOrderIn[],
    amend: [] as string[],
    cancel: [] as string[],
    restore: [] as string[],
  }
  const decorate = (venue: Venue): Venue => ({
    ...venue,
    submit(order, account) {
      calls.submit.push(order)
      hooks.onSubmit?.(order)
      return venue.submit(order, account)
    },
    restore(orders, account) {
      calls.restore.push(...orders.map((order) => order.id))
      hooks.onRestore?.(orders)
      return venue.restore(orders, account)
    },
    amend(orderId, patch) {
      calls.amend.push(orderId)
      return venue.amend(orderId, patch)
    },
    cancel(orderId, why) {
      calls.cancel.push(orderId)
      return venue.cancel(orderId, why)
    },
  })
  return { calls, decorate }
}
