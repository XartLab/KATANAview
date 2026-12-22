// SPDX-License-Identifier: AGPL-3.0-only
import type { Overrides } from '../../i18n/catalogs'
import { activateLocale, catalogs } from '../../i18n/i18n'
import { resolveLocale, type Locale } from '../../i18n/locale'
import { sameTranslateFlags, type TranslateFlags } from '../../i18n/message-class'
import { sameOverrides } from '../../i18n/overrides'
import type { ConsoleController } from '../store'

/** 浏览器的语言列表；没有 navigator（单测）是空的，resolveLocale 就回中文。 */
const systemLanguages = (): readonly string[] => (typeof navigator === 'undefined' ? [] : navigator.languages)

/**
 * 界面语言跟着个人偏好走（同 followDisplayZone）：先套一次，之后偏好变了（包括别的标签页改的）、
 * 或者「跟随系统」时系统语言变了（languagechange），按新的实际语言再套；这种语言下用户改过的译文变了也再套。
 * 实际语言取内置加用户加的语言清单里认得的（用户删了那套语言，回中文）。
 * 返回第一次套完的 ready（入口等它再渲染，英文用户不先看到一闪中文）和停止跟随的 stop。
 */
export function followLanguage(
  controller: ConsoleController,
  apply: (locale: Locale, overrides: Overrides, translate: TranslateFlags) => Promise<void> = activateLocale,
  languages: () => readonly string[] = systemLanguages,
  available: () => readonly Locale[] = () =>
    catalogs.locales(controller.store.state.prefs.inspect).map(({ tag }) => tag),
): { ready: Promise<void>; stop: () => void } {
  let current: Locale | null = null
  let currentOverrides: Overrides | undefined
  let currentTranslate: TranslateFlags | null = null
  const sync = (): Promise<void> => {
    const { prefs } = controller.store.state
    const next = resolveLocale(prefs.language, languages(), available())
    const overrides = prefs.translations[next]
    const translate = prefs.translate
    if (
      next === current &&
      sameOverrides(overrides, currentOverrides) &&
      currentTranslate &&
      sameTranslateFlags(translate, currentTranslate)
    )
      return Promise.resolve()
    current = next
    currentOverrides = overrides
    currentTranslate = translate
    return apply(next, overrides ?? {}, translate).catch((error: unknown) => console.error('界面语言没切过去', error))
  }
  const ready = sync()
  const subscription = controller.store.subscribe(() => void sync())
  // 用户新建、删除语言：固定的那种语言没了就回中文，新建的刚好是固定的那种就套上
  const catalogSubscription = catalogs.subscribe(() => void sync())
  const onSystemChange = () => void sync()
  if (typeof window !== 'undefined') window.addEventListener('languagechange', onSystemChange)
  return {
    ready,
    stop: () => {
      subscription.unsubscribe()
      catalogSubscription()
      if (typeof window !== 'undefined') window.removeEventListener('languagechange', onSystemChange)
    },
  }
}
