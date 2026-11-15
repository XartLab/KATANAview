// SPDX-License-Identifier: MIT
import type { Messenger } from 'penpal'

/** 滑动窗口计数：窗口内第 limit+1 次返回 true（超了）。时间由调用方给，单测不用等。 */
export function createRateGate(limit: number, windowMs: number, now: () => number = Date.now) {
  const stamps: number[] = []
  return (): boolean => {
    const at = now()
    stamps.push(at)
    while (stamps.length > 0 && stamps[0]! <= at - windowMs) stamps.shift()
    return stamps.length > limit
  }
}

/**
 * 一个值序列化后大概多大：有上限的遍历，累计超过 limit 就停，返回 limit+1。
 * 不能用 JSON.stringify：部件发一个 300 MB 的字符串，宿主序列化就把页面撑崩了（2026-11-15 独立安全审实测）。
 * 字符串只看 length，不逐字符数；数字、布尔、null、每个键与每个容器各记一个小的固定值，所以有环的结构也一定会因为超限而停。
 */
export function boundedSize(value: unknown, limit: number): number {
  let size = 0
  const stack: unknown[] = [value]
  while (stack.length > 0) {
    const item = stack.pop()
    if (typeof item === 'string') size += item.length
    else if (typeof item === 'object' && item !== null) {
      size += 2
      if (Array.isArray(item)) {
        for (const child of item as unknown[]) stack.push(child)
      } else {
        for (const key of Object.keys(item)) {
          size += key.length + 1
          if (size > limit) return limit + 1
          stack.push((item as Record<string, unknown>)[key])
        }
      }
    } else size += 5
    if (size > limit) return limit + 1
  }
  return size
}

/**
 * 包一层 penpal 的 Messenger，给收到的每一条消息计数、量大小：超限就调 onFlood / onTooBig，由宿主停掉这一格，这条消息不再往下交。
 * penpal 自己不限速、不量大小，也看不到被它丢掉的非法消息，所以数在它收到之后、交给它的处理函数之前。
 * penpal 给同一条消息挂了好几个处理函数（握手、调用、回复各一个），所以按消息对象去重：一条消息只算一次。
 */
export function countingMessenger(
  inner: Messenger,
  hooks: { onMessage: () => void; size: (message: unknown) => boolean },
): Messenger {
  const wrapped = new Map<
    Parameters<Messenger['addMessageHandler']>[0],
    Parameters<Messenger['addMessageHandler']>[0]
  >()
  const seen = new WeakMap<object, boolean>()
  return {
    initialize: (options) => inner.initialize(options),
    sendMessage: (message, transferables) => inner.sendMessage(message, transferables),
    addMessageHandler(handler) {
      const counted: typeof handler = (message) => {
        let fine = seen.get(message)
        if (fine === undefined) {
          hooks.onMessage()
          fine = hooks.size(message)
          seen.set(message, fine)
        }
        if (fine) handler(message)
      }
      wrapped.set(handler, counted)
      inner.addMessageHandler(counted)
    },
    removeMessageHandler(handler) {
      const counted = wrapped.get(handler)
      if (counted) inner.removeMessageHandler(counted)
      wrapped.delete(handler)
    },
    destroy: () => {
      wrapped.clear()
      inner.destroy()
    },
  }
}
