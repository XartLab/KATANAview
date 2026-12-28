// SPDX-License-Identifier: AGPL-3.0-only
import type { I18n } from '@lingui/core'
import { msg } from '@lingui/core/macro'

// 快讯与公告来源的编号（cn.news 的 sources、cn.keyNews 的 news:… / announcements:…）对应的名字：大盘直播和重点资讯共用一份。

const NAMES: Readonly<Record<string, ReturnType<typeof msg>>> = {
  jin10: msg`金十`,
  cls: msg`财联社`,
  eastmoney: msg`东方财富`,
  cninfo: msg`巨潮资讯`,
  sim: msg`模拟`,
}

/** 来源的名字；没登记的照写编号。 */
export const newsSourceName = (i18n: I18n, id: string): string => (NAMES[id] ? i18n._(NAMES[id]) : id)

/** 「jin10,cls」→ 各家的名字。 */
export const newsSourceNames = (i18n: I18n, ids: unknown): string[] =>
  typeof ids === 'string'
    ? ids
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean)
        .map((id) => newsSourceName(i18n, id))
    : []

/** 快讯表的 source.incomplete 里写的没取到的几家（「Market news unavailable (cls): …」，见服务的 ashare/news.ts）→ 名字。 */
export const missingNewsNames = (i18n: I18n, incomplete: unknown): string[] =>
  typeof incomplete === 'string'
    ? [...incomplete.matchAll(/Market news unavailable \(([\w-]+)\)/g)].map((match) => newsSourceName(i18n, match[1]))
    : []
