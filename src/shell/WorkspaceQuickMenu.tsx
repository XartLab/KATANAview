// SPDX-License-Identifier: AGPL-3.0-only
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  MenuItemLabel,
} from '@katanaview/ui'
import { useLingui } from '@lingui/react/macro'
import { useWorkspaceName } from '../panels/kit/use-workspace-name'
import type { ConsoleWorkspace } from '../workspace/model'

/** 「最近」最多列几个（#726 实现决定：5 个）。 */
export const MAX_QUICK_RECENTS = 5

/** 最近打开的工作区：不含正在看的这个，最新的在前，最多 MAX_QUICK_RECENTS 个。 */
export function recentWorkspaces(workspaces: readonly ConsoleWorkspace[], activeId: string): ConsoleWorkspace[] {
  return workspaces
    .filter((item) => item.id !== activeId)
    .sort((a, b) => (b.openedAt ?? 0) - (a.openedAt ?? 0))
    .slice(0, MAX_QUICK_RECENTS)
}

/**
 * 「.」快捷菜单（#726）：开在标签栏「+」的位置，新工作区 · 最近 · 收藏 · 工作区管理…。
 * 照 OpenMarket 的工作区快捷菜单（openmarket.xyz/learn/charting/workspaces-and-widgets，2026-11-14 读），键换成 `.`：
 * 它的 Shift+T 在我们这里是「图型：空心蜡烛」，跟 TradingView 一致，不让。
 * 菜单由键盘打开，没有自己的按钮：下面这个零宽的锚只给弹层定位。
 */
export function WorkspaceQuickMenu({
  open,
  onOpenChange,
  workspaces,
  workspaceId,
  canCreate,
  onCreate,
  onLoad,
  onManage,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  workspaces: readonly ConsoleWorkspace[]
  workspaceId: string
  canCreate: boolean
  onCreate: () => void
  onLoad: (id: string) => void
  onManage: () => void
}) {
  const { t } = useLingui()
  const nameOf = useWorkspaceName()
  const recents = recentWorkspaces(workspaces, workspaceId)
  const favorites = workspaces.filter((item) => item.favorite)
  return (
    <DropdownMenu modal={false} open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <span className="kc-quick-anchor" tabIndex={-1} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="bottom"
        align="start"
        sideOffset={2}
        className="kc-workspace-quick"
        aria-label={t`工作区快捷菜单`}
      >
        <DropdownMenuItem onSelect={onCreate} disabled={!canCreate}>
          {t`新工作区`}
        </DropdownMenuItem>
        {recents.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t`最近`}</DropdownMenuLabel>
            {recents.map((item) => (
              <DropdownMenuItem key={item.id} onSelect={() => onLoad(item.id)}>
                <MenuItemLabel>{nameOf(item)}</MenuItemLabel>
              </DropdownMenuItem>
            ))}
          </>
        )}
        {favorites.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t`收藏的工作区`}</DropdownMenuLabel>
            {favorites.map((item) => (
              <DropdownMenuItem key={item.id} onSelect={() => onLoad(item.id)}>
                <MenuItemLabel>{nameOf(item)}</MenuItemLabel>
              </DropdownMenuItem>
            ))}
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onManage}>{t`工作区管理…`}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
