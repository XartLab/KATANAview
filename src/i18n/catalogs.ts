// SPDX-License-Identifier: AGPL-3.0-only
import type { I18n, Messages } from '@lingui/core'
import { t } from '@lingui/core/macro'
import { mergeLayers, type CatalogProblem, type LayerName, type MergedCatalog } from './layers'
import { isLocaleTag, SOURCE_LOCALE, type Locale } from './locale'

// 运行时的语言目录（#1461，规格 #1460）：在 Lingui 的 I18n 实例上加三样：目录运行时加载、多层按顺序合并、缺译逐条回退。
// 层与回退规则见 layers.ts；这里管「有哪些语言」「谁登记了什么」「把合并结果交给 Lingui」。
//
// 内置层随包带（.po 编译后），按需加载；用户层有两个来源：整套用户语言（registerUserLocale，存哪是后面票的事）
// 和个人偏好里改过的几条（activate 的 overrides，同一种语言上偏好优先）；扩展包层是各包带的、id 必须以 pack.<包名>. 开头的条目。

export interface BuiltinLocaleDef {
  readonly name: string
  readonly load: () => Promise<Messages>
}

export interface LocaleInfo {
  readonly tag: Locale
  readonly name: string
  readonly kind: 'builtin' | 'user'
}

export interface RejectedEntry {
  readonly id: string
  readonly reason: string
}

/** 扩展包名：小写字母开头，小写字母、数字、短横线。 */
const PACK_NAME = /^[a-z][a-z0-9-]*$/
export const packPrefix = (name: string): string => `pack.${name}.`

export type Overrides = Readonly<Record<string, string>>

export interface Catalogs {
  /** 现有的语言：内置在前，再是用户加的。 */
  locales: () => LocaleInfo[]
  /** 加（或整套替换）一种用户语言：entries 是 id → 译文。返回被拒收的条目（译文写法不支持）。内置语言的标签不能占用。 */
  registerUserLocale: (tag: Locale, name: string, entries: Overrides) => RejectedEntry[]
  removeUserLocale: (tag: Locale) => void
  /** 登记扩展包在某种语言下的译文。id 不以 pack.<包名>. 开头的条目拒收（其余照收），拒收的返回并 console.error。包名写法不对整包拒收（抛错）。 */
  registerPack: (name: string, locale: Locale, entries: Overrides) => RejectedEntry[]
  removePack: (name: string) => void
  /** 套用一种语言：先加载它的内置目录，合并，激活。overrides 是个人偏好里这种语言改过的条目。 */
  activate: (locale: Locale, overrides?: Overrides) => Promise<void>
  /** 最近一次合并里写不进去的条目（用户层、扩展包层的译文用了不支持的写法）。 */
  problems: () => readonly CatalogProblem[]
  /** 当前语言下某个 id 的译文来自哪一层；哪层都没有返回 null（显示 id 本身）。 */
  originOf: (id: string) => LayerName | null
}

export function createCatalogs(
  i18n: I18n,
  source: Messages,
  builtin: Readonly<Record<Locale, BuiltinLocaleDef>>,
  report: (problem: CatalogProblem) => void = ({ layer, id, reason }) =>
    console.error(`[i18n] ${layer} ${id}: ${reason}`),
): Catalogs {
  const loaded = new Map<Locale, Messages>([[SOURCE_LOCALE, source]])
  const userLocales = new Map<Locale, { name: string; entries: Overrides }>()
  const packs = new Map<string, Map<Locale, Overrides>>()
  let current: { locale: Locale; overrides: Overrides } | null = null
  let latest = 0
  let lastProblems: readonly CatalogProblem[] = []
  let origins: MergedCatalog['origins'] = {}

  const packLayer = (locale: Locale): Record<string, string> => {
    const out: Record<string, string> = {}
    // 包在源语言下的译文垫底：其它语言缺哪条，就显示包自己的源文，不显示裸 id。
    for (const lang of locale === SOURCE_LOCALE ? [locale] : [SOURCE_LOCALE, locale]) {
      for (const byLocale of packs.values()) Object.assign(out, byLocale.get(lang))
    }
    return out
  }

  const apply = () => {
    if (!current) return
    const { locale, overrides } = current
    const { catalog, problems } = mergeLayers({
      user: { ...userLocales.get(locale)?.entries, ...overrides },
      pack: packLayer(locale),
      builtin: loaded.get(locale) ?? {},
      source,
    })
    lastProblems = problems
    origins = catalog.origins
    i18n.loadAndActivate({ locale, messages: catalog.messages })
  }

  const compileCheck = (entries: Overrides): RejectedEntry[] => {
    const { problems } = mergeLayers({ user: entries, pack: {}, builtin: {}, source: {} })
    return problems.map(({ id, reason }) => ({ id, reason }))
  }

  return {
    locales: () => [
      ...Object.entries(builtin).map(([tag, def]) => ({ tag, name: def.name, kind: 'builtin' as const })),
      ...[...userLocales].map(([tag, { name }]) => ({ tag, name, kind: 'user' as const })),
    ],
    registerUserLocale: (tag, name, entries) => {
      if (!isLocaleTag(tag)) throw new Error(`Invalid locale tag: ${tag}`)
      if (Object.hasOwn(builtin, tag))
        throw new Error(`${tag} is a builtin locale; edit single entries via Prefs.translations`)
      userLocales.set(tag, { name, entries })
      apply()
      return compileCheck(entries)
    },
    removeUserLocale: (tag) => {
      userLocales.delete(tag)
      apply()
    },
    registerPack: (name, locale, entries) => {
      if (!PACK_NAME.test(name))
        throw new Error(`Invalid pack name: ${name} (lowercase letters, digits, hyphens; starting with a letter)`)
      if (!isLocaleTag(locale)) throw new Error(`Invalid locale tag: ${locale}`)
      const prefix = packPrefix(name)
      const accepted: Record<string, string> = {}
      const rejected: RejectedEntry[] = []
      for (const [id, text] of Object.entries(entries)) {
        if (id.startsWith(prefix)) accepted[id] = text
        else rejected.push({ id, reason: t`扩展包「${name}」的条目 id 必须以 ${prefix} 开头` })
      }
      for (const { id, reason } of rejected) report({ layer: 'pack', id, reason })
      const byLocale = packs.get(name) ?? new Map<Locale, Overrides>()
      byLocale.set(locale, accepted)
      packs.set(name, byLocale)
      apply()
      return [...rejected, ...compileCheck(accepted)]
    },
    removePack: (name) => {
      packs.delete(name)
      apply()
    },
    activate: async (locale, overrides = {}) => {
      const ticket = ++latest
      const def = Object.hasOwn(builtin, locale) ? builtin[locale] : undefined
      if (def && !loaded.has(locale)) loaded.set(locale, await def.load())
      if (ticket !== latest) return // 加载期间又要切别的语言了，以后一次为准
      current = { locale, overrides }
      apply()
      lastProblems.forEach(report)
    },
    problems: () => lastProblems,
    originOf: (id) => origins[id] ?? null,
  }
}
