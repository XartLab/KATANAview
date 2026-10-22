// SPDX-License-Identifier: AGPL-3.0-only
import { validId } from './model'

// 同一个工作区只在一个窗口里打开（多窗口第 1 步，决策记录 0028）：每个窗口用 Web Locks 按工作区 id 持有一把锁，
// 持有到切走（拿到新的以后放掉旧的）、工作区被删或窗口关掉（浏览器自动放）；页面隐藏、被切到后台都不放。
// 拿不到锁的窗口不激活这个工作区，也就不会去写它，两个窗口不会互相覆盖。
// 告警判定那把锁（main.tsx）用同一套 API；没有 Web Locks 的环境（旧浏览器、单测）退成「谁都拿得到」，各窗口各管各的，
// 存档靠 archive-merge.ts 的合并兜底，不是整份覆盖。
//
// 参照：TradingView 桌面版一个窗口一个布局（行为参照）。Web Locks 的语义读自 MDN「Web Locks API」，2026-10-19。

export const WORKSPACE_LOCK_PREFIX = 'katana.console.workspace:'
const WINDOWS_CHANNEL = 'katana.console.windows'

type LockManagerLike = Pick<LockManager, 'request' | 'query'>
type ChannelLike = Pick<BroadcastChannel, 'postMessage' | 'onmessage' | 'close'>

export type WindowLocks = {
  /** 有没有真的 Web Locks。没有时 claim 一律成功，也就没有「别的窗口占着」这回事。 */
  readonly supported: boolean
  /** 拿这个工作区的锁；本窗口已持有也返回 true，别的窗口占着返回 false（不排队、不等）。 */
  claim(id: string): Promise<boolean>
  release(id: string): void
  /** 本窗口持有的。 */
  held(): ReadonlySet<string>
  /** 别的窗口持有的（上一次刷新时的样子）。 */
  elsewhere(): ReadonlySet<string>
  /** 重新问一遍浏览器现在谁持有哪些；变了会通知订阅的人。 */
  refresh(): Promise<void>
  /** 持有的或别的窗口持有的变了；返回退订。 */
  subscribe(listener: () => void): () => void
  dispose(): void
}

export function createWindowLocks({
  manager = typeof navigator !== 'undefined' && 'locks' in navigator ? navigator.locks : null,
  channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(WINDOWS_CHANNEL),
}: { manager?: LockManagerLike | null; channel?: ChannelLike | null } = {}): WindowLocks {
  const releases = new Map<string, () => void>()
  const pending = new Map<string, Promise<boolean>>()
  let elsewhere: ReadonlySet<string> = new Set()
  const listeners = new Set<() => void>()
  let disposed = false
  const notify = () => {
    for (const listener of listeners) listener()
  }

  const refresh = async (): Promise<void> => {
    if (!manager || disposed) return
    try {
      const { held = [] } = await manager.query()
      const ids = held
        .map((lock) => lock.name ?? '')
        .filter((name) => name.startsWith(WORKSPACE_LOCK_PREFIX))
        .map((name) => name.slice(WORKSPACE_LOCK_PREFIX.length))
        .filter((id) => validId(id) && !releases.has(id))
      const same = ids.length === elsewhere.size && ids.every((id) => elsewhere.has(id))
      if (same) return
      elsewhere = new Set(ids)
      notify()
    } catch {
      /* 问不到就保持上次的样子 */
    }
  }

  /** 持有的变了：告诉本窗口的订阅者，也告诉别的窗口重新问一遍（它们的「别处持有」跟着变）。 */
  const changed = () => {
    notify()
    try {
      channel?.postMessage('held')
    } catch {
      /* 通道关了就算了 */
    }
    void refresh()
  }

  if (channel) channel.onmessage = () => void refresh()
  // 窗口关掉时锁是浏览器自动放的、不会通知谁：回到前台时重新问一遍，别处持有的才不会一直是旧的。
  const onWake = () => void refresh()
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', onWake)
    document.addEventListener('visibilitychange', onWake)
  }

  return {
    supported: manager !== null,
    claim: async (id) => {
      if (!validId(id) || disposed) return false
      if (releases.has(id)) return true
      // 同一个工作区同时来两次：合成一次，不然第二次会被第一次自己拿着的锁挡掉。
      const inFlight = pending.get(id)
      if (inFlight) return inFlight
      if (!manager) {
        releases.set(id, () => {})
        changed()
        return true
      }
      const attempt = new Promise<boolean>((resolve) => {
        manager
          .request(`${WORKSPACE_LOCK_PREFIX}${id}`, { ifAvailable: true }, (lock) => {
            if (!lock) {
              resolve(false)
              return undefined
            }
            // 回调返回的 Promise 结束，锁就放掉：release() 让它结束。
            return new Promise<void>((release) => {
              releases.set(id, release)
              resolve(true)
            })
          })
          .catch(() => resolve(false))
      })
      pending.set(id, attempt)
      const granted = await attempt
      pending.delete(id)
      if (granted) changed()
      else await refresh()
      return granted
    },
    release: (id) => {
      const release = releases.get(id)
      if (!release) return
      releases.delete(id)
      release()
      // 锁是回调返回的 Promise 结束以后才由浏览器放掉的：等这一拍再通知、再问，不然问到的还是占着的。
      setTimeout(changed, 0)
    },
    held: () => new Set(releases.keys()),
    elsewhere: () => elsewhere,
    refresh,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    dispose: () => {
      if (disposed) return
      for (const release of releases.values()) release()
      releases.clear()
      disposed = true
      listeners.clear()
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', onWake)
        document.removeEventListener('visibilitychange', onWake)
      }
      if (channel) {
        channel.onmessage = null
        channel.close()
      }
    },
  }
}
