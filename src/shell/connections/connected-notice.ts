// SPDX-License-Identifier: AGPL-3.0-only

// 「已连上 …」的一次性提示（#1671）：连接窗从空态入口连上后自己关掉，窗没了，提示要由外面的提示组件（AlertToasts）来弹。
// 就这一个发、一个收，不进偏好、不存记录。建提醒窗关掉以后要说的一句（status 'warning'）也走这里。

type Listener = (text: string, status: 'success' | 'warning') => void
const listeners = new Set<Listener>()

export function announceConnected(text: string, status: 'success' | 'warning' = 'success'): void {
  for (const listener of listeners) listener(text, status)
}

/** 订阅；返回取消订阅。 */
export function onConnected(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
