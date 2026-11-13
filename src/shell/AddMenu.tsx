// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Menu } from '@base-ui/react/menu'
import { Plus } from 'lucide-react'
import type { CatalogEntry, PanelKind } from '../panels/catalog'
import type { Settings } from '../panels/kit/types'
import { CatalogItems } from '../panels/CatalogItems'
import { SUBMENU_POSITIONER, SUBMENU_TRIGGER } from '../ui/submenu'
import { SubmenuArrow } from '../ui/SubmenuArrow'

/** 顶栏「+」照 ATAS X：新面板 › 目录 · 新标签 · 新窗口。目录项右侧图钉可固定到顶栏。 */
export function AddMenu({
  catalog,
  canCreate,
  pinned,
  onWidget,
  onPin,
  onCreate,
  onNewWindow,
}: {
  catalog: readonly CatalogEntry[]
  canCreate: boolean
  pinned: readonly PanelKind[]
  onWidget: (kind: PanelKind, settings?: Settings) => void
  onPin: (kind: PanelKind) => void
  onCreate: () => void
  onNewWindow: () => void
}) {
  const { t } = useLingui()
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger className="kc-tab-add" aria-label={t`新建`} title={t({ message: '新建', context: 'tooltip' })}>
        <Plus />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="bottom" align="start" sideOffset={2} className="kc-menu-positioner">
          <Menu.Popup className="k-pop" aria-label={t`新建`}>
            <Menu.FilterProvider autoHighlight>
              <Menu.SubmenuRoot>
                <Menu.SubmenuTrigger className="k-pop-item" {...SUBMENU_TRIGGER}>
                  {t`新面板`}
                  <SubmenuArrow />
                </Menu.SubmenuTrigger>
                <Menu.Portal>
                  <Menu.Positioner className="kc-menu-positioner" {...SUBMENU_POSITIONER}>
                    <Menu.Popup className="k-pop" aria-label={t`新面板`}>
                      <CatalogItems entries={catalog} onPick={onWidget} pinned={pinned} onPin={onPin} />
                    </Menu.Popup>
                  </Menu.Positioner>
                </Menu.Portal>
              </Menu.SubmenuRoot>
            </Menu.FilterProvider>
            <Menu.Item className="k-pop-item" onClick={onCreate} disabled={!canCreate}>
              {t`新标签`}
            </Menu.Item>
            <Menu.Item className="k-pop-item" onClick={onNewWindow}>
              {t`新窗口`}
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
