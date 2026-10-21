// SPDX-License-Identifier: AGPL-3.0-only
import type { RawPrint, ReplayPort } from './types'

// 测试用的回放来源：测试自己决定「回放到哪一刻」「这一刻放出哪几笔逐笔成交」。只给测试用：产品代码不许引入
// （依赖规则 no-test-data-in-product）；浏览器测试用本机服务的模拟市场回放，不用它。

export function createFakeReplayPort() {
  let current: { session: number; time: number } | null = null
  const listeners = new Set<() => void>()
  const tapes = new Map<string, Set<(prints: RawPrint[]) => void>>()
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
    tape: (session, instrument, onPrints) => {
      const set = tapes.get(key(session, instrument)) ?? new Set()
      set.add(onPrints)
      tapes.set(key(session, instrument), set)
      return () => void set.delete(onPrints)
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
    /** 订阅着的逐笔数（看订阅有没有撤掉）。 */
    tapeCount: () => [...tapes.values()].reduce((sum, set) => sum + set.size, 0),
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
