import { Menu } from '@base-ui/react/menu'
import type { ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { Keys } from '../../ui/Keys'
import type { MenuEntry } from './types'

/** MenuEntry 数据 → Base UI 菜单项。工具条下拉、⋮ 溢出菜单共用。 */
export function MenuEntries({ entries }: { entries: readonly MenuEntry[] }) {
  return (
    <>
      {entries.map((entry, index) => {
        if (entry.type === 'separator') return <Menu.Separator key={index} className="k-pop-sep" />
        if (entry.type === 'submenu')
          return (
            <Menu.SubmenuRoot key={index}>
              <Menu.SubmenuTrigger className="k-pop-item">
                <span className="k-pop-label">{entry.label}</span>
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
              <span className="k-pop-label">{entry.label}</span>
              {entry.hint && <span className="k-pop-hint">{entry.hint}</span>}
              {entry.keys && <Keys combo={entry.keys} />}
            </Menu.CheckboxItem>
          )
        return (
          <Menu.Item key={index} className="k-pop-item" disabled={entry.disabled} onClick={entry.onSelect}>
            <span className="k-pop-label">{entry.label}</span>
            {entry.hint && <span className="k-pop-hint">{entry.hint}</span>}
            {entry.keys && <Keys combo={entry.keys} />}
          </Menu.Item>
        )
      })}
    </>
  )
}

/** 一个按钮 + 下拉菜单（时间框架、比例、交易会话……）。 */
export function DropdownTool({
  label,
  title,
  entries,
  className,
}: {
  label: ReactNode
  title: string
  entries: readonly MenuEntry[]
  className?: string
}) {
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger className={`kc-tool${className ? ` ${className}` : ''}`} aria-label={title} title={title}>
        {label}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="kc-menu-positioner" side="bottom" align="start" sideOffset={2}>
          <Menu.Popup className="k-pop" aria-label={title}>
            <MenuEntries entries={entries} />
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
