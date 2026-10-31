// SPDX-License-Identifier: AGPL-3.0-only
import type { Catalogs, Overrides } from './catalogs'
import { isLocaleTag, type Locale } from './locale'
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
  /** 改整套用户语言的条目：值为 null 是删掉。 */
  edit: (tag: Locale, changes: Readonly<Record<string, string | null>>) => Promise<void>
  remove: (tag: Locale) => Promise<void>
}

export function createUserLocales(catalogs: Catalogs, store: UserLocaleStore): UserLocales {
  const entriesOf = new Map<Locale, { name: string; entries: Record<string, string> }>()
  const save = async (tag: Locale) => {
    const current = entriesOf.get(tag)
    if (!current) return
    catalogs.registerUserLocale(tag, current.name, current.entries)
    await store.put({ tag, name: current.name, entries: current.entries, updatedAt: Date.now() })
  }
  return {
    restore: async () => {
      try {
        for (const stored of await store.list()) {
          if (!isLocaleTag(stored.tag)) continue
          entriesOf.set(stored.tag, { name: stored.name, entries: { ...stored.entries } })
          catalogs.registerUserLocale(stored.tag, stored.name, stored.entries)
        }
      } catch (error) {
        console.error('用户新建的语言没读出来', error)
      }
    },
    create: async (input, copyFrom, copyOverrides) => {
      const tag = isLocaleTag(input) ? Intl.getCanonicalLocales(input)[0] : null
      if (tag === null) return { ok: false, reason: 'invalid' }
      if (catalogs.locales().some((locale) => locale.tag.toLowerCase() === tag.toLowerCase()))
        return { ok: false, reason: 'exists' }
      const copied = copyFrom ? copyEntries(await catalogs.rows(copyFrom, copyOverrides)) : { entries: {}, skipped: 0 }
      entriesOf.set(tag, { name: localeName(tag), entries: { ...copied.entries } })
      await save(tag)
      return { ok: true, tag, copied: Object.keys(copied.entries).length, skipped: copied.skipped }
    },
    edit: async (tag, changes) => {
      const current = entriesOf.get(tag)
      if (!current) return
      for (const [id, text] of Object.entries(changes)) {
        if (text === null || text === '') delete current.entries[id]
        else current.entries[id] = text
      }
      await save(tag)
    },
    remove: async (tag) => {
      entriesOf.delete(tag)
      catalogs.removeUserLocale(tag)
      await store.remove(tag)
    },
  }
}
