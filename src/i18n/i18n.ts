// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'
import { messages as sourceMessages } from './locales/zh-CN.po'
import type { Locale } from './locale'

// 全局只有这一个 i18n 实例（Lingui 的 @lingui/core 导出的那个）：React 里经 I18nProvider + useLingui 读，切语言时重画；
// 非 React 的模块在函数里用 @lingui/core/macro 的 t（调用时取当时的语言）。源语言的目录随主包加载，所以第一次渲染前就有字；
// 英文目录第一次用到时才加载（先加载再切，不闪空白）。

i18n.loadAndActivate({ locale: 'zh-CN', messages: sourceMessages })

const loaders: Record<Locale, () => Promise<{ messages: typeof sourceMessages }>> = {
  'zh-CN': () => Promise.resolve({ messages: sourceMessages }),
  en: () => import('./locales/en.po'),
}

/** 切到某种语言：没加载过的目录先加载，再切；<html lang> 跟着改（读屏与浏览器的断字、字体回退按它）。不重载页面。 */
export async function activateLocale(locale: Locale): Promise<void> {
  if (i18n.locale !== locale) {
    const { messages } = await loaders[locale]()
    i18n.loadAndActivate({ locale, messages })
  }
  if (typeof document !== 'undefined') document.documentElement.lang = locale
}

export { i18n }
