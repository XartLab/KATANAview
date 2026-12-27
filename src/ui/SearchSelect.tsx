// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { rankOption } from './search-rank'
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
} from '@katana-ui/react'

// 可搜索的单选下拉：@katana-ui/react 的 Combobox（Popover + cmdk，patterns/combobox.tsx）。触发器跟 Select 一个样（.k-sel 钩子），
// 打开后焦点在搜索框，打字过滤（名字与 keywords），↑↓ 移动、回车选中、选中就收起；Esc 收起、焦点回触发器（都是件自带的）。
// 分组：选项带 group 的按组画，组名由调用方给。文案（占位、没有结果）都由调用方传。

export type SearchOption = {
  id: string
  /** 行上写的字（也是触发器上的字，除非给了 selectedText）。 */
  text: string
  /** 选中后触发器上写的字（行在分组里看得出的信息，收起后要补上，例：板块名加类型）。 */
  selectedText?: string
  /** 行的第二行小字（例：板块代码与类型）。 */
  description?: string
  /** 也能按这些字搜（例：代码）。 */
  keywords?: string[]
  group?: string
}

// cmdk 1.1.1 按内部组 ID 找 DOM 节点，节点上却是组名，跨组排序会失效。
// 先按 cmdk 匹配分和名字档位排好，再按首次出现分组，每组最高分决定组序。
function rankedGroups(options: readonly SearchOption[], search: string) {
  let ordered = options
  if (search) {
    ordered = options
      .map((option) => {
        const value = `${option.text} ${option.id}`.trim()
        const names = [option.text, ...option.text.split(' · ')]
        const keywords = option.keywords?.map((word) => word.trim()) ?? []
        return { option, score: rankOption(names, keywords, search, value) }
      })
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score)
      .map(({ option }) => option)
  }
  const groups = new Map<string, SearchOption[]>()
  for (const option of ordered) {
    const group = option.group ?? ''
    const items = groups.get(group)
    if (items) items.push(option)
    else groups.set(group, [option])
  }
  return groups
}

export function SearchSelect({
  value,
  options,
  onValue,
  label,
  placeholder,
  searchPlaceholder,
  empty,
  width,
}: {
  value: string | null
  options: readonly SearchOption[]
  onValue: (id: string) => void
  /** 触发器、搜索框与列表的读屏名。 */
  label: string
  /** 还没选时触发器上的字。 */
  placeholder: string
  searchPlaceholder: string
  /** 搜不到时列表里写的字。 */
  empty: string
  width?: number
}) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const chosen = options.find((option) => option.id === value)
  const groups = rankedGroups(options, search)
  const changeOpen = (next: boolean) => {
    setOpen(next)
    if (!next) setSearch('')
  }
  return (
    <Combobox open={open} onOpenChange={changeOpen}>
      <ComboboxTrigger className="k-sel" aria-label={label} style={width ? { width } : undefined}>
        <span className="kc-search-select-text">{chosen ? (chosen.selectedText ?? chosen.text) : placeholder}</span>
      </ComboboxTrigger>
      <ComboboxContent className="k-sel-pop" label={label} commandProps={{ shouldFilter: false }}>
        <ComboboxInput placeholder={searchPlaceholder} onValueChange={setSearch} />
        <ComboboxList>
          <ComboboxEmpty>{empty}</ComboboxEmpty>
          {Array.from(groups, ([group, items]) => (
            <ComboboxGroup key={group} heading={group || undefined}>
              {items.map((option) => (
                <ComboboxItem
                  key={option.id}
                  value={`${option.text} ${option.id}`}
                  selected={option.id === value}
                  description={option.description}
                  onSelect={() => {
                    onValue(option.id)
                    changeOpen(false)
                  }}
                >
                  {option.text}
                </ComboboxItem>
              ))}
            </ComboboxGroup>
          ))}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}
