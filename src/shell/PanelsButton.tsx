import { Menu } from '@base-ui/react/menu'
import { LayoutGrid } from 'lucide-react'
import type { PanelKind } from '../panels/catalog'
import type { PanelMenuGroup } from '../panels/panel-menu'
import { PanelMenuContent } from '../panels/PanelMenuContent'

/** 顶栏「面板」按钮：直接打开面板菜单（照 OpenMarket 顶栏右上的「面板」按钮）。选一个在当前格子里打开，行尾图钉钉到顶栏。 */
export function PanelsButton({
  groups,
  pinned,
  onPick,
  onPin,
}: {
  groups: readonly PanelMenuGroup[]
  pinned: readonly PanelKind[]
  onPick: (kind: PanelKind) => void
  onPin: (kind: PanelKind) => void
}) {
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger className="kc-panels-button" title="面板菜单：在当前格子里打开一个面板">
        <LayoutGrid aria-hidden="true" />
        面板
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="bottom" align="start" sideOffset={4} className="kc-menu-positioner">
          <Menu.Popup className="k-pop kc-panel-pop" aria-label="面板">
            <PanelMenuContent groups={groups} onPick={onPick} pinned={pinned} onPin={onPin} />
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
