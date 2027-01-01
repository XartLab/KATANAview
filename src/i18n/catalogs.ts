// SPDX-License-Identifier: AGPL-3.0-only
import type { I18n, Messages } from '@lingui/core'
import { t } from '@lingui/core/macro'
import { mergeLayers, type CatalogProblem, type LayerName, type MergedCatalog } from './layers'
import { hasText } from './compile'
import { pseudoMessages, renderMessage } from './inspect'
import { buildRows, type TranslationRow } from './translation-rows'
import type { Overrides } from './overrides'
import { INSPECT_LOCALE, isLocaleTag, SOURCE_LOCALE, type Locale } from './locale'
import { messageId } from './message-id'
import { ALL_TRANSLATED, classOf, EMPTY_CLASS_INDEX, type ClassIndex, type TranslateFlags } from './message-class'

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
  readonly kind: 'builtin' | 'user' | 'inspect'
}

/** 查一条文案（i18n.lookup）：source 是 zh-CN 源文；translation 是当前语言合并后的译文，占位符写成 {名字}；origin 是译文来自哪一层。 */
export interface Lookup {
  readonly id: string
  readonly source: string | null
  readonly translation: string
  readonly origin: LayerName
}

export interface RejectedEntry {
  readonly id: string
  readonly reason: string
}

/** 扩展包名：小写字母开头，小写字母、数字、短横线。 */
const PACK_NAME = /^[a-z][a-z0-9-]*$/
export const packPrefix = (name: string): string => `pack.${name}.`

export type { Overrides }

export interface Catalogs {
  /** 现有的语言：内置在前，再是用户加的；检查模式开着（inspect）再加伪语言「文案 id」。 */
  locales: (inspect?: boolean) => LocaleInfo[]
  /** 加（或整套替换）一种用户语言：entries 是 id → 译文。返回被拒收的条目（译文写法不支持）。内置语言的标签不能占用。 */
  registerUserLocale: (tag: Locale, name: string, entries: Overrides) => RejectedEntry[]
  removeUserLocale: (tag: Locale) => void
  /** 登记扩展包在某种语言下的译文。id 不以 pack.<包名>. 开头的条目拒收（其余照收），拒收的返回并 console.error。包名写法不对整包拒收（抛错）。 */
  registerPack: (name: string, locale: Locale, entries: Overrides) => RejectedEntry[]
  removePack: (name: string) => void
  /**
   * 套用一种语言：先加载它的内置目录，合并，激活。overrides 是个人偏好里这种语言改过的条目。
   * translate 是三个翻译开关（message-class.ts）：关掉的那一类文案显示源文，其余照这种语言；默认全开。
   * 传伪语言 INSPECT_LOCALE 时不换语言：在最近一次套用的真语言（没有就是 zh-CN）合并出的目录之上，把每个 id 映射成 ⟦id⟧ 再激活（inspect.ts）。
   */
  activate: (locale: Locale, overrides?: Overrides, translate?: TranslateFlags) => Promise<void>
  /** 最近一次合并里写不进去的条目（用户层、扩展包层的译文用了不支持的写法）。 */
  problems: () => readonly CatalogProblem[]
  /** 当前语言下某个 id 的译文来自哪一层；哪层都没有返回 null（显示 id 本身）。 */
  originOf: (id: string) => LayerName | null
  /**
   * 用 id 或源文查一条（给翻译页和外部脚本，window.katana 的 i18n.lookup）：参数先当 id 找，没有就当源文（可带上下文）算出 id 再找；找不到返回 null。
   * 查的是真语言的合并结果：伪语言开着时也一样，不会拿到 ⟦id⟧。
   */
  lookup: (idOrText: string, context?: string) => Promise<Lookup | null>
  /** 把某种内置语言的目录加载进来（不切语言）：给要在别的语言里查名字的地方用（搜索别名）。没有这种内置语言就什么也不做。 */
  load: (locale: Locale) => Promise<void>
  /** 某个 id 在某种内置语言里的译文（已加载过才有；这一层没写返回 null，不走回退）。源语言随主包加载，总是有。 */
  textIn: (locale: Locale, id: string) => string | null
  /** 翻译页的表（#1513）：某种语言的四层摊成一个 id 一行。overrides 是偏好里这种语言改过的条目；内置目录没加载的先加载。 */
  rows: (locale: Locale, overrides?: Overrides) => Promise<TranslationRow[]>
  /** 现在用的真语言（检查模式的伪语言盖在它上面）；还没套用过是 null。 */
  activeLocale: () => Locale | null
  /** 当前语言合并后某个 id 的译文，不受检查模式影响；没有是 null（给检查模式下仍要读得懂的菜单用）。 */
  text: (id: string) => string | null
  /** 语言清单或合并结果变了就通知（用户加、删语言，登记扩展包，切语言）；version 每次变一下，给 useSyncExternalStore 当快照。 */
  subscribe: (listener: () => void) => () => void
  version: () => number
}

export function createCatalogs(
  i18n: I18n,
  source: Messages,
  builtin: Readonly<Record<Locale, BuiltinLocaleDef>>,
  report: (problem: CatalogProblem) => void = ({ layer, id, reason }) =>
    console.error(`[i18n] ${layer} ${id}: ${reason}`),
  classes: ClassIndex = EMPTY_CLASS_INDEX,
): Catalogs {
  const loaded = new Map<Locale, Messages>()
  // 源语言目录可以一开始是空的（应用里如此）：界面是源语言时文案取自代码，要翻别的语言、改翻译、列全部条目时才加载。
  let sourceReady = Object.keys(source).length > 0
  if (sourceReady) loaded.set(SOURCE_LOCALE, source)
  const load = async (locale: Locale) => {
    const def = Object.hasOwn(builtin, locale) ? builtin[locale] : undefined
    if (!def || loaded.has(locale)) return
    const messages = await def.load()
    loaded.set(locale, messages)
    if (locale === SOURCE_LOCALE) {
      source = messages
      sourceReady = true
      apply() // 源语言目录进了合并结果，按 id 查（lookup、text）才查得到
    }
  }
  const loadSource = async () => {
    if (!sourceReady) await load(SOURCE_LOCALE)
  }
  const userLocales = new Map<Locale, { name: string; entries: Overrides }>()
  const packs = new Map<string, Map<Locale, Overrides>>()
  // current 永远是真语言；伪语言只是盖在它的合并结果上的一层（inspecting）。
  let current: { locale: Locale; overrides: Overrides; translate: TranslateFlags } | null = null
  let inspecting = false
  let merged: MergedCatalog = { messages: {}, origins: {} }
  let latest = 0
  let lastProblems: readonly CatalogProblem[] = []
  let origins: MergedCatalog['origins'] = {}
  let version = 0
  const listeners = new Set<() => void>()
  const changed = () => {
    version += 1
    for (const listener of listeners) listener()
  }

  const packLayer = (locale: Locale): Record<string, string> => {
    const out: Record<string, string> = {}
    // 包在源语言下的译文垫底：其它语言缺哪条，就显示包自己的源文，不显示裸 id。
    for (const lang of locale === SOURCE_LOCALE ? [locale] : [SOURCE_LOCALE, locale]) {
      for (const byLocale of packs.values()) Object.assign(out, byLocale.get(lang))
    }
    return out
  }

  // 关掉的那一类：这一类的每个 id 取源文（源文没有的，如扩展包自己的条目，照合并结果）。
  const untranslate = (catalog: MergedCatalog, translate: TranslateFlags): MergedCatalog => {
    if (translate.interface && translate.tooltip && translate.newdata) return catalog
    const messages: Messages = Object.create(null) as Messages
    const sourced: Record<string, LayerName> = Object.create(null) as Record<string, LayerName>
    Object.assign(sourced, catalog.origins)
    for (const [id, message] of Object.entries(catalog.messages)) {
      const back = !translate[classOf(id, classes)] && Object.hasOwn(source, id) && hasText(source[id])
      messages[id] = back ? source[id] : message
      if (back) sourced[id] = 'source'
    }
    return { messages, origins: sourced }
  }

  const apply = () => {
    if (!current) return
    const { locale, overrides, translate } = current
    const { catalog, problems } = mergeLayers({
      user: { ...userLocales.get(locale)?.entries, ...overrides },
      pack: packLayer(locale),
      builtin: loaded.get(locale) ?? {},
      source,
    })
    lastProblems = problems
    merged = untranslate(catalog, translate)
    origins = merged.origins
    i18n.loadAndActivate({ locale, messages: inspecting ? pseudoMessages(merged.messages) : merged.messages })
    changed()
  }

  const compileCheck = (entries: Overrides): RejectedEntry[] => {
    const { problems } = mergeLayers({ user: entries, pack: {}, builtin: {}, source: {} })
    return problems.map(({ id, reason }) => ({ id, reason }))
  }

  return {
    locales: (inspect = false) => [
      ...Object.entries(builtin).map(([tag, def]) => ({ tag, name: def.name, kind: 'builtin' as const })),
      ...[...userLocales].map(([tag, { name }]) => ({ tag, name, kind: 'user' as const })),
      ...(inspect ? [{ tag: INSPECT_LOCALE, name: t`文案 id`, kind: 'inspect' as const }] : []),
    ],
    registerUserLocale: (tag, name, entries) => {
      if (!isLocaleTag(tag)) throw new Error(`Invalid locale tag: ${tag}`)
      if (Object.hasOwn(builtin, tag))
        throw new Error(`${tag} is a builtin locale; edit single entries via Prefs.translations`)
      userLocales.set(tag, { name, entries })
      apply()
      if (!current) changed()
      return compileCheck(entries)
    },
    removeUserLocale: (tag) => {
      userLocales.delete(tag)
      apply()
      if (!current) changed()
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
    activate: async (locale, overrides = {}, translate = ALL_TRANSLATED) => {
      const ticket = ++latest
      if (locale === INSPECT_LOCALE) {
        await loadSource()
        if (ticket !== latest) return
        inspecting = true
        current ??= { locale: SOURCE_LOCALE, overrides: {}, translate: ALL_TRANSLATED }
        apply()
        return
      }
      const plain = Object.keys(overrides).length === 0 && translate.interface && translate.tooltip && translate.newdata
      // 中文、没改过翻译时不等任何目录，当场套用。
      if (locale !== SOURCE_LOCALE || !plain) {
        await loadSource()
        await load(locale)
      }
      if (ticket !== latest) return // 加载期间又要切别的语言了，以后一次为准
      inspecting = false
      current = { locale, overrides, translate }
      apply()
      lastProblems.forEach(report)
    },
    problems: () => lastProblems,
    load,
    textIn: (locale, id) => {
      const messages = loaded.get(locale)
      const message = messages && Object.hasOwn(messages, id) ? messages[id] : undefined
      return hasText(message) ? renderMessage(message) : null
    },
    originOf: (id) => origins[id] ?? null,
    rows: async (locale, overrides = {}) => {
      await loadSource()
      await load(locale)
      return buildRows({
        source,
        builtin: loaded.get(locale) ?? {},
        user: { ...userLocales.get(locale)?.entries, ...overrides },
        pack: packLayer(locale),
      })
    },
    activeLocale: () => current?.locale ?? null,
    text: (id) => {
      const message = Object.hasOwn(merged.messages, id) ? merged.messages[id] : undefined
      return hasText(message) ? renderMessage(message) : null
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    version: () => version,
    lookup: async (idOrText, context) => {
      await loadSource()
      const known = (id: string) => Object.hasOwn(merged.messages, id) || Object.hasOwn(source, id)
      const id = known(idOrText) ? idOrText : await messageId(idOrText, context)
      const translation = Object.hasOwn(merged.messages, id) ? merged.messages[id] : undefined
      const origin = origins[id]
      if (!hasText(translation) || !origin) return null
      return {
        id,
        source: Object.hasOwn(source, id) ? renderMessage(source[id]) : null,
        translation: renderMessage(translation),
        origin,
      }
    },
  }
}
