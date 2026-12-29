// SPDX-License-Identifier: AGPL-3.0-only
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  MenuCheckColumn,
  MenuItemHint,
  MenuItemIcon,
  MenuItemLabel,
  useMenuParts,
} from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useState, type ReactNode } from 'react'
import { Star } from 'lucide-react'
import { Keys } from '../../../ui/Keys'
import { Tooltip } from '../../../ui/Tooltip'
import type { MenuEntry } from '../types'

/** MenuEntry 数据 → 菜单项（@katana-ui/react 的下拉菜单）。工具条下拉、⋮ 溢出菜单共用。 */
export function MenuEntries({ entries }: { entries: readonly MenuEntry[] }) {
  const { t } = useLingui()
  const Menu = useMenuParts()
  return (
    <>
      {entries.map((entry, index) => {
        if (entry.type === 'separator') return <Menu.Separator key={index} />
        // 带收藏星的行：行本身照常画（去掉星再走一遍），右边加一颗星；点星不选这一行、不关菜单。
        if (entry.favorite) {
          const { favorite, ...row } = entry
          return (
            <div key={index} className="kc-menu-row">
              <MenuEntries entries={[row]} />
              <Menu.CheckboxItem
                bare
                className="kc-pin-item"
                checked={favorite.on}
                onSelect={(event) => event.preventDefault()}
                aria-label={favorite.on ? t`取消收藏：${entry.label}` : t`收藏：${entry.label}`}
                onCheckedChange={() => favorite.onToggle()}
              >
                <Star />
              </Menu.CheckboxItem>
            </div>
          )
        }
        if (entry.type === 'submenu') {
          return (
            <Menu.Sub key={index}>
              <Menu.SubTrigger onClick={entry.onSelect}>
                {entry.checked !== undefined && <MenuCheckColumn>{entry.checked ? '✓' : ''}</MenuCheckColumn>}
                <MenuItemLabel>
                  {entry.icon && <MenuItemIcon>{entry.icon}</MenuItemIcon>}
                  {entry.label}
                </MenuItemLabel>
                {entry.keys && <Keys combo={entry.keys} />}
              </Menu.SubTrigger>
              {/* 自带内容的二级（面板目录）：弹层容器不是菜单，role=menu 与名字由内容自己挂（CatalogItems 的 label），搜索框才不落在 menu 的直接子级里 */}
              <Menu.SubContent
                {...(entry.content === undefined ? { 'aria-label': entry.label } : { role: 'presentation' })}
              >
                {entry.content ?? <MenuEntries entries={entry.entries} />}
              </Menu.SubContent>
            </Menu.Sub>
          )
        }
        if (entry.checked !== undefined)
          return (
            <Menu.CheckboxItem
              key={index}
              checked={entry.checked}
              disabled={entry.disabled}
              onSelect={entry.keep ? (event) => event.preventDefault() : undefined}
              onCheckedChange={() => entry.onSelect()}
            >
              <MenuItemLabel>
                {entry.icon && <MenuItemIcon>{entry.icon}</MenuItemIcon>}
                {entry.label}
              </MenuItemLabel>
              {entry.hint && <MenuItemHint>{entry.hint}</MenuItemHint>}
              {entry.keys && <Keys combo={entry.keys} />}
            </Menu.CheckboxItem>
          )
        return (
          <Menu.Item key={index} disabled={entry.disabled} onSelect={entry.onSelect}>
            <MenuItemLabel>
              {entry.icon && <MenuItemIcon>{entry.icon}</MenuItemIcon>}
              {entry.label}
            </MenuItemLabel>
            {entry.hint && <MenuItemHint>{entry.hint}</MenuItemHint>}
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
  content,
  className,
  hint,
}: {
  label: ReactNode
  title: string
  /** 悬停提示写得比按钮名字（title，读屏读它）长时给：联动组的名字是「联动组 A」，提示要讲同组的面板一起换品种。 */
  hint?: string
  entries: readonly MenuEntry[]
  /** 弹层里画别的内容而不是 entries（带搜索的工具菜单）：弹层容器不是菜单（role=presentation），role=menu 与名字由内容自己挂。 */
  content?: ReactNode
  className?: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
      {/* 悬停出提示（#720），菜单开着时不出 */}
      <Tooltip label={hint ?? title} disabled={open}>
        <DropdownMenuTrigger className={`k-tool${className ? ` ${className}` : ''}`} aria-label={title}>
          {label}
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent
        side="bottom"
        align="start"
        sideOffset={2}
        onCloseAutoFocus={(event) => {
          // 退场后的回焦可能晚于下一个菜单打开。抢回焦点会让新菜单判为焦点移出而关闭。
          const menu = document.activeElement?.closest('[role="menu"][data-state="open"]')
          if (menu && menu !== event.target) event.preventDefault()
        }}
        {...(content === undefined ? { 'aria-label': title } : { role: 'presentation' })}
      >
        {content ?? <MenuEntries entries={entries} />}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
