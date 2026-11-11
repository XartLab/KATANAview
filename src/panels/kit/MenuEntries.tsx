// SPDX-License-Identifier: AGPL-3.0-only
import { Menu } from '@base-ui/react/menu'
import { useLingui } from '@lingui/react/macro'
import { useState, type ReactNode } from 'react'
import { ChevronRight, Star } from 'lucide-react'
import { Keys } from '../../ui/Keys'
import { Tooltip } from '../../ui/Tooltip'
import type { MenuEntry } from './types'

/** MenuEntry 数据 → Base UI 菜单项。工具条下拉、⋮ 溢出菜单共用。 */
export function MenuEntries({ entries }: { entries: readonly MenuEntry[] }) {
  const { t } = useLingui()
  return (
    <>
      {entries.map((entry, index) => {
        if (entry.type === 'separator') return <Menu.Separator key={index} className="k-pop-sep" />
        if (entry.type === 'section')
          return (
            <Menu.Group key={index} className="k-pop-section">
              <Menu.GroupLabel className="k-pop-group">{entry.label}</Menu.GroupLabel>
              <MenuEntries entries={entry.entries} />
            </Menu.Group>
          )
        if (entry.type === 'swatches')
          return (
            <Menu.Group key={index} className="k-pop-swatches">
              <Menu.GroupLabel className="k-pop-swatches-label">
                <span>{entry.label}</span>
                {entry.keys && <Keys combo={entry.keys} />}
              </Menu.GroupLabel>
              <div className="k-pop-swatch-row">
                {entry.swatches.map((swatch) => (
                  <Menu.Item
                    key={swatch.label}
                    className={`k-pop-swatch ${swatch.className}${swatch.active ? ' is-active' : ''}`}
                    aria-label={swatch.label}
                    aria-current={swatch.active || undefined}
                    onClick={swatch.onSelect}
                  />
                ))}
              </div>
            </Menu.Group>
          )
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
                aria-label={favorite.on ? t`取消收藏：${entry.label}` : t`收藏：${entry.label}`}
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
              closeOnClick={!entry.keepOpen}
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
  const [open, setOpen] = useState(false)
  return (
    <Menu.Root modal={false} open={open} onOpenChange={setOpen}>
      {/* 悬停出提示（#720），菜单开着时不出 */}
      <Tooltip label={title} disabled={open}>
        <Menu.Trigger className={`kc-tool${className ? ` ${className}` : ''}`} aria-label={title}>
          {label}
        </Menu.Trigger>
      </Tooltip>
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
