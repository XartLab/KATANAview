// SPDX-License-Identifier: AGPL-3.0-only
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useRef, useState, useSyncExternalStore } from 'react'
import type { ActionResult, ShellDialog } from '../../panels/kit/types'
import type { ConsoleWorkspace } from '../../workspace/model'
import type { ConsoleController } from '../../workspace/store'
import { Tooltip } from '../../ui/Tooltip'
import { CHANGELOG_URL, NEW_ISSUE_URL } from '../app-info'
import { ExternalMenuItem } from '../connections/ExternalMenuItem'
import { MenuVersionInfo } from '../settings/MenuVersionInfo'
import { MyStuffDialog } from '../workspace/MyStuffDialog'
import { WorkspaceMenu } from './WorkspaceMenu'

// 训练场 demo（#395，决策记录 0009 的例外）：一个独立的静态页（public/training/），在同一个窗口里打开，页内「返回工作台」跳回来。
// 不是新窗口：桌面外壳的新窗口只放行同源的 window.open，而同窗口跳转在 will-navigate 里本来就放行（同一个来源）。
// 相对当前页解析，网页版（任意子路径）与桌面版（katana://app/）都对得上。
const TRAINING_PAGE = 'training/quickread.html'
const openTraining = () => window.location.assign(new URL(TRAINING_PAGE, window.location.href))

// 「菜单」照 ATAS X 8.0.15 的主菜单顺序（2026-10-19 实测，#397；Help › Logs 是 2026-10-11 实测，#232）：
//   连接 · 工作区 › · 我的（#724，KATANA 自有：做过的脚本、模板、工作区）· 版本信息块（ATAS 的位置是账号信息块）· 告警 · 设置 › · 帮助 › · 关于。学习 › 的两项（快速上手、训练场）并进了帮助 ›（#1832：菜单最多两层，1～2 项的二级菜单拆平）。
// 没有内容的项不放入口（#155）：ATAS 的 Language（#382 没做完）、Settings 里的快捷键 / 时区 / 通用设置（还没有）先不放。
// 我们没有浮动窗口，「告警」「日志」都在当前格子里开成普通面板（#235）。

export function MainMenu({
  controller,
  workspaceId,
  workspaces,
  archiveStatus,
  onLoad,
  onManage,
  onOpenTour,
  onOpenSetup,
  onRemoveWorkspace,
  onOpenInNewWindow,
  openDialog,
  dialogOpen,
  onOpenPanel,
  onOpenHelp,
  onResetLayout,
}: {
  controller: ConsoleController
  workspaceId: string
  workspaces: readonly ConsoleWorkspace[]
  archiveStatus: 'saved' | 'unsaved' | 'invalid'
  onLoad: (id: string) => void
  /** 打开「工作区管理」窗口（窗口由外壳挂着，快捷菜单也开它）。 */
  onManage: () => void
  /** 帮助 › 工作区教程（#2290）：再看一遍上手引导，教程由外壳挂着。菜单关完（归还焦点那一步）才调。 */
  onOpenTour: () => void
  /** 帮助 › 初始设置：再走一遍初始化界面。 */
  onOpenSetup: () => void
  /** 删掉一个工作区（跟标签栏的关闭同一个）：删不成的结果里写原因；删正在看的那个时先切走再删。「我的」里删工作区用。 */
  onRemoveWorkspace: (id: string) => Promise<ActionResult>
  onOpenInNewWindow: (id: string) => void
  openDialog: (dialog: ShellDialog) => void
  dialogOpen: boolean
  /** 在当前格子里开一个面板（告警、日志）。 */
  onOpenPanel: (kind: 'alerts' | 'logs') => void
  /** 在应用里打开帮助文档（地址写法见 panels/help/help-address.ts）：快速上手、帮助文档。 */
  onOpenHelp: (address: string) => void
  /** 「工作区 › 恢复默认布局…」：打开确认框（框由外壳挂着，标签的右键菜单也开它，#2278）。 */
  onResetLayout: () => void
}) {
  const layoutHistory = useSelector(controller.store, (current) => current.layoutHistory[workspaceId])
  const elsewhere = useSyncExternalStore(controller.locks.subscribe, controller.locks.elsewhere)
  const [mineOpen, setMineOpen] = useState(false)
  const [mineSession, setMineSession] = useState(0)
  const [menuOpen, setMenuOpen] = useState(false)
  // 帮助 › 工作区教程：教程是不挡操作的浮层（非模态），菜单关上时会把焦点还给主菜单按钮、把刚进卡片的焦点抢走。
  // 点了这一项先记下，等菜单关完、到了它归还焦点那一步，不还，再挂教程，焦点就落在卡片里。
  const tourPending = useRef(false)
  const { t } = useLingui()
  return (
    <>
      <DropdownMenu modal={false} open={menuOpen} onOpenChange={setMenuOpen}>
        <Tooltip label={t({ message: '菜单', context: 'tooltip' })} disabled={menuOpen || dialogOpen}>
          <DropdownMenuTrigger
            className="kc-menu-trigger"
            aria-label={archiveStatus === 'invalid' ? t`打开菜单，存档需恢复` : t`打开菜单`}
          >
            <span className="kc-menu-mark" aria-hidden="true">
              K<span className="kc-menu-slash">/</span>
            </span>
            {archiveStatus === 'invalid' && <span className="kc-menu-alert-dot" aria-hidden="true" />}
          </DropdownMenuTrigger>
        </Tooltip>
        <DropdownMenuContent
          side="bottom"
          align="start"
          sideOffset={2}
          className="kc-main-menu"
          aria-label={t`主菜单`}
          onCloseAutoFocus={(event) => {
            // 焦点已转交给弹窗，不能再激活菜单按钮的提示，否则第一次 Esc 只会关提示。
            if (dialogOpen) event.preventDefault()
            if (!tourPending.current) return
            tourPending.current = false
            event.preventDefault()
            onOpenTour()
          }}
        >
          <DropdownMenuItem onSelect={() => openDialog({ type: 'connections' })}>{t`连接`}</DropdownMenuItem>
          <WorkspaceMenu
            workspaces={workspaces}
            workspaceId={workspaceId}
            elsewhere={elsewhere}
            onRefresh={() => void controller.locks.refresh()}
            onLoad={onLoad}
            onOpenInNewWindow={onOpenInNewWindow}
            onManage={onManage}
            layout={{
              undo: (layoutHistory?.undo ?? 0) > 0,
              redo: (layoutHistory?.redo ?? 0) > 0,
              resetBlocker: controller.resetLayoutBlocker(workspaceId),
            }}
            onUndoLayout={() => controller.undoLayout(workspaceId)}
            onRedoLayout={() => controller.redoLayout(workspaceId)}
            onResetLayout={onResetLayout}
          />
          <DropdownMenuItem
            onSelect={() => {
              setMineSession((value) => value + 1)
              setMineOpen(true)
            }}
          >
            {t`我的`}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <MenuVersionInfo />
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => onOpenPanel('alerts')}>{t`提醒`}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => openDialog({ type: 'settings' })}>{t`设置…`}</DropdownMenuItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>{t`帮助`}</DropdownMenuSubTrigger>
            <DropdownMenuSubContent aria-label={t`帮助`}>
              <DropdownMenuItem onSelect={() => onOpenHelp('help:getting-started')}>{t`快速上手`}</DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => {
                  tourPending.current = true
                }}
              >
                {t`工作区教程`}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onOpenSetup}>{t`初始设置`}</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onOpenHelp('help:')}>{t`帮助文档`}</DropdownMenuItem>
              <DropdownMenuItem onSelect={openTraining}>{t`训练场 · 看盘快问（demo）`}</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onOpenPanel('logs')}>{t`日志`}</DropdownMenuItem>
              <ExternalMenuItem href={CHANGELOG_URL}>{t`新功能`}</ExternalMenuItem>
              <ExternalMenuItem href={NEW_ISSUE_URL}>{t`反馈问题`}</ExternalMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuItem
            onSelect={() => openDialog({ type: 'settings', page: 'about' })}
          >{t`关于`}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <MyStuffDialog
        key={`mine-${mineSession}`}
        open={mineOpen}
        onOpenChange={setMineOpen}
        controller={controller}
        workspaceId={workspaceId}
        onLoad={onLoad}
        onRemoveWorkspace={onRemoveWorkspace}
      />
    </>
  )
}
