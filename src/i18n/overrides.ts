// SPDX-License-Identifier: AGPL-3.0-only
import { isLocaleTag, type Locale } from './locale'
import type { Overrides } from './catalogs'

// 用户层里「改过的几条」（#1461，规格 #1460）：个人偏好 Prefs.translations，做法同 Prefs.hotkeys——
// 只存改过的条目，跟账户走。整套新语言不在这里（数据目录 / IndexedDB，后面的票）。

/** 语言标签 → 这种语言下改过的条目（id → 译文）。 */
export type TranslationOverrides = Readonly<Record<Locale, Overrides>>

/** 每种语言最多存几条、一条最多多长（存档被改坏时不让它无限长；偏好整份存在 localStorage 里）。 */
export const MAX_OVERRIDES_PER_LOCALE = 500
export const MAX_OVERRIDE_LENGTH = 2000

const usable = (id: string) => id !== '' && id !== '__proto__'

/** 存档里读出来的东西只留合格的：语言标签合格、id 和译文都是非空字符串。 */
export function decodeTranslationOverrides(input: unknown): TranslationOverrides {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {}
  const out: Record<Locale, Overrides> = {}
  for (const [locale, entries] of Object.entries(input as Record<string, unknown>)) {
    if (!isLocaleTag(locale) || !entries || typeof entries !== 'object' || Array.isArray(entries)) continue
    const kept: Record<string, string> = {}
    for (const [id, text] of Object.entries(entries as Record<string, unknown>)) {
      if (Object.keys(kept).length >= MAX_OVERRIDES_PER_LOCALE) break
      if (usable(id) && typeof text === 'string' && text !== '' && text.length <= MAX_OVERRIDE_LENGTH) kept[id] = text
    }
    if (Object.keys(kept).length > 0) out[locale] = kept
  }
  return out
}

/** 改（或加）一条；text 为 null 或空是删掉这条覆盖（恢复下一层的译文）。没变化返回原对象。超出上限的新条目不收。 */
export function setOverride(
  overrides: TranslationOverrides,
  locale: Locale,
  id: string,
  text: string | null,
): TranslationOverrides {
  if (!isLocaleTag(locale) || !usable(id)) return overrides
  const entries = overrides[locale] ?? {}
  const { [id]: old, ...rest } = entries
  if (text === null || text === '') {
    if (old === undefined) return overrides
    const { [locale]: _gone, ...others } = overrides
    return Object.keys(rest).length > 0 ? { ...others, [locale]: rest } : others
  }
  if (old === text || text.length > MAX_OVERRIDE_LENGTH) return overrides
  if (old === undefined && Object.keys(entries).length >= MAX_OVERRIDES_PER_LOCALE) return overrides
  return { ...overrides, [locale]: { ...rest, [id]: text } }
}

/** 某种语言下的覆盖有没有变（偏好每次从存储现读，对象换了不代表内容变了）。 */
export function sameOverrides(a: Overrides | undefined, b: Overrides | undefined): boolean {
  const left = a ?? {}
  const right = b ?? {}
  const keys = Object.keys(left)
  return keys.length === Object.keys(right).length && keys.every((id) => left[id] === right[id])
}
