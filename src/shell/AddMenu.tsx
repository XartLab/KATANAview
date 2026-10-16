import { Menu } from '@base-ui/react/menu'
import { Plus } from 'lucide-react'
import type { PanelKind } from '../panels/catalog'
import type { PanelMenuGroup } from '../panels/panel-menu'
import { PanelMenuContent } from '../panels/PanelMenuContent'

/** 顶栏「+」照 ATAS X：新面板 › 面板菜单 · 新标签 · 新窗口。面板菜单行尾的图钉可固定到顶栏。 */
export function AddMenu({
  groups,
  canCreate,
  pinned,
  onWidget,
  onPin,
  onCreate,
  onNewWindow,
}: {
  groups: readonly PanelMenuGroup[]
  canCreate: boolean
  pinned: readonly PanelKind[]
  onWidget: (kind: PanelKind) => void
  onPin: (kind: PanelKind) => void
  onCreate: () => void
  onNewWindow: () => void
}) {
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger className="kc-tab-add" aria-label="新建" title="新建">
        <Plus />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="bottom" align="start" sideOffset={2} className="kc-menu-positioner">
          <Menu.Popup className="k-pop" aria-label="新建">
            <Menu.SubmenuRoot>
              <Menu.SubmenuTrigger className="k-pop-item">
                新面板<span aria-hidden="true">›</span>
              </Menu.SubmenuTrigger>
              <Menu.Portal>
                <Menu.Positioner side="right" align="start" sideOffset={2} className="kc-menu-positioner">
                  <Menu.Popup className="k-pop kc-panel-pop" aria-label="新面板">
                    <PanelMenuContent groups={groups} onPick={onWidget} pinned={pinned} onPin={onPin} />
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.SubmenuRoot>
            <Menu.Item className="k-pop-item" onClick={onCreate} disabled={!canCreate}>
              新标签
            </Menu.Item>
            <Menu.Item className="k-pop-item" onClick={onNewWindow}>
              新窗口
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
