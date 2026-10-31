// SPDX-License-Identifier: AGPL-3.0-only
import { openDB, type IDBPDatabase } from 'idb'
import type { Locale } from './locale'

// 用户新建的整套语言的存放处（#1513，规格 #1460 实现决定 2）。网页版存 IndexedDB（idb 8.0.3，同台账 src/ledger/idb-store.ts 的做法）。
// 桌面版的界面是 Electron 里加载的同一个页面，预期 IndexedDB 也落在 Electron 的用户数据目录里（userData），不另开 IPC 读写文件；
// 这一点待核对：没有在真实的桌面壳里验证过。以后要改成可见的 .po 文件再换这一层（接口就这三个方法）。
// 偏好里改的几条（Prefs.translations）不在这里，那是 localStorage 里的偏好。

export interface StoredLocale {
  readonly tag: Locale
  readonly name: string
  /** id → 纯文本译文（用户层的形状，见 compile.ts）。 */
  readonly entries: Readonly<Record<string, string>>
  readonly updatedAt: number
}

export interface UserLocaleStore {
  list: () => Promise<StoredLocale[]>
  put: (locale: StoredLocale) => Promise<void>
  remove: (tag: Locale) => Promise<void>
}

const DB_NAME = 'katana.console.i18n'
const STORE = 'locales'

export function openIdbLocaleStore(): UserLocaleStore {
  // 第一次用到才打开（模块加载时没有 indexedDB 的环境，如服务端渲染的单测，不该因此报错）
  let opened: Promise<IDBPDatabase> | null = null
  const open = () =>
    (opened ??= openDB(DB_NAME, 1, {
      upgrade(upgrading) {
        upgrading.createObjectStore(STORE, { keyPath: 'tag' })
      },
    }))
  return {
    list: async () => (await (await open()).getAll(STORE)) as StoredLocale[],
    put: async (locale) => {
      await (await open()).put(STORE, locale)
    },
    remove: async (tag) => {
      await (await open()).delete(STORE, tag)
    },
  }
}

export function memoryLocaleStore(): UserLocaleStore {
  const data = new Map<Locale, StoredLocale>()
  return {
    list: () => Promise.resolve([...data.values()]),
    put: (locale) => {
      data.set(locale.tag, locale)
      return Promise.resolve()
    },
    remove: (tag) => {
      data.delete(tag)
      return Promise.resolve()
    },
  }
}
