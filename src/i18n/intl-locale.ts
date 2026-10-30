// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'

/**
 * 当前界面语言对应的 BCP-47 标签，给 `Intl` 与图表包的 `localization.locale` 用（Lingui 的 'en' 补成 'en-US'，跟图表包的默认一致）。
 * 调用时现取：切语言后下一次读就是新的。
 */
export const intlLocale = (): string => (i18n.locale === 'en' ? 'en-US' : i18n.locale)
