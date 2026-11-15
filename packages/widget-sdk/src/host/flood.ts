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
 * 包一层 penpal 的 Messenger，给收到的每一条消息（握手之后走 MessageChannel 的所有调用与回复）计数：
 * 超限就调 onFlood，由宿主停掉这一格。penpal 自己不限速，也看不到被它丢掉的非法消息，所以数在它收到之前、交给处理函数这一步。
 */
export function countingMessenger(inner: Messenger, onMessage: () => void): Messenger {
  const wrapped = new Map<
    Parameters<Messenger['addMessageHandler']>[0],
    Parameters<Messenger['addMessageHandler']>[0]
  >()
  return {
    initialize: (options) => inner.initialize(options),
    sendMessage: (message, transferables) => inner.sendMessage(message, transferables),
    addMessageHandler(handler) {
      const counted: typeof handler = (message) => {
        onMessage()
        handler(message)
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
