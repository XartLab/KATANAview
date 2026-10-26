// SPDX-License-Identifier: AGPL-3.0-only
import { Menu } from '@base-ui/react/menu'
import { Pin } from 'lucide-react'
import type { Settings } from './kit/types'
import type { CatalogEntry, PanelKind } from './catalog'
import { isBuilt } from './registry'

/** 新面板目录 → 菜单项。「+ → 新面板」、空格子「选择一个面板」、右键「替换面板」共用。 */
export function CatalogItems({
  entries,
  onPick,
  pinned,
  onPin,
}: {
  entries: readonly CatalogEntry[]
  /** 选中一项：面板种类，和（内置分析工具入口才有的）初始设置。 */
  onPick: (kind: PanelKind, settings?: Settings) => void
  pinned?: readonly PanelKind[]
  onPin?: (kind: PanelKind) => void
}) {
  return (
    <>
      {entries.map((entry, index) => {
        if (entry.type === 'separator') return <Menu.Separator key={`sep-${index}`} className="k-pop-sep" />
        if (entry.type === 'group')
          return (
            <Menu.SubmenuRoot key={entry.name}>
              <Menu.SubmenuTrigger className="k-pop-item">
                {entry.name}
                <span aria-hidden="true">›</span>
              </Menu.SubmenuTrigger>
              <Menu.Portal>
                <Menu.Positioner className="kc-menu-positioner" side="right" align="start" sideOffset={2}>
                  <Menu.Popup className="k-pop" aria-label={entry.name}>
                    <CatalogItems entries={entry.entries} onPick={onPick} pinned={pinned} onPin={onPin} />
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.SubmenuRoot>
          )
        const { item } = entry
        const isPinned = pinned?.includes(item.kind) ?? false
        return (
          <div className="kc-tool-menu-row" key={item.tool ? `${item.kind}:${item.tool}` : item.kind}>
            <Menu.Item
              className="k-pop-item"
              onClick={() => (item.tool ? onPick(item.kind, { tool: item.tool }) : onPick(item.kind))}
            >
              <span className="k-pop-label">{item.name}</span>
              {!isBuilt(item.kind) && <span className="k-pop-hint">未实装</span>}
            </Menu.Item>
            {onPin && !item.tool && (
              <Menu.CheckboxItem
                className="kc-pin-item"
                checked={isPinned}
                onCheckedChange={() => onPin(item.kind)}
                closeOnClick={false}
                aria-label={`${isPinned ? '取消固定' : '固定到工具栏'}：${item.name}`}
                title={isPinned ? '取消固定' : '固定到工具栏'}
              >
                <Pin />
              </Menu.CheckboxItem>
            )}
          </div>
        )
      })}
    </>
  )
}
