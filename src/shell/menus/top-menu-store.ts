// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'
import { decodeTopMenu, EMPTY_TOP_MENU, type TopMenuPrefs } from './top-menu'

// 顶栏菜单的设置（#2784）存在这台电脑的 localStorage 里，所有工作区、所有窗口共用：一个窗口改了，别的窗口经 storage 事件跟着变。
// 没放进个人偏好（store.ts 的 Prefs）：那份类型在 panels/kit/host.ts，所有面板都依赖它，加一个字段每个 PR 的相关单测都超预算；这一项只有外壳读。
// 读不到存储（隐私模式、被禁用）时只在内存里，界面照常。

export const TOP_MENU_STORAGE_KEY = 'katana.console.topMenu.v1'

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>

export type TopMenuStore = {
  get(): TopMenuPrefs
  set(next: TopMenuPrefs): void
  subscribe(listener: () => void): () => void
}

export function createTopMenuStore(
  storage: Storage | null,
  target?: Pick<Window, 'addEventListener' | 'removeEventListener'>,
): TopMenuStore {
  const read = (): TopMenuPrefs => {
    try {
      const text = storage?.getItem(TOP_MENU_STORAGE_KEY)
      return text ? decodeTopMenu(JSON.parse(text)) : EMPTY_TOP_MENU
    } catch {
      return EMPTY_TOP_MENU
    }
  }
  let current = read()
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const listener of listeners) listener()
  }
  const onStorage = (event: Event) => {
    if ((event as StorageEvent).key !== TOP_MENU_STORAGE_KEY) return
    current = read()
    notify()
  }
  return {
    get: () => current,
    set(next) {
      current = next
      try {
        storage?.setItem(TOP_MENU_STORAGE_KEY, JSON.stringify(next))
      } catch {
        // 存不进去（满了、被禁用）：这次运行里照样生效。
      }
      notify()
    },
    subscribe(listener) {
      if (listeners.size === 0) target?.addEventListener('storage', onStorage)
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) target?.removeEventListener('storage', onStorage)
      }
    },
  }
}

function browserStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

export const topMenuStore = createTopMenuStore(browserStorage(), typeof window === 'undefined' ? undefined : window)

export function useTopMenu(store: TopMenuStore = topMenuStore): TopMenuPrefs {
  return useSyncExternalStore(store.subscribe, store.get, store.get)
}
