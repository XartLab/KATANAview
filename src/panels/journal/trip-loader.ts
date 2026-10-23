// SPDX-License-Identifier: AGPL-3.0-only

// 「交易」表按需取行情（#578）：表是虚拟滚动，只有看得见的行（加上下几行的余量）挂着格子，格子挂上来才来要；
// 取到的结果在内存里缓存（滚走再滚回来、单笔页和列表页共用一份），同时最多取 concurrency 个（一笔可能要拉很多页逐笔，不能一屏二十几行一起上）。
// 排队中还没开始、格子就滚走了的不取；已经在取的取完留在缓存里。进行中的一笔行情还在走，缓存有保质期。纯逻辑，不碰 React。

export type Loader<V> = {
  /** 缓存里有（且没过期）的结果；没有是 undefined。同一份结果每次返回同一个对象。 */
  peek(key: string): V | undefined
  /**
   * 要 key 的结果：缓存里有就什么也不做（listener 不会被叫，调用方直接 peek）；没有就排队去取，取完叫 listener。
   * start 只在真要取的时候才调，且不能 reject（失败也要变成一个结果）。返回退订函数。ttl 是结果的保质期毫秒数，默认永久。
   */
  subscribe(key: string, start: () => Promise<V>, listener: () => void, ttl?: number): () => void
  /** 任何结果落进缓存时加一，给整张表订阅用。 */
  version(): number
  /** 订阅「有结果落进缓存」。 */
  subscribeAny(listener: () => void): () => void
}

type Entry<V> = {
  start: () => Promise<V>
  ttl: number
  listeners: Set<() => void>
  running: boolean
}

export function createLoader<V>({
  concurrency,
  now = Date.now,
}: {
  concurrency: number
  now?: () => number
}): Loader<V> {
  const done = new Map<string, { value: V; expires: number }>()
  const entries = new Map<string, Entry<V>>()
  const queue: string[] = []
  const anyListeners = new Set<() => void>()
  let running = 0
  let version = 0

  const peek = (key: string): V | undefined => {
    const hit = done.get(key)
    if (!hit) return undefined
    if (hit.expires <= now()) {
      done.delete(key)
      return undefined
    }
    return hit.value
  }

  const pump = () => {
    while (running < concurrency && queue.length > 0) {
      const key = queue.shift()!
      const entry = entries.get(key)
      if (!entry) continue
      entry.running = true
      running++
      const finish = (value: V | undefined) => {
        running--
        entries.delete(key)
        if (value !== undefined) {
          done.set(key, { value, expires: entry.ttl === Infinity ? Infinity : now() + entry.ttl })
          version++
        }
        for (const listener of entry.listeners) listener()
        if (value !== undefined) for (const listener of anyListeners) listener()
        pump()
      }
      entry.start().then(finish, () => finish(undefined))
    }
  }

  return {
    peek,
    version: () => version,
    subscribeAny(listener) {
      anyListeners.add(listener)
      return () => {
        anyListeners.delete(listener)
      }
    },
    subscribe(key, start, listener, ttl = Infinity) {
      if (peek(key) !== undefined) return () => {}
      let entry = entries.get(key)
      if (!entry) {
        entry = { start, ttl, listeners: new Set(), running: false }
        entries.set(key, entry)
        queue.push(key)
      }
      entry.listeners.add(listener)
      const mine = entry
      pump()
      return () => {
        mine.listeners.delete(listener)
        // 还在排队、没人要了：不取
        if (mine.listeners.size === 0 && !mine.running && entries.get(key) === mine) {
          entries.delete(key)
          const at = queue.indexOf(key)
          if (at >= 0) queue.splice(at, 1)
        }
      }
    },
  }
}
