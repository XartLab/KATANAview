// SPDX-License-Identifier: AGPL-3.0-only

/** 面板设置里存的那串 id（逗号隔开）→ 现在开着的脚本：删掉的去掉，正在看的一定在。 */
export function openTabs(stored: unknown, known: readonly string[], selected: string | undefined): string[] {
  const ids = typeof stored === 'string' ? stored.split(',') : []
  const tabs = [...new Set(ids)].filter((id) => known.includes(id))
  return selected && !tabs.includes(selected) ? [...tabs, selected] : tabs
}

/** 关掉一个以后看谁：右边那个，没有就左边那个；关的不是正在看的就不换。 */
export function afterClose(tabs: readonly string[], closing: string, selected: string | undefined) {
  const at = tabs.indexOf(closing)
  const left = tabs.filter((id) => id !== closing)
  return { tabs: left, selected: closing === selected ? (left[at] ?? left[at - 1]) : selected }
}
