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
  const chosen = options.find((option) => option.id === value)
  const groups = [...new Set(options.map((option) => option.group ?? ''))]
  // 行的 value 是「名字 + id」（见下）：按它找回选项，名字按「 · 」拆开（中文名、英文原名各算各的）再排序。
  const byValue = new Map(options.map((option) => [`${option.text} ${option.id}`, option]))
  const rank = (itemValue: string, search: string, keywords?: string[]) => {
    const option = byValue.get(itemValue)
    const names = option ? [option.text, ...option.text.split(' · ')] : [itemValue]
    return rankOption(names, [...(option?.keywords ?? []), ...(keywords ?? [])], search)
  }
  return (
    <Combobox open={open} onOpenChange={setOpen}>
      <ComboboxTrigger className="k-sel" aria-label={label} style={width ? { width } : undefined}>
        <span className="kc-search-select-text">{chosen ? (chosen.selectedText ?? chosen.text) : placeholder}</span>
      </ComboboxTrigger>
      <ComboboxContent className="k-sel-pop" label={label} commandProps={{ filter: rank }}>
        <ComboboxInput placeholder={searchPlaceholder} />
        <ComboboxList>
          <ComboboxEmpty>{empty}</ComboboxEmpty>
          {groups.map((group) => (
            <ComboboxGroup key={group} heading={group || undefined}>
              {options
                .filter((option) => (option.group ?? '') === group)
                .map((option) => (
                  <ComboboxItem
                    key={option.id}
                    // cmdk 按 value 去重与过滤：同名板块（概念、行业各有一个）也要分得开，所以 value 带上 id。
                    value={`${option.text} ${option.id}`}
                    keywords={option.keywords}
                    selected={option.id === value}
                    description={option.description}
                    onSelect={() => {
                      onValue(option.id)
                      setOpen(false)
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
