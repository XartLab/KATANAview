import { Menu } from '@base-ui/react/menu'
import type { ReactNode } from 'react'
import type { MenuEntry } from './types'

/** MenuEntry 数据 → Base UI 菜单项。工具条下拉、⋮ 溢出菜单共用。 */
export function MenuEntries({ entries }: { entries: readonly MenuEntry[] }) {
  return <>{entries.map((entry, index) => {
    if (entry.type === 'separator') return <Menu.Separator key={index} className="kc-menu-separator" />
    if (entry.type === 'submenu') return <Menu.SubmenuRoot key={index}>
      <Menu.SubmenuTrigger className="kc-action-item">{entry.label}<span aria-hidden="true">›</span></Menu.SubmenuTrigger>
      <Menu.Portal><Menu.Positioner className="kc-menu-positioner" side="right" align="start" sideOffset={2}>
        <Menu.Popup className="console-mode kc-action-popup" aria-label={entry.label}><MenuEntries entries={entry.entries} /></Menu.Popup>
      </Menu.Positioner></Menu.Portal>
    </Menu.SubmenuRoot>
    if (entry.checked !== undefined) return <Menu.CheckboxItem key={index} className="kc-action-item kc-check-item" checked={entry.checked} closeOnClick
      disabled={entry.disabled} onCheckedChange={() => entry.onSelect()}>
      <Menu.CheckboxItemIndicator className="kc-check-mark" keepMounted>{entry.checked ? '✓' : ''}</Menu.CheckboxItemIndicator>
      <span className="kc-item-label">{entry.label}</span>{entry.hint && <span className="kc-item-hint">{entry.hint}</span>}
    </Menu.CheckboxItem>
    return <Menu.Item key={index} className="kc-action-item" disabled={entry.disabled} onClick={entry.onSelect}>
      <span className="kc-item-label">{entry.label}</span>{entry.hint && <span className="kc-item-hint">{entry.hint}</span>}
    </Menu.Item>
  })}</>
}

/** 一个按钮 + 下拉菜单（时间框架、比例、交易会话……）。 */
export function DropdownTool({ label, title, entries, className }: { label: ReactNode; title: string; entries: readonly MenuEntry[]; className?: string }) {
  return <Menu.Root modal={false}>
    <Menu.Trigger className={`kc-tool${className ? ` ${className}` : ''}`} aria-label={title} title={title}>{label}</Menu.Trigger>
    <Menu.Portal><Menu.Positioner className="kc-menu-positioner" side="bottom" align="start" sideOffset={2}>
      <Menu.Popup className="console-mode kc-action-popup" aria-label={title}><MenuEntries entries={entries} /></Menu.Popup>
    </Menu.Positioner></Menu.Portal>
  </Menu.Root>
}
