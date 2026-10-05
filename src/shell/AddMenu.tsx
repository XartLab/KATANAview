import { Menu } from '@base-ui/react/menu'
import { Plus } from 'lucide-react'
import type { CatalogEntry, PanelKind } from '../panels/catalog'
import { CatalogItems } from './CatalogItems'

/** 顶栏「+」照 ATAS X：新小部件 › 目录 · 新标签 · 新窗口。目录项右侧图钉可固定到顶栏。 */
export function AddMenu({ catalog, canCreate, pinned, onWidget, onPin, onCreate, onNewWindow }: {
  catalog: readonly CatalogEntry[]
  canCreate: boolean
  pinned: readonly PanelKind[]
  onWidget: (kind: PanelKind) => void
  onPin: (kind: PanelKind) => void
  onCreate: () => void
  onNewWindow: () => void
}) {
  return <Menu.Root modal={false}>
    <Menu.Trigger className="kc-tab-add" aria-label="新建" title="新建"><Plus /></Menu.Trigger>
    <Menu.Portal><Menu.Positioner side="bottom" align="start" sideOffset={2} className="kc-menu-positioner">
      <Menu.Popup className="console-mode kc-action-popup" aria-label="新建">
        <Menu.SubmenuRoot>
          <Menu.SubmenuTrigger className="kc-action-item">新小部件<span aria-hidden="true">›</span></Menu.SubmenuTrigger>
          <Menu.Portal><Menu.Positioner side="right" align="start" sideOffset={2} className="kc-menu-positioner">
            <Menu.Popup className="console-mode kc-action-popup" aria-label="新小部件">
              <CatalogItems entries={catalog} onPick={onWidget} pinned={pinned} onPin={onPin} />
            </Menu.Popup>
          </Menu.Positioner></Menu.Portal>
        </Menu.SubmenuRoot>
        <Menu.Item className="kc-action-item" onClick={onCreate} disabled={!canCreate}>新标签</Menu.Item>
        <Menu.Item className="kc-action-item" onClick={onNewWindow}>新窗口</Menu.Item>
      </Menu.Popup>
    </Menu.Positioner></Menu.Portal>
  </Menu.Root>
}
