// SPDX-License-Identifier: AGPL-3.0-only
import { Menu } from '@base-ui/react/menu'
import { useLingui } from '@lingui/react/macro'
import { Pin } from 'lucide-react'
import type { Settings } from './kit/types'
import { type CatalogEntry, type PanelKind } from './catalog'
import { catalogSettings } from './catalog-settings'
import { isBuilt } from './registry'
import { SUBMENU_POSITION } from '../ui/menu-geometry'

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
  const { t } = useLingui()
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
                <Menu.Positioner className="kc-menu-positioner" {...SUBMENU_POSITION}>
                  <Menu.Popup className="k-pop sub" aria-label={entry.name}>
                    <CatalogItems entries={entry.entries} onPick={onPick} pinned={pinned} onPin={onPin} />
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.SubmenuRoot>
          )
        const { item } = entry
        const isPinned = pinned?.includes(item.kind) ?? false
        const pinTip = isPinned
          ? t({ message: '取消固定', context: 'tooltip' })
          : t({ message: '固定到工具栏', context: 'tooltip' })
        return (
          <div className="kc-tool-menu-row" key={item.tool ? `${item.kind}:${item.tool}` : item.kind}>
            <Menu.Item className="k-pop-item" onClick={() => onPick(item.kind, catalogSettings(item))}>
              <span className="k-pop-label">{item.name}</span>
              {!isBuilt(item.kind) && <span className="k-pop-hint">{t`未实装`}</span>}
            </Menu.Item>
            {onPin && !item.tool && (
              <Menu.CheckboxItem
                className="kc-pin-item"
                checked={isPinned}
                onCheckedChange={() => onPin(item.kind)}
                closeOnClick={false}
                aria-label={isPinned ? t`取消固定：${item.name}` : t`固定到工具栏：${item.name}`}
                title={pinTip}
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
