// SPDX-License-Identifier: AGPL-3.0-only

// 界面语言（#382，决策记录 0034）：个人偏好 Prefs.language 存「跟随系统」或一种语言；真正用哪种由 resolveLocale 按系统语言定。

/** 随包带的语言（内置层）。zh-CN 是源语言（代码里写的就是它）。用户加的语言不在这里，由 catalogs.ts 的目录登记。 */
export const BUILTIN_LOCALES = ['zh-CN', 'en'] as const
/** 源语言：所有层都缺译时落到它（代码里的中文原文）。 */
export const SOURCE_LOCALE = 'zh-CN'

/**
 * 伪语言「文案 id」（检查模式，#1469）：不是真语言，只在检查模式开着时出现在语言清单里；选中后每条文案显示成它的 id（inspect.ts）。
 * 标签写成 x-ids：不合 isLocaleTag（Intl 不认），所以它进不了用户语言、译文覆盖、扩展包，也不会被交给 Lingui 当语言用。
 */
export const INSPECT_LOCALE = 'x-ids'

/** 一种语言的标签（BCP 47 的写法，如 zh-CN、en、pt-BR、ja）；内置的和用户加的都是它。 */
export type Locale = string

/** 偏好里存的值：'system' 跟着浏览器的语言走（存 system 才能一直跟），或固定一种语言的标签。 */
export type Language = string // 'system' 或一种语言的标签（Locale）
export const DEFAULT_LANGUAGE: Language = 'system'

const LOCALE_TAG = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/

/** 是不是写法合格、浏览器认得的语言标签（用户加语言、存档里读出来都先过它，坏标签进不了 Intl）。 */
export function isLocaleTag(value: unknown): boolean {
  if (typeof value !== 'string' || !LOCALE_TAG.test(value)) return false
  try {
    Intl.getCanonicalLocales(value)
    return true
  } catch {
    return false
  }
}

/** 存档里读出来的值 → 偏好；写法不合格的回默认（旧存档里没有这一项也走这里，不写迁移）。认不认得这种语言在 resolveLocale 里按目录定。 */
export const decodeLanguage = (value: unknown): Language =>
  typeof value === 'string' && (value === 'system' || value === INSPECT_LOCALE || isLocaleTag(value))
    ? value
    : DEFAULT_LANGUAGE

/**
 * 偏好 → 实际语言。available 是现有的语言清单（内置加用户加的）。固定了语言：清单里有就用它，没有（用户删了那套语言）回中文。
 * 跟随系统时按浏览器语言列表（navigator.languages）的顺序，每个先找标签全同的，再找主语言相同的（zh-TW → zh-CN，繁体暂归简体），
 * 取第一个认得的；一个都不认得（法语、没有 navigator 的测试环境）用中文（用户 2026-10-18 定：「默认跟系统语言，没有就中文」）。
 */
export function resolveLocale(
  language: Language,
  systemLanguages: readonly string[],
  available: readonly Locale[] = BUILTIN_LOCALES,
): Locale {
  if (language !== 'system') return available.includes(language) ? language : SOURCE_LOCALE
  const primary = (tag: string) => tag.toLowerCase().split('-')[0]
  for (const tag of systemLanguages) {
    const exact = available.find((locale) => locale.toLowerCase() === tag.toLowerCase())
    if (exact) return exact
    const sameLanguage = available.find((locale) => primary(locale) === primary(tag))
    if (sameLanguage) return sameLanguage
  }
  return SOURCE_LOCALE
}

/** 语言选项里写的名字：每种语言用它自己的写法（照 macOS、TradingView 的语言菜单），不随界面语言翻。 */
export const BUILTIN_LOCALE_NAMES: Readonly<Record<(typeof BUILTIN_LOCALES)[number], string>> = {
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 语言的自称，任何界面语言下都写成这样
  'zh-CN': '简体中文',
  en: 'English',
}
