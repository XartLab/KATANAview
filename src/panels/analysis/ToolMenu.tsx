// SPDX-License-Identifier: AGPL-3.0-only
import { MenuItemLabel, useMenuParts } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { toolSections, type ToolMarket } from '../../analysis/tool-groups'
import { inputClass } from '../../ui/TextInput'
import { MenuEntries } from '../kit/toolbar/MenuEntries'
import type { MenuEntry } from '../kit/types'

export type ToolRow = { id: string; name: string; checked: boolean; onSelect: () => void }

/**
 * 分析工具的下拉：搜索框 + 按「通用 / A 股 / 海外」分段的内置工具 + 其余项（扩展、我的、复制……）（#2271 第 3 条）。
 * 样式与按键沿用面板目录（CatalogItems，#2280/#2285）：搜索框钉在顶上，↓ 进列表，Enter 选第一项，列表项上直接打字会回到搜索框。
 * A 股语境（当前品种或工作区是 A 股）时 A 股组排在最前，见 analysis/tool-groups.ts。
 * 有搜索词时只列命中的工具：前后的操作项（Agent 的那份、扩展、复制为我的工具……）收起，免得搜「龙虎榜」时下面还拖着一串操作。
 * 外层弹层容器要设 role="presentation"：搜索框不是菜单项，放进 role=menu 里 axe 报 aria-required-children。
 */
export function ToolMenu({
  rows,
  market,
  before,
  after,
  label,
}: {
  rows: readonly ToolRow[]
  market: ToolMarket
  /** 工具分段之前的项（Agent 给的那份）。 */
  before: readonly MenuEntry[]
  /** 工具分段之后的项（扩展、我的、复制为我的工具……）。 */
  after: readonly MenuEntry[]
  label: string
}) {
  const { t } = useLingui()
  const Menu = useMenuParts()
  const ids = useId()
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  // 弹层挂载后 Radix 会把焦点给菜单本身，晚一帧把焦点给搜索框，用户一打开就能打字。
  useEffect(() => {
    const id = requestAnimationFrame(() => input.current?.focus({ preventScroll: true }))
    return () => cancelAnimationFrame(id)
  }, [])
  const byId = useMemo(() => new Map(rows.map((row) => [row.id, row])), [rows])
  const sections = useMemo(() => toolSections(rows, { market, query }), [rows, market, query])
  const searching = query.trim() !== ''
  const items = () => [
    ...(list.current?.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]:not([data-disabled])') ?? []),
  ]
  // 焦点落在列表项上（鼠标扫过就会）时再打字：把焦点拉回搜索框，字进输入框，不触发 Radix 的按字母跳项。
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target === input.current) return
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      input.current?.focus({ preventScroll: true })
      event.stopPropagation()
    }
  }
  return (
    <div className="kc-catalog" onKeyDownCapture={onKey}>
      <div className="kc-catalog-search">
        <input
          ref={input}
          className={inputClass({ size: 'sm' })}
          placeholder={t`搜索工具`}
          aria-label={t`搜索工具`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault()
              items()[0]?.focus()
            } else if (event.key === 'Enter') {
              event.preventDefault()
              items()[0]?.click()
            }
            // 其余按键留在输入框里：不让它冒到菜单，Radix 的按字母跳项会把焦点抢走。
            if (event.key !== 'Escape') event.stopPropagation()
          }}
        />
      </div>
      <div ref={list} role="menu" aria-label={label} aria-orientation="vertical">
        {!searching && before.length > 0 && <MenuEntries entries={before} />}
        {sections.map((section) => {
          const head = `${ids}-${section.group}`
          return (
            <Menu.Group key={section.group} className="kc-catalog-group" aria-labelledby={head}>
              <Menu.Label id={head} className="kc-catalog-head">
                <span>{section.name}</span>
                <span className="kc-catalog-count">{section.items.length}</span>
              </Menu.Label>
              {section.items.map((item) => {
                const row = byId.get(item.id)
                return (
                  <Menu.CheckboxItem
                    key={item.id}
                    checked={row?.checked ?? false}
                    onCheckedChange={() => row?.onSelect()}
                  >
                    <MenuItemLabel>{item.name}</MenuItemLabel>
                  </Menu.CheckboxItem>
                )
              })}
            </Menu.Group>
          )
        })}
        {!searching && after.length > 0 && (
          <>
            <Menu.Separator />
            <MenuEntries entries={after} />
          </>
        )}
      </div>
      {sections.length === 0 && <div className="kc-catalog-empty">{t`没有匹配的工具`}</div>}
    </div>
  )
}
