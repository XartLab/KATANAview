// SPDX-License-Identifier: AGPL-3.0-only
// 顶栏菜单设置的存取（#2784）：存进去读得回来（重载后还在）、别的窗口改了跟着变、存储坏了或用不了当没有。
import { describe, expect, it } from 'vite-plus/test'
import { setTopMenuHidden } from './top-menu'
import { createTopMenuStore, TOP_MENU_STORAGE_KEY } from './top-menu-store'

const memory = () => {
  const map = new Map<string, string>()
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  }
}

describe('顶栏菜单设置的存取', () => {
  it('隐藏一项存进去，新建一个（重载）读得回来', () => {
    const storage = memory()
    const store = createTopMenuStore(storage)
    store.set(setTopMenuHidden(store.get(), 'chart', true))
    expect(createTopMenuStore(storage).get().hidden).toEqual(['chart'])
  })

  it('别的窗口写了（storage 事件），订阅者收到新的', () => {
    const storage = memory()
    const target = new EventTarget()
    const store = createTopMenuStore(storage, target as unknown as Window)
    let calls = 0
    const stop = store.subscribe(() => (calls += 1))
    storage.setItem(TOP_MENU_STORAGE_KEY, JSON.stringify({ order: [], hidden: ['dom'], badges: {} }))
    target.dispatchEvent(Object.assign(new Event('storage'), { key: TOP_MENU_STORAGE_KEY }))
    expect(calls).toBe(1)
    expect(store.get().hidden).toEqual(['dom'])
    stop()
  })

  it('存的不是 JSON、存储用不了：当没设置过，照常能改', () => {
    const broken = {
      getItem: () => '{oops',
      setItem: () => {
        throw new Error('quota')
      },
    }
    const store = createTopMenuStore(broken)
    expect(store.get()).toEqual({ order: [], hidden: [], badges: {} })
    store.set(setTopMenuHidden(store.get(), 'chart', true))
    expect(store.get().hidden).toEqual(['chart'])
    expect(createTopMenuStore(null).get().order).toEqual([])
  })
})
