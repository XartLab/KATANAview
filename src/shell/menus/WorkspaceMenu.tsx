// SPDX-License-Identifier: AGPL-3.0-only
import {
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  MenuItemLabel,
} from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useWorkspaceName } from '../../panels/kit/use-workspace-name'
import { ExternalLink } from 'lucide-react'
import { useState } from 'react'
import type { ConsoleWorkspace } from '../../workspace/model'

/**
 * 「菜单 › 工作区 ›」：直接列出所有工作区，当前的打 ✓，点一下切换；最后一条线下面是「工作区管理…」。
 * 照 ATAS X 的 Workspaces 子菜单（点击即切换，后面是 Workspace management，2026-10-19 实测，#397）。
 * 「在新窗口打开」：每行右端一个只在悬停 / 键盘走到这一行时出现的小图标，跟自选里的收藏星、新小部件里的钉子同一个做法（行 + 紧挨着的第二个菜单项）；
 * 不用修饰键点击（藏着没人知道）。
 * 已在别的窗口打开的工作区（elsewhere，来自窗口锁，决策记录 0028）：行尾标灰字「在其他窗口」，点它不切换、菜单不关，
 * 底下用一行 role=status 的提示说原因（跟工作区管理里的提示同一个做法）；它的「在新窗口打开」置灰，再开一个窗口也拿不到锁。
 */
export function WorkspaceMenu({
  workspaces,
  workspaceId,
  elsewhere,
  onRefresh,
  onLoad,
  onOpenInNewWindow,
  onManage,
  layout,
  onUndoLayout,
  onRedoLayout,
  onResetLayout,
}: {
  workspaces: readonly ConsoleWorkspace[]
  workspaceId: string
  /** 别的窗口占着的工作区 id。 */
  elsewhere: ReadonlySet<string>
  /** 子菜单打开时重新问一遍谁占着哪些（占着的窗口可能刚关）。 */
  onRefresh: () => void
  onLoad: (id: string) => void
  onOpenInNewWindow: (id: string) => void
  onManage: () => void
  /** 当前工作区的布局能不能撤销、重做，「恢复默认布局」不能用的原因（能用是 null，#2278）。 */
  layout: { undo: boolean; redo: boolean; resetBlocker: string | null }
  onUndoLayout: () => void
  onRedoLayout: () => void
  onResetLayout: () => void
}) {
  const nameOf = useWorkspaceName()
  const [notice, setNotice] = useState('')
  const { t } = useLingui()
  return (
    <DropdownMenuSub
      onOpenChange={(open) => {
        setNotice('')
        if (open) onRefresh()
      }}
    >
      <DropdownMenuSubTrigger>{t`工作区`}</DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="kc-workspace-menu" aria-label={t`工作区`}>
        {workspaces.map((item) => {
          const busy = item.id !== workspaceId && elsewhere.has(item.id)
          return (
            <div key={item.id} className="kc-menu-row kc-workspace-row">
              <DropdownMenuCheckboxItem
                checked={item.id === workspaceId}
                onSelect={(event) => busy && event.preventDefault()}
                onCheckedChange={() => (busy ? setNotice(t`这个工作区已在另一个窗口打开`) : onLoad(item.id))}
              >
                <MenuItemLabel>{nameOf(item)}</MenuItemLabel>
                {busy && <small className="kc-workspace-busy">{t`在其他窗口`}</small>}
              </DropdownMenuCheckboxItem>
              <DropdownMenuItem
                bare
                className="kc-pin-item kc-workspace-new-window"
                aria-label={t`在新窗口打开：${nameOf(item)}`}
                title={
                  busy
                    ? t({ message: '已在另一个窗口打开', context: 'tooltip' })
                    : t({ message: '在新窗口打开', context: 'tooltip' })
                }
                disabled={busy}
                onSelect={() => onOpenInNewWindow(item.id)}
              >
                <ExternalLink />
              </DropdownMenuItem>
            </div>
          )
        })}
        {notice && (
          <p className="kc-workspace-notice" role="status">
            {notice}
          </p>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onUndoLayout} disabled={!layout.undo}>
          {t`撤销布局`}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onRedoLayout} disabled={!layout.redo}>
          {t`重做布局`}
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={onResetLayout}
          disabled={layout.resetBlocker !== null}
          title={layout.resetBlocker ?? undefined}
        >
          {t`恢复默认布局…`}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onManage}>{t`工作区管理…`}</DropdownMenuItem>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}
