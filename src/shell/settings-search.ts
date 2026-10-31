// SPDX-License-Identifier: AGPL-3.0-only
// 设置窗口的搜索：按设置项的标题与说明过滤。多个词用空白隔开，都出现才算命中，不分大小写。
// 搜的是登记表里的文字（settings-pages.ts），不是屏幕上的文字：页面里随状态变的提示（「关着：……」）不参与。

/** 搜索用的已翻译文字：调用方先用当前语言把描述符翻成字符串（见 settingsSearchable）。aliases 是中文源文，英文界面里敲中文也能搜到。 */
export type SearchItem = {
  id: string
  title: string
  description: string
  aliases: readonly string[]
}

export type SettingsSearchable = {
  id: string
  items: readonly SearchItem[]
}

const terms = (query: string): string[] => query.toLowerCase().split(/\s+/).filter(Boolean)

export function matchesSetting(item: SearchItem, query: string): boolean {
  const words = terms(query)
  if (words.length === 0) return true
  const haystack = `${item.title}\n${item.description}\n${item.aliases.join('\n')}`.toLowerCase()
  return words.every((word) => haystack.includes(word))
}

/** 每一页命中的设置项 id；没有命中的页不在结果里。查询为空时每页都是全部项。 */
export function searchPages(pages: readonly SettingsSearchable[], query: string): Map<string, ReadonlySet<string>> {
  const result = new Map<string, ReadonlySet<string>>()
  for (const page of pages) {
    const hits = new Set(page.items.filter((item) => matchesSetting(item, query)).map((item) => item.id))
    if (hits.size > 0) result.set(page.id, hits)
  }
  return result
}
