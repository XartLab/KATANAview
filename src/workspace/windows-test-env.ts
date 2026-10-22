// SPDX-License-Identifier: AGPL-3.0-only
import { createLinkBridge } from '../panels/kit/link-bridge'
import { WORKSPACE_STORAGE_KEY, type StoragePort } from './model'
import { createConsoleController, type ConsoleController } from './store'
import { createWindowLocks, type WindowLocks } from './window-locks'

// 多窗口单测共用的环境（决策记录 0028）：几个「窗口」共用一份存储、一个锁管理器、一条联动通道，各有一个控制器。
// 只被 .test.ts 引入，不是产品代码。真浏览器里这三样是 localStorage、navigator.locks、BroadcastChannel；
// 这里按它们的语义在内存里搭：存储事件只发给别的窗口、而且是异步的（flush 时才投递）；锁不排队，
// ifAvailable 拿不到回调收 null；通道的消息不回给发送方。

type Channel = {
  postMessage(message: unknown): void
  onmessage: ((event: { data: unknown }) => void) | null
  close(): void
}

export type TestWindow = {
  controller: ConsoleController
  locks: WindowLocks
  storage: StoragePort
}

export function createWindowsEnv() {
  const data = new Map<string, string>()
  const held = new Set<string>()
  const manager = {
    request: (name: string, _options: unknown, callback: (lock: unknown) => unknown): Promise<unknown> => {
      if (held.has(name)) return Promise.resolve(callback(null))
      held.add(name)
      return Promise.resolve(callback({ name })).finally(() => held.delete(name))
    },
    query: () => Promise.resolve({ held: [...held].map((name) => ({ name })), pending: [] }),
  } as unknown as LockManager

  const channels = new Map<string, Set<Channel>>()
  const open = (name: string): Channel => {
    const channel: Channel = {
      onmessage: null,
      postMessage(message) {
        for (const other of channels.get(name) ?? []) if (other !== channel) other.onmessage?.({ data: message })
      },
      close() {
        channels.get(name)?.delete(channel)
      },
    }
    channels.set(name, (channels.get(name) ?? new Set()).add(channel))
    return channel
  }

  const windows: TestWindow[] = []
  const events: { from: TestWindow; key: string; value: string }[] = []
  /** 投递已经排着的存储事件（投递时又写了就接着投，最多 50 轮，免得写回来写回去停不下来）；返回还剩几个没投。 */
  const flush = async (): Promise<number> => {
    for (let round = 0; round < 50 && events.length > 0; round++) {
      const event = events.shift()!
      for (const other of windows) {
        if (other === event.from) continue
        if (event.key === WORKSPACE_STORAGE_KEY) other.controller.receiveArchive(event.value)
        else other.controller.receivePrefs()
      }
    }
    await Promise.resolve()
    return events.length
  }

  const openWindow = ({ locks = true }: { locks?: boolean } = {}): TestWindow => {
    const self = {} as TestWindow
    self.storage = {
      getItem: (key) => data.get(key) ?? null,
      setItem: (key, value) => {
        data.set(key, value)
        events.push({ from: self, key, value })
      },
    }
    self.locks = createWindowLocks({ manager: locks ? manager : null, channel: open('katana.console.windows') })
    self.controller = createConsoleController(self.storage, undefined, undefined, {
      locks: self.locks,
      bridge: createLinkBridge(open('katana.console.link')),
    })
    windows.push(self)
    return self
  }
  return { data, openWindow, flush }
}
