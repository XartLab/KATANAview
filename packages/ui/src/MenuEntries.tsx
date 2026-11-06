import { Menu } from '@base-ui/react/menu'
import { ChevronRight, Star } from 'lucide-react'
import type { ReactNode } from 'react'
import { Keys } from './Keys'

/** 行右边的收藏星（照 TradingView 图型下拉的星）：点星只改收藏，不选这一行、不关菜单。 */
export type MenuFavorite = { on: boolean; onToggle: () => void }

/** 菜单模型：只描述行怎么画、点了做什么，不知道面板、宿主与目录。 */
export type MenuEntry =
  | {
      type: 'item'
      label: string
      /** 行首的小图标（照 TradingView 图型下拉的图标列）。 */
      icon?: ReactNode
      onSelect: () => void
      disabled?: boolean
      checked?: boolean
      hint?: string
      keys?: string
      favorite?: MenuFavorite
    }
  | {
      type: 'submenu'
      label: string
      icon?: ReactNode
      entries: MenuEntry[]
      /** 点这一行本身（不是里面的子项）做的事；子菜单照样打开。 */
      onSelect?: () => void
      checked?: boolean
      keys?: string
      favorite?: MenuFavorite
    }
  | { type: 'separator' }

/** MenuEntry 数据 → Base UI 菜单项。工具条下拉、⋮ 溢出菜单共用。 */
export function MenuEntries({ entries }: { entries: readonly MenuEntry[] }) {
  return (
    <>
      {entries.map((entry, index) => {
        if (entry.type === 'separator') return <Menu.Separator key={index} className="k-pop-sep" />
        // 带收藏星的行：行本身照常画（去掉星再走一遍），右边加一颗星；点星不选这一行、不关菜单。
        if (entry.favorite) {
          const { favorite, ...row } = entry
          return (
            <div key={index} className="kc-menu-row">
              <MenuEntries entries={[row]} />
              <Menu.CheckboxItem
                className="kc-pin-item"
                checked={favorite.on}
                closeOnClick={false}
                aria-label={`${favorite.on ? '取消收藏' : '收藏'}：${entry.label}`}
                onCheckedChange={() => favorite.onToggle()}
              >
                <Star />
              </Menu.CheckboxItem>
            </div>
          )
        }
        if (entry.type === 'submenu')
          return (
            <Menu.SubmenuRoot key={index}>
              <Menu.SubmenuTrigger className="k-pop-item" onClick={entry.onSelect}>
                {entry.checked !== undefined && <span className="k-pop-check">{entry.checked ? '✓' : ''}</span>}
                <span className="k-pop-label">
                  {entry.icon}
                  {entry.label}
                </span>
                {entry.keys && <Keys combo={entry.keys} />}
                <span className="k-pop-more" aria-hidden="true">
                  <ChevronRight />
                </span>
              </Menu.SubmenuTrigger>
              <Menu.Portal>
                <Menu.Positioner className="kc-menu-positioner" side="right" align="start" sideOffset={2}>
                  <Menu.Popup className="k-pop" aria-label={entry.label}>
                    <MenuEntries entries={entry.entries} />
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.SubmenuRoot>
          )
        if (entry.checked !== undefined)
          return (
            <Menu.CheckboxItem
              key={index}
              className="k-pop-item"
              checked={entry.checked}
              closeOnClick
              disabled={entry.disabled}
              onCheckedChange={() => entry.onSelect()}
            >
              <Menu.CheckboxItemIndicator className="k-pop-check" keepMounted>
                {entry.checked ? '✓' : ''}
              </Menu.CheckboxItemIndicator>
              <span className="k-pop-label">
                {entry.icon}
                {entry.label}
              </span>
              {entry.hint && <span className="k-pop-hint">{entry.hint}</span>}
              {entry.keys && <Keys combo={entry.keys} />}
            </Menu.CheckboxItem>
          )
        return (
          <Menu.Item key={index} className="k-pop-item" disabled={entry.disabled} onClick={entry.onSelect}>
            <span className="k-pop-label">
              {entry.icon}
              {entry.label}
            </span>
            {entry.hint && <span className="k-pop-hint">{entry.hint}</span>}
            {entry.keys && <Keys combo={entry.keys} />}
          </Menu.Item>
        )
      })}
    </>
  )
}
