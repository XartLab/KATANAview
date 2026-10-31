// SPDX-License-Identifier: AGPL-3.0-only
import type { Catalogs, Overrides } from './catalogs'
import { isLocaleTag, type Locale } from './locale'
import { MAX_OVERRIDE_LENGTH } from './overrides'
import { copyEntries } from './translation-rows'
import type { UserLocaleStore } from './user-locale-store'

// 用户新建的语言（#1513）：存储（user-locale-store.ts）加登记进目录（catalogs.registerUserLocale）。启动时 restore 一次，之后新建、改条目、删除都先存再登记。

export type CreateResult =
  | { ok: true; tag: Locale; copied: number; skipped: number }
  | { ok: false; reason: 'invalid' | 'exists' }

/** 语言的自称（Intl.DisplayNames 用这种语言自己的写法），认不出就用标签。 */
export function localeName(tag: Locale): string {
  try {
    return new Intl.DisplayNames([tag], { type: 'language' }).of(tag) ?? tag
  } catch {
    return tag
  }
}

export interface UserLocales {
  /** 把存下来的语言登记进目录；存储读不出来（私密窗口、被禁用）就当没有。 */
  restore: () => Promise<void>
  /** copyFrom 是 null 是空白，否则复制那种语言现在显示的译文；copyOverrides 是偏好里那种语言改过的条目。 */
  create: (tag: string, copyFrom: Locale | null, copyOverrides?: Overrides) => Promise<CreateResult>
  /** 改整套用户语言的条目：值为 null 是删掉；超过单条长度上限的不收（和内置语言的覆盖同一个上限）。返回没收的条数。 */
  edit: (tag: Locale, changes: Readonly<Record<string, string | null>>) => Promise<{ tooLong: number }>
  remove: (tag: Locale) => Promise<void>
}

/** 启动时读存储最多等这么久：IndexedDB 偶尔卡住（被别的标签页占着升级、私密窗口），不能因此挡住界面出来。 */
export const RESTORE_TIMEOUT_MS = 3000

export function createUserLocales(
  catalogs: Catalogs,
  store: UserLocaleStore,
  restoreTimeoutMs = RESTORE_TIMEOUT_MS,
): UserLocales {
  const entriesOf = new Map<Locale, { name: string; entries: Record<string, string> }>()
  // 先写存储、成功了才登记进目录与内存：写失败时目录里不会有存不住的语言，调用方拿到被拒的 Promise 可以提示并重试。
  const persist = async (tag: Locale, name: string, entries: Record<string, string>) => {
    await store.put({ tag, name, entries, updatedAt: Date.now() })
    entriesOf.set(tag, { name, entries })
    catalogs.registerUserLocale(tag, name, entries)
  }
  return {
    restore: async () => {
      // 超时当没有用户语言，界面照常出来；晚到的读取结果不再登记（避免界面出来之后语言列表突然多出来又不一致）。
      let late = false
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        const stored = await Promise.race([
          store.list(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              late = true
              reject(new Error(`读用户语言超过 ${restoreTimeoutMs} 毫秒`))
            }, restoreTimeoutMs)
          }),
        ])
        for (const item of stored) {
          if (late || !isLocaleTag(item.tag)) continue
          entriesOf.set(item.tag, { name: item.name, entries: { ...item.entries } })
          catalogs.registerUserLocale(item.tag, item.name, item.entries)
        }
      } catch (error) {
        console.error('用户新建的语言没读出来', error)
      } finally {
        clearTimeout(timer)
      }
    },
    create: async (input, copyFrom, copyOverrides) => {
      const tag = isLocaleTag(input) ? Intl.getCanonicalLocales(input)[0] : null
      if (tag === null) return { ok: false, reason: 'invalid' }
      if (catalogs.locales().some((locale) => locale.tag.toLowerCase() === tag.toLowerCase()))
        return { ok: false, reason: 'exists' }
      const copied = copyFrom ? copyEntries(await catalogs.rows(copyFrom, copyOverrides)) : { entries: {}, skipped: 0 }
      await persist(tag, localeName(tag), { ...copied.entries })
      return { ok: true, tag, copied: Object.keys(copied.entries).length, skipped: copied.skipped }
    },
    edit: async (tag, changes) => {
      const current = entriesOf.get(tag)
      if (!current) return { tooLong: 0 }
      const entries = { ...current.entries }
      let tooLong = 0
      for (const [id, text] of Object.entries(changes)) {
        if (text === null || text === '') delete entries[id]
        else if (text.length > MAX_OVERRIDE_LENGTH) tooLong += 1
        else entries[id] = text
      }
      await persist(tag, current.name, entries)
      return { tooLong }
    },
    remove: async (tag) => {
      await store.remove(tag)
      entriesOf.delete(tag)
      catalogs.removeUserLocale(tag)
    },
  }
}
