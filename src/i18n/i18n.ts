// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'
import { newdataIds, tooltipIds } from 'virtual:message-classes'
import { loadEnglishCatalog, sourceCatalog as sourceMessages } from './builtin-catalogs'
import { createCatalogs, type Overrides } from './catalogs'
import { ALL_TRANSLATED, type TranslateFlags } from './message-class'
import { BUILTIN_LOCALE_NAMES, SOURCE_LOCALE, type Locale } from './locale'

// 全局只有这一个 i18n 实例（Lingui 的 @lingui/core 导出的那个）：React 里经 I18nProvider + useLingui 读，切语言时重画；
// 非 React 的模块在函数里用 @lingui/core/macro 的 t（调用时取当时的语言）。源语言的目录随主包加载，所以第一次渲染前就有字；
// 其它内置语言的目录第一次用到时才加载（先加载再切，不闪空白）。
// 每种语言的目录按面板拆成多份（#1320），builtin-catalogs.ts 把它们合成内置层。分层与回退规则见 catalogs.ts、layers.ts。

i18n.loadAndActivate({ locale: SOURCE_LOCALE, messages: sourceMessages })

export const catalogs = createCatalogs(
  i18n,
  sourceMessages,
  {
    [SOURCE_LOCALE]: { name: BUILTIN_LOCALE_NAMES[SOURCE_LOCALE], load: () => Promise.resolve(sourceMessages) },
    en: { name: BUILTIN_LOCALE_NAMES.en, load: loadEnglishCatalog },
  },
  undefined,
  { tooltip: new Set(tooltipIds), newdata: new Set(newdataIds) },
)

/** 切到某种语言（overrides 是个人偏好里这种语言改过的条目，translate 是三个翻译开关）：没加载过的内置目录先加载，四层合并后再切；<html lang> 跟着改（读屏与浏览器的断字、字体回退按它）。不重载页面。 */
export async function activateLocale(
  locale: Locale,
  overrides: Overrides = {},
  translate: TranslateFlags = ALL_TRANSLATED,
): Promise<void> {
  await catalogs.activate(locale, overrides, translate)
  if (typeof document !== 'undefined') document.documentElement.lang = i18n.locale
}

export { i18n }
