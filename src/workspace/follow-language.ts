// SPDX-License-Identifier: AGPL-3.0-only
import { activateLocale } from '../i18n/i18n'
import { resolveLocale, type Locale } from '../i18n/locale'
import type { ConsoleController } from './store'

/** 浏览器的语言列表；没有 navigator（单测）是空的，resolveLocale 就回中文。 */
const systemLanguages = (): readonly string[] => (typeof navigator === 'undefined' ? [] : navigator.languages)

/**
 * 界面语言跟着个人偏好走（同 followDisplayZone）：先套一次，之后偏好变了（包括别的标签页改的）、
 * 或者「跟随系统」时系统语言变了（languagechange），按新的实际语言再套。
 * 返回第一次套完的 ready（入口等它再渲染，英文用户不先看到一闪中文）和停止跟随的 stop。
 */
export function followLanguage(
  controller: ConsoleController,
  apply: (locale: Locale) => Promise<void> = activateLocale,
  languages: () => readonly string[] = systemLanguages,
): { ready: Promise<void>; stop: () => void } {
  let current: Locale | null = null
  const sync = (): Promise<void> => {
    const next = resolveLocale(controller.store.state.prefs.language, languages())
    if (next === current) return Promise.resolve()
    current = next
    return apply(next).catch((error: unknown) => console.error('界面语言没切过去', error))
  }
  const ready = sync()
  const subscription = controller.store.subscribe(() => void sync())
  const onSystemChange = () => void sync()
  if (typeof window !== 'undefined') window.addEventListener('languagechange', onSystemChange)
  return {
    ready,
    stop: () => {
      subscription.unsubscribe()
      if (typeof window !== 'undefined') window.removeEventListener('languagechange', onSystemChange)
    },
  }
}
