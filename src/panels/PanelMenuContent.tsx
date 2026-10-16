import { Menu } from '@base-ui/react/menu'
import { Pin } from 'lucide-react'
import { hotkeyKeys } from '../hotkeys/match'
import { Keys } from '../ui/Keys'
import type { PanelKind } from './catalog'
import { PanelIcon } from './PanelIcon'
import { panelHotkeyId, panelMenuColumns, type PanelMenuGroup } from './panel-menu'

/**
 * 「面板」菜单的内容：照 OpenMarket 面板菜单（tb-panels，2026-10-17 实测）分两列、按用途分组，一行一个面板：图标、名称、快捷键，
 * 行尾图钉钉到顶栏（只在传了 pinned / onPin 的入口有）。顶栏「面板」按钮、「+ › 新面板」、空格子「选择一个面板」、右键「替换面板」共用。
 * 放在 className 里带 kc-panel-pop 的 Menu 弹层里。
 */
export function PanelMenuContent({
  groups,
  onPick,
  pinned,
  onPin,
}: {
  groups: readonly PanelMenuGroup[]
  onPick: (kind: PanelKind) => void
  pinned?: readonly PanelKind[]
  onPin?: (kind: PanelKind) => void
}) {
  return (
    <div className="kc-panel-menu">
      {panelMenuColumns(groups).map((column, index) => (
        <div className="kc-panel-menu-col" key={index}>
          {column.map((group) => (
            <Menu.Group className="kc-panel-menu-group" key={group.name}>
              <Menu.GroupLabel className="k-pop-group">{group.name}</Menu.GroupLabel>
              {group.items.map((item) => {
                const isPinned = pinned?.includes(item.kind) ?? false
                const hotkeyId = panelHotkeyId(item.kind)
                const keys = hotkeyId ? hotkeyKeys(hotkeyId) : undefined
                return (
                  <div className="kc-panel-menu-row" key={item.kind}>
                    <Menu.Item className="k-pop-item" onClick={() => onPick(item.kind)}>
                      <span className="k-pop-label">
                        <PanelIcon kind={item.kind} />
                        {item.name}
                      </span>
                      {keys && <Keys combo={keys} />}
                    </Menu.Item>
                    {onPin && (
                      <Menu.CheckboxItem
                        className="kc-pin-item"
                        checked={isPinned}
                        onCheckedChange={() => onPin(item.kind)}
                        closeOnClick={false}
                        aria-label={`${isPinned ? '取消固定' : '固定到顶栏'}：${item.name}`}
                        title={isPinned ? '取消固定' : '固定到顶栏'}
                      >
                        <Pin />
                      </Menu.CheckboxItem>
                    )}
                  </div>
                )
              })}
            </Menu.Group>
          ))}
        </div>
      ))}
    </div>
  )
}
