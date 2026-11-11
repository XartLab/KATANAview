// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Menu } from '@base-ui/react/menu'
import { Plus } from 'lucide-react'
import type { CatalogEntry, PanelKind } from '../panels/catalog'
import type { Settings } from '../panels/kit/types'
import { CatalogItems } from '../panels/CatalogItems'
import { SUBMENU_POSITION } from '../ui/menu-geometry'
import { WORKSPACE_TEMPLATES } from '../workspace/templates'

/** 顶栏「+」照 ATAS X：新面板 › 目录 · 新标签 · 新窗口。目录项右侧图钉可固定到顶栏。 */
export function AddMenu({
  catalog,
  canCreate,
  pinned,
  onWidget,
  onPin,
  onCreate,
  onTemplate,
  onNewWindow,
}: {
  catalog: readonly CatalogEntry[]
  canCreate: boolean
  pinned: readonly PanelKind[]
  onWidget: (kind: PanelKind, settings?: Settings) => void
  onPin: (kind: PanelKind) => void
  onCreate: () => void
  /** 从模板新建一个工作区（templates.ts）。 */
  onTemplate: (templateId: string) => void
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
            <Menu.SubmenuRoot>
              <Menu.SubmenuTrigger className="k-pop-item">
                {t`新面板`}
                <span aria-hidden="true">›</span>
              </Menu.SubmenuTrigger>
              <Menu.Portal>
                <Menu.Positioner className="kc-menu-positioner" {...SUBMENU_POSITION}>
                  <Menu.Popup className="k-pop sub" aria-label={t`新面板`}>
                    <CatalogItems entries={catalog} onPick={onWidget} pinned={pinned} onPin={onPin} />
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.SubmenuRoot>
            <Menu.Item className="k-pop-item" onClick={onCreate} disabled={!canCreate}>
              {t`新标签`}
            </Menu.Item>
            {/* 从模板新建（决策记录 0001，#782）：模板搭出一个带好分格与面板的新工作区。 */}
            <Menu.SubmenuRoot>
              <Menu.SubmenuTrigger className="k-pop-item" disabled={!canCreate}>
                {t`从模板新建`}
                <span aria-hidden="true">›</span>
              </Menu.SubmenuTrigger>
              <Menu.Portal>
                <Menu.Positioner className="kc-menu-positioner" {...SUBMENU_POSITION}>
                  <Menu.Popup className="k-pop sub" aria-label={t`从模板新建`}>
                    {WORKSPACE_TEMPLATES.map((template) => (
                      <Menu.Item
                        key={template.id}
                        className="k-pop-item"
                        title={template.description()}
                        onClick={() => onTemplate(template.id)}
                      >
                        {template.name()}
                      </Menu.Item>
                    ))}
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.SubmenuRoot>
            <Menu.Item className="k-pop-item" onClick={onNewWindow}>
              {t`新窗口`}
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
