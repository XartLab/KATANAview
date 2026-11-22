// SPDX-License-Identifier: AGPL-3.0-only
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { Plus } from 'lucide-react'
import type { CatalogEntry, PanelKind } from '../panels/catalog'
import type { Settings } from '../panels/kit/types'
import { CatalogItems } from '../panels/CatalogItems'
import { CatalogHostContext, type CatalogHostStore } from '../panels/catalog-host'
import { BOARD_GROUPS } from '../analysis/board'
import { WORKSPACE_TEMPLATES } from '../workspace/templates'

/** 顶栏「+」照 ATAS X：新面板 › 目录 · 新标签 · 新窗口。目录项右侧图钉可固定到顶栏。 */
export function AddMenu({
  catalog,
  catalogHost,
  canCreate,
  panelCount,
  pinned,
  onWidget,
  onPin,
  onCreate,
  onTemplate,
  onNewWindow,
}: {
  catalog: readonly CatalogEntry[]
  /** 工作区现状（已开、能不能拖，#2280），由画布写。 */
  catalogHost: CatalogHostStore
  canCreate: boolean
  /** 本工作区现有的面板数，写在「新面板」菜单头。 */
  panelCount: number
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
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        className="kc-tab-add"
        aria-label={t`新建`}
        title={t({ message: '新建', context: 'tooltip' })}
      >
        <Plus />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="bottom" align="start" sideOffset={2} aria-label={t`新建`}>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>{t`新面板`}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent role="presentation">
            <DropdownMenuLabel className="kc-add-menu-head">{t`本工作区 ${panelCount} 个面板`}</DropdownMenuLabel>
            <CatalogHostContext.Provider value={catalogHost}>
              <CatalogItems entries={catalog} onPick={onWidget} pinned={pinned} onPin={onPin} label={t`新面板`} />
            </CatalogHostContext.Provider>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuItem onSelect={onCreate} disabled={!canCreate}>
          {t`新标签`}
        </DropdownMenuItem>
        {/* 从模板新建（决策记录 0001，#782）：模板搭出一个带好分格与面板的新工作区。 */}
        <DropdownMenuSub>
          <DropdownMenuSubTrigger disabled={!canCreate}>{t`从模板新建`}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent aria-label={t`从模板新建`}>
            {/* 模板按复盘吧的页面分组（盘前、盘中、盘后……，#1801）：分组用标题行隔开、平铺在这一层里（菜单最多两层，#1832）。 */}
            {BOARD_GROUPS.map((group) => {
              const templates = WORKSPACE_TEMPLATES.filter((template) => template.group === group.id)
              if (templates.length === 0) return null
              return (
                <DropdownMenuGroup key={group.id}>
                  <DropdownMenuLabel>{group.name()}</DropdownMenuLabel>
                  {templates.map((template) => (
                    <DropdownMenuItem
                      key={template.id}
                      title={template.description()}
                      onSelect={() => onTemplate(template.id)}
                    >
                      {template.name()}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              )
            })}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuItem onSelect={onNewWindow}>{t`新窗口`}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
