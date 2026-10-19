import { Menu } from '@base-ui/react/menu'
import { useState } from 'react'
import type { ShellDialog } from '../panels/kit/types'
import type { ConsoleWorkspace } from '../workspace/model'
import type { ConsoleController } from '../workspace/store'
import { WorkspaceManagerDialog } from './WorkspaceManagerDialog'

// 训练场 demo（#395，决策记录 0009 的例外）：一个独立的静态页（public/training/），在同一个窗口里打开，页内「返回工作台」跳回来。
// 不是新窗口：桌面外壳的新窗口只放行同源的 window.open，而同窗口跳转在 will-navigate 里本来就放行（同一个来源）。
// 相对当前页解析，网页版（任意子路径）与桌面版（katana://app/）都对得上。
const TRAINING_PAGE = 'training/quickread.html'
const openTraining = () => window.location.assign(new URL(TRAINING_PAGE, window.location.href))

// 「菜单」照 ATAS X：连接 · 工作区 › 工作区管理 · 学习 › 训练场 · 帮助 › 日志（ATAS X 8.0.15 Menu › Help › Logs，2026-10-11 实测，#232；
// 我们没有浮动窗口，「日志」在当前格子里开成普通面板，#235）。

export function MainMenu({
  controller,
  workspaceId,
  workspaces,
  archiveStatus,
  onCreate,
  onLoad,
  openDialog,
  onOpenLogs,
}: {
  controller: ConsoleController
  workspaceId: string
  workspaces: readonly ConsoleWorkspace[]
  archiveStatus: 'saved' | 'unsaved' | 'invalid'
  onCreate: () => string | null
  onLoad: (id: string) => void
  openDialog: (dialog: ShellDialog) => void
  onOpenLogs: () => void
}) {
  const [managerOpen, setManagerOpen] = useState(false)
  const [managerSession, setManagerSession] = useState(0)
  return (
    <>
      <Menu.Root modal={false}>
        <Menu.Trigger
          className="kc-menu-trigger"
          aria-label={archiveStatus === 'invalid' ? '打开菜单，存档需恢复' : '打开菜单'}
          title="菜单"
        >
          <span className="kc-menu-mark" aria-hidden="true">
            K/
          </span>
          <span>菜单</span>
          {archiveStatus === 'invalid' && <span className="kc-menu-alert-dot" aria-hidden="true" />}
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner side="bottom" align="start" sideOffset={2} className="kc-menu-positioner">
            <Menu.Popup className="k-pop kc-main-menu" aria-label="主菜单">
              <Menu.Item className="k-pop-item" onClick={() => openDialog({ type: 'connections' })}>
                连接
              </Menu.Item>
              <Menu.Item className="k-pop-item" onClick={() => openDialog({ type: 'sound' })}>
                声音
              </Menu.Item>
              <Menu.SubmenuRoot>
                <Menu.SubmenuTrigger className="k-pop-item">
                  工作区<span aria-hidden="true">›</span>
                </Menu.SubmenuTrigger>
                <Menu.Portal>
                  <Menu.Positioner side="right" align="start" sideOffset={2} className="kc-menu-positioner">
                    <Menu.Popup className="k-pop" aria-label="工作区">
                      <Menu.Item
                        className="k-pop-item"
                        onClick={() => {
                          setManagerSession((value) => value + 1)
                          setManagerOpen(true)
                        }}
                      >
                        工作区管理
                      </Menu.Item>
                    </Menu.Popup>
                  </Menu.Positioner>
                </Menu.Portal>
              </Menu.SubmenuRoot>
              <Menu.SubmenuRoot>
                <Menu.SubmenuTrigger className="k-pop-item">
                  学习<span aria-hidden="true">›</span>
                </Menu.SubmenuTrigger>
                <Menu.Portal>
                  <Menu.Positioner side="right" align="start" sideOffset={2} className="kc-menu-positioner">
                    <Menu.Popup className="k-pop" aria-label="学习">
                      <Menu.Item className="k-pop-item" onClick={openTraining}>
                        训练场 · 看盘快问（demo）
                      </Menu.Item>
                    </Menu.Popup>
                  </Menu.Positioner>
                </Menu.Portal>
              </Menu.SubmenuRoot>
              <Menu.SubmenuRoot>
                <Menu.SubmenuTrigger className="k-pop-item">
                  帮助<span aria-hidden="true">›</span>
                </Menu.SubmenuTrigger>
                <Menu.Portal>
                  <Menu.Positioner side="right" align="start" sideOffset={2} className="kc-menu-positioner">
                    <Menu.Popup className="k-pop" aria-label="帮助">
                      <Menu.Item className="k-pop-item" onClick={onOpenLogs}>
                        日志
                      </Menu.Item>
                    </Menu.Popup>
                  </Menu.Positioner>
                </Menu.Portal>
              </Menu.SubmenuRoot>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>

      <WorkspaceManagerDialog
        key={managerSession}
        open={managerOpen}
        onOpenChange={setManagerOpen}
        controller={controller}
        workspaceId={workspaceId}
        workspaces={workspaces}
        archiveStatus={archiveStatus}
        onCreate={onCreate}
        onLoad={onLoad}
      />
    </>
  )
}
