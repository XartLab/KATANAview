// SPDX-License-Identifier: AGPL-3.0-only
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  MenuItemLabel,
} from '@katana-ui/react'
import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { useWorkspaceName } from '../../panels/kit/use-workspace-name'
import type { ConsoleWorkspace } from '../../workspace/model'

/** 「最近」最多列几个（#726 实现决定：5 个）。 */
export const MAX_QUICK_RECENTS = 5

/** 最近打开的工作区：不含正在看的这个，也不含已收藏的（收藏的在自己那一组里），最新的在前，最多 MAX_QUICK_RECENTS 个。 */
export function recentWorkspaces(workspaces: readonly ConsoleWorkspace[], activeId: string): ConsoleWorkspace[] {
  return workspaces
    .filter((item) => item.id !== activeId && !item.favorite)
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
  elsewhere,
  opener,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  workspaces: readonly ConsoleWorkspace[]
  workspaceId: string
  canCreate: boolean
  onCreate: () => void
  onLoad: (id: string) => void
  onManage: () => void
  /** 别的窗口占着的工作区 id（窗口锁，决策记录 0028）。 */
  elsewhere: ReadonlySet<string>
  /** 打开菜单时拿着焦点的控件；菜单收起时焦点还给它（菜单没有自己的按钮，Radix 默认还的零宽锚不能聚焦）。 */
  opener: { readonly current: HTMLElement | null }
}) {
  const { t } = useLingui()
  const nameOf = useWorkspaceName()
  const recents = recentWorkspaces(workspaces, workspaceId)
  const favorites = workspaces.filter((item) => item.favorite && item.id !== workspaceId)
  const [notice, setNotice] = useState('')
  // 别的窗口开着的：标「在其他窗口」，点了不切、菜单不关，底下一行提示说原因（同主菜单的工作区子菜单）。
  const row = (item: ConsoleWorkspace) => {
    const busy = item.id !== workspaceId && elsewhere.has(item.id)
    return (
      <DropdownMenuItem
        key={item.id}
        onSelect={(event) => {
          if (!busy) return onLoad(item.id)
          event.preventDefault()
          setNotice(t`这个工作区已在另一个窗口打开`)
        }}
      >
        <MenuItemLabel>{nameOf(item)}</MenuItemLabel>
        {busy && <small className="kc-workspace-busy">{t`在其他窗口`}</small>}
      </DropdownMenuItem>
    )
  }
  return (
    <DropdownMenu
      modal={false}
      open={open}
      onOpenChange={(next) => {
        if (next) setNotice('')
        onOpenChange(next)
      }}
    >
      <DropdownMenuTrigger asChild>
        <span className="kc-quick-anchor" tabIndex={-1} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="bottom"
        align="start"
        sideOffset={2}
        // 顶栏定位点宽度为零，组件库默认会把它当作已滚出视口而隐藏菜单。
        hideWhenDetached={false}
        className="kc-workspace-quick"
        aria-label={t`工作区快捷菜单`}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (opener.current?.isConnected) opener.current.focus({ preventScroll: true })
        }}
      >
        <DropdownMenuItem onSelect={onCreate} disabled={!canCreate}>
          {t`新工作区`}
        </DropdownMenuItem>
        {recents.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t`最近`}</DropdownMenuLabel>
            {recents.map(row)}
          </>
        )}
        {favorites.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t`收藏的工作区`}</DropdownMenuLabel>
            {favorites.map(row)}
          </>
        )}
        {notice && (
          <p className="kc-workspace-notice" role="status">
            {notice}
          </p>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onManage}>{t`工作区管理…`}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
