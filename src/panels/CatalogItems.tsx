// SPDX-License-Identifier: AGPL-3.0-only
import { MenuItemHint, MenuItemLabel, useMenuParts } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { inputClass } from '../ui/TextInput'
import { Pin } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { Settings } from './kit/types'
import { type CatalogEntry, type PanelKind } from './catalog'
import { catalogSettings } from './catalog-settings'
import { isBuilt } from './registry'

/**
 * 新面板目录 → 一张平铺的、带搜索的列表（#1832）。「+ → 新面板」、空格子「选择一个面板」、右键「替换面板」共用，所以最多两层菜单。
 * 顶上一个搜索框（打字过滤，↓ 进列表，Enter 选中第一项），分组用小标题，过滤到整组都没有时标题也收起，列表超高由弹层滚动。
 * 过滤自己做（名字里含关键字，不分大小写）：Radix 菜单没有内建的搜索框，它的「按字母跳项」会抢走输入框里的按键，所以按键在这里截住。
 * 搜索框的占位与「没有匹配」的文案照 TradingView 指标对话框的搜索（占位 Search、无结果 No results，2026-11-13 凭记忆，待核对）。
 */
export function CatalogItems({
  entries,
  onPick,
  pinned,
  onPin,
  label,
}: {
  entries: readonly CatalogEntry[]
  /** 菜单的名字。搜索框不是菜单项，放进 role=menu 里 axe 报 aria-required-children（critical），所以外面那层弹层容器调用方设成 role="presentation"，
   * role=menu 落在下面的列表上，名字也挂在它上面；搜索框与列表并列。 */
  label: string
  /** 选中一项：面板种类，和（内置分析工具入口才有的）初始设置。 */
  onPick: (kind: PanelKind, settings?: Settings) => void
  pinned?: readonly PanelKind[]
  onPin?: (kind: PanelKind) => void
}) {
  const { t } = useLingui()
  const Menu = useMenuParts()
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  // 弹层挂载后 Radix 会把焦点给菜单本身，晚一帧把焦点给搜索框，用户一打开就能打字。
  useEffect(() => {
    const id = requestAnimationFrame(() => input.current?.focus({ preventScroll: true }))
    return () => cancelAnimationFrame(id)
  }, [])
  const needle = query.trim().toLowerCase()
  const visible = useMemo(() => filterCatalog(entries, needle), [entries, needle])
  const row = (entry: Extract<CatalogEntry, { type: 'item' }>): ReactNode => {
    const { item } = entry
    const isPinned = pinned?.includes(item.kind) ?? false
    const pinTip = isPinned
      ? t({ message: '取消固定', context: 'tooltip' })
      : t({ message: '固定到工具栏', context: 'tooltip' })
    return (
      <div className="kc-tool-menu-row" key={item.tool ? `${item.kind}:${item.tool}` : item.kind}>
        <Menu.Item onSelect={() => onPick(item.kind, catalogSettings(item))}>
          <MenuItemLabel>{item.name}</MenuItemLabel>
          {!isBuilt(item.kind) && <MenuItemHint>{t`未实装`}</MenuItemHint>}
          {item.pack && (
            <MenuItemHint>{item.pack.builtin ? t`内置` : `${item.pack.id} ${item.pack.version ?? ''}`}</MenuItemHint>
          )}
        </Menu.Item>
        {onPin && !item.tool && (
          <Menu.CheckboxItem
            bare
            className="kc-pin-item"
            checked={isPinned}
            onCheckedChange={() => onPin(item.kind)}
            onSelect={(event) => event.preventDefault()}
            aria-label={isPinned ? t`取消固定：${item.name}` : t`固定到工具栏：${item.name}`}
            title={pinTip}
          >
            <Pin />
          </Menu.CheckboxItem>
        )}
      </div>
    )
  }
  const render = (rows: readonly CatalogEntry[]): ReactNode[] =>
    rows.map((entry, index) => {
      if (entry.type === 'separator') return <Menu.Separator key={`sep-${index}`} />
      if (entry.type === 'group')
        return (
          <Menu.Group key={entry.name}>
            <Menu.Label>{entry.name}</Menu.Label>
            {render(entry.entries)}
          </Menu.Group>
        )
      return row(entry)
    })
  const items = () => [...(list.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([data-disabled])') ?? [])]
  // 行尾的固定钮不在 ↑ ↓ 的顺序里（main 上的行为，Base UI 的图钉不进方向键顺序）。Radix 的菜单把它当普通菜单项收进来了，
  // 又没有「跳过」的选项（方向键由每个菜单项自己的 onKeyDown 处理，所以在捕获阶段先截住），所以 ↑ ↓ 在这里自己走一遍只含正文项的顺序（到头回绕，同 Radix）；→ 从正文项进它的固定钮，← 回来，Enter / 空格切换。
  const onArrow = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target
    if (!(target instanceof HTMLElement) || target === input.current) return
    const row = target.closest('.kc-tool-menu-row')
    const pin = row?.querySelector<HTMLElement>('.kc-pin-item')
    if (event.key === 'ArrowRight' && pin && target === row?.querySelector('[role="menuitem"]')) {
      event.preventDefault()
      event.stopPropagation()
      pin.focus()
    } else if (event.key === 'ArrowLeft' && target.classList.contains('kc-pin-item')) {
      event.preventDefault()
      event.stopPropagation()
      row?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const rows = items()
      const at = rows.indexOf(target)
      const from = at >= 0 ? at : rows.indexOf(row?.querySelector<HTMLElement>('[role="menuitem"]') as HTMLElement)
      if (from < 0 || rows.length === 0) return
      event.preventDefault()
      event.stopPropagation()
      rows[(from + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length]?.focus()
    }
  }
  return (
    <div
      className="kc-catalog"
      // 焦点落在列表项上（鼠标扫过就会）时再打字：把焦点拉回搜索框，字进输入框，不触发 Radix 的按字母跳项。
      onKeyDownCapture={(event) => {
        if (event.target === input.current) return
        onArrow(event)
        if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
          input.current?.focus({ preventScroll: true })
          event.stopPropagation()
        }
      }}
    >
      <div className="kc-catalog-search">
        <input
          ref={input}
          className={inputClass({ size: 'sm' })}
          placeholder={t`搜索面板`}
          aria-label={t`搜索面板`}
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
        {render(visible)}
      </div>
      {visible.length === 0 && <div className="kc-catalog-empty">{t`没有匹配的面板`}</div>}
    </div>
  )
}

/** 名字里含关键字的项；整组都没有的组、过滤时的分隔线一并收起。 */
function filterCatalog(entries: readonly CatalogEntry[], needle: string): CatalogEntry[] {
  if (!needle) return [...entries]
  const out: CatalogEntry[] = []
  for (const entry of entries) {
    if (entry.type === 'separator') continue
    if (entry.type === 'group') {
      const inner = filterCatalog(entry.entries, needle)
      if (inner.length > 0) out.push({ ...entry, entries: inner })
    } else if (entry.item.name.toLowerCase().includes(needle)) out.push(entry)
  }
  return out
}
