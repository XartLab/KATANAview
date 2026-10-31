// SPDX-License-Identifier: AGPL-3.0-only
import { catalogs } from './i18n'
import { createUserLocales } from './user-locales'
import { openIdbLocaleStore } from './user-locale-store'

// 应用里唯一的一份：用户新建的语言存在 IndexedDB，登记进全局目录。
export const userLocales = createUserLocales(catalogs, openIdbLocaleStore())
