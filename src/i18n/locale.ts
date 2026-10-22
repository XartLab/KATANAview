// SPDX-License-Identifier: AGPL-3.0-only

// 界面语言（#382，决策记录 0034）：个人偏好 Prefs.language 存「跟随系统」或一种语言；真正用哪种由 resolveLocale 按系统语言定。

/** 有文案目录的语言。zh-CN 是源语言（代码里写的就是它）。 */
export const LOCALES = ['zh-CN', 'en'] as const
export type Locale = (typeof LOCALES)[number]

/** 偏好里存的值：'system' 跟着浏览器的语言走（存 system 才能一直跟），或固定一种语言。 */
export type Language = 'system' | Locale
export const LANGUAGES: readonly Language[] = ['system', ...LOCALES]
export const DEFAULT_LANGUAGE: Language = 'system'

/** 存档里读出来的值 → 偏好；不认识的回默认（旧存档里没有这一项也走这里，不写迁移）。 */
export const decodeLanguage = (value: unknown): Language =>
  LANGUAGES.includes(value as Language) ? (value as Language) : DEFAULT_LANGUAGE

/**
 * 偏好 → 实际语言。跟随系统时取浏览器语言列表（navigator.languages）里第一个认得的：zh* → 简体中文，en* → 英文；
 * 一个都不认得（法语、没有 navigator 的测试环境）用中文（用户 2026-10-18 定：「默认跟系统语言，没有就中文」）。繁体暂归简体。
 */
export function resolveLocale(language: Language, systemLanguages: readonly string[]): Locale {
  if (language !== 'system') return language
  for (const tag of systemLanguages) {
    const primary = tag.toLowerCase().split('-')[0]
    if (primary === 'zh') return 'zh-CN'
    if (primary === 'en') return 'en'
  }
  return 'zh-CN'
}

/** 语言选项里写的名字：每种语言用它自己的写法（照 macOS、TradingView 的语言菜单），不随界面语言翻。 */
export const LOCALE_NAMES: Readonly<Record<Locale, string>> = {
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 语言的自称，任何界面语言下都写成这样
  'zh-CN': '简体中文',
  en: 'English',
}
