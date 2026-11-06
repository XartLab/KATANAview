import { Menu } from '@base-ui/react/menu'
import type { ReactNode } from 'react'
import { MenuEntries, type MenuEntry } from '../../ui/MenuEntries'

/** 一个按钮 + 下拉菜单（时间框架、比例、交易会话……）。按钮与位置层用面板工具条的样式。 */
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
