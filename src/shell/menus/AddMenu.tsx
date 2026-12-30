// SPDX-License-Identifier: AGPL-3.0-only
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { Plus } from 'lucide-react'
import type { CatalogEntry, PanelKind } from '../../panels/catalog'
import type { Settings } from '../../panels/kit/types'
import { CatalogItems } from '../../panels/CatalogItems'
import { CatalogHostContext, type CatalogHostStore } from '../../panels/catalog-host'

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
  onBrowseTemplates,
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
  /** 打开模板库（#2723）：搜索、筛选、收藏全部模板。 */
  onBrowseTemplates: () => void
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
        {/* 从模板新建（决策记录 0001，#782）：几十份模板排成菜单翻不到头，直接开能搜、带缩略图的模板库（#2723）。 */}
        <DropdownMenuItem onSelect={onBrowseTemplates} disabled={!canCreate}>
          {t`从模板新建…`}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onNewWindow}>{t`新窗口`}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
