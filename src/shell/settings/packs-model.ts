// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import type { MessageDescriptor } from '@lingui/core'
import { intlLocale } from '../../i18n/intl-locale'
import type { PackItem, PacksView } from '../../connections/service/packs'

// 「设置 › 扩展」页用的纯函数（#2058）：每个类别叫什么、一个包登记了哪些项。

export const CATEGORY_NAMES: Readonly<Record<string, MessageDescriptor>> = {
  datasets: msg`数据集`,
  tools: msg`分析工具`,
  boards: msg`看板模板`,
  scripts: msg`指标脚本`,
  i18n: msg`语言包`,
  palettes: msg`配色`,
  help: msg`帮助`,
  runners: msg`运行器`,
  widgets: msg`代码部件`,
}

/** 类别的显示次序：用户看得见的先，进程外的后。 */
export const CATEGORY_ORDER = [
  'tools',
  'boards',
  'datasets',
  'scripts',
  'palettes',
  'i18n',
  'help',
  'runners',
  'widgets',
]

export function itemsOfPack(view: PacksView, pack: string): { category: string; items: PackItem[] }[] {
  const known = new Set(CATEGORY_ORDER)
  const categories = [...CATEGORY_ORDER, ...Object.keys(view.items).filter((name) => !known.has(name))]
  return categories.flatMap((category) => {
    const items = (view.items[category] ?? []).filter((item) => item.pack === pack)
    return items.length > 0 ? [{ category, items }] : []
  })
}

/** 项在列表里叫什么：i18n 的项 id 是「语言:文件」，写成语言；别的类别就是 id。 */
export function itemLabel(category: string, item: PackItem): string {
  const data = item.data as Record<string, unknown> | null
  if (category === 'i18n' && data && typeof data.locale === 'string') return data.locale
  if (category === 'palettes' && data && typeof data.name === 'string') return `${data.name}`
  return item.id
}

/** 列表连成一句：按当前语言的习惯（中文顿号，英文逗号）。 */
export const joinList = (list: readonly string[]): string =>
  new Intl.ListFormat(intlLocale(), { style: 'narrow', type: 'conjunction' }).format(list)
