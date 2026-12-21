// SPDX-License-Identifier: AGPL-3.0-only
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  MenuItemLabel,
} from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { Plus, X } from 'lucide-react'
import type { CatalogEntry, MarketScope, PanelKind } from '../../panels/catalog'
import type { MyWorkspaceTemplate } from '../../panels/kit/host'
import type { Settings } from '../../panels/kit/types'
import { CatalogItems } from '../../panels/CatalogItems'
import { CatalogHostContext, type CatalogHostStore } from '../../panels/catalog-host'
import { splitCells, type CellRect } from '../../workspace/pane/split-tree'
import {
  myTemplateWorkspace,
  specCells,
  templateGroupsFor,
  WORKSPACE_TEMPLATES,
} from '../../workspace/templates/templates'

const THUMB_W = 24
const THUMB_H = 16
const INSET = 1

/** 模板的布局缩略图（#2279）：格子由模板的分割树算出来（同「布局」菜单的预设图标），跟新建出来的布局一个比例。 */
function TemplateThumb({ cells }: { cells: readonly CellRect[] }) {
  const width = THUMB_W - INSET * 2
  const height = THUMB_H - INSET * 2
  return (
    <svg
      className="kc-layout-icon kc-template-thumb"
      viewBox={`0 0 ${THUMB_W} ${THUMB_H}`}
      width={THUMB_W}
      height={THUMB_H}
      aria-hidden="true"
    >
      {cells.map((cell, index) => (
        <rect
          key={index}
          x={INSET + cell.x * width}
          y={INSET + cell.y * height}
          width={cell.width * width}
          height={cell.height * height}
          rx={0.5}
        />
      ))}
    </svg>
  )
}

/** 「我的模板」一组：存档读不出来的不列。放在子菜单里面，菜单打开时才解码。每项右边一个删除钮（悬停或键盘移到这一行时才显出来）。 */
function MyTemplateItems({
  templates,
  onPick,
  onRemove,
}: {
  templates: readonly MyWorkspaceTemplate[]
  onPick: (templateId: string) => void
  onRemove: (templateId: string) => void
}) {
  const { t } = useLingui()
  const rows = templates.flatMap((template) => {
    const workspace = myTemplateWorkspace(template)
    return workspace ? [{ template, cells: splitCells(workspace.layout.tree) }] : []
  })
  if (rows.length === 0) return null
  return (
    <DropdownMenuGroup>
      <DropdownMenuLabel>{t`我的模板`}</DropdownMenuLabel>
      {rows.map(({ template, cells }) => (
        <div className="kc-tool-menu-row kc-template-row" key={template.id}>
          <DropdownMenuItem onSelect={() => onPick(template.id)}>
            <TemplateThumb cells={cells} />
            <MenuItemLabel>{template.name}</MenuItemLabel>
          </DropdownMenuItem>
          <DropdownMenuItem
            bare
            className="kc-pin-item kc-template-remove"
            aria-label={t`删除模板：${template.name}`}
            title={t({ message: '删除模板', context: 'tooltip' })}
            onSelect={(event) => {
              event.preventDefault()
              onRemove(template.id)
            }}
          >
            <X />
          </DropdownMenuItem>
        </div>
      ))}
    </DropdownMenuGroup>
  )
}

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
  onBrowseTemplates,
  market,
  myTemplates,
  onRemoveTemplate,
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
  /** 打开模板库（#2723）：搜索、筛选、收藏全部模板。 */
  onBrowseTemplates: () => void
  /** 当前工作区的市场：对口的模板组排在前面（#2279）。 */
  market: MarketScope
  /** 我的模板（个人偏好里存的），排在最前面。 */
  myTemplates: readonly MyWorkspaceTemplate[]
  onRemoveTemplate: (templateId: string) => void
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
              <CatalogItems
                entries={catalog}
                onPick={onWidget}
                pinned={pinned}
                onPin={onPin}
                label={t`新面板`}
                draggable
              />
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
            {/* 模板按复盘吧的页面分组（盘前、盘中、盘后……，#1801）：分组用标题行隔开、平铺在这一层里（菜单最多两层，#1832）。
                最前面是我的模板，其后跟工作区市场对口的组排前（#2279）；每项左边是布局缩略图。 */}
            <MyTemplateItems templates={myTemplates} onPick={onTemplate} onRemove={onRemoveTemplate} />
            {templateGroupsFor(market).map((group) => {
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
                      <TemplateThumb cells={specCells(template.spec())} />
                      <MenuItemLabel>{template.name()}</MenuItemLabel>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              )
            })}
            {/* 模板库（#2723）：几十份模板按名字翻不好找，这一项打开能搜、能筛、能收藏的库；放在清单最后，
                上面原来的分组清单次序不变（监控、交易排最前，J01 守着），熟手照旧直接点。 */}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onBrowseTemplates}>{t`浏览全部模板…`}</DropdownMenuItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuItem onSelect={onNewWindow}>{t`新窗口`}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
