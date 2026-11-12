// SPDX-License-Identifier: AGPL-3.0-only
import { Menu } from '@base-ui/react/menu'
import { useLingui } from '@lingui/react/macro'
import { useState, useSyncExternalStore } from 'react'
import type { ActionResult, ShellDialog } from '../panels/kit/types'
import type { ConsoleWorkspace } from '../workspace/model'
import type { LayoutPresetId } from '../workspace/split-tree'
import type { ConsoleController } from '../workspace/store'
import { CHANGELOG_URL, NEW_ISSUE_URL } from './app-info'
import { BrandMark } from './BrandMark'
import { ExternalMenuItem } from './ExternalMenuItem'
import { LayoutMenu } from './LayoutMenu'
import { MenuVersionInfo } from './MenuVersionInfo'
import { MyStuffDialog } from './MyStuffDialog'
import { SETTINGS_PAGES } from './settings-pages'
import { WorkspaceManagerDialog } from './WorkspaceManagerDialog'
import { WorkspaceMenu } from './WorkspaceMenu'
import { SUBMENU_POSITION } from '../ui/menu-geometry'

// 训练场 demo（#395，决策记录 0009 的例外）：一个独立的静态页（public/training/），在同一个窗口里打开，页内「返回工作台」跳回来。
// 不是新窗口：桌面外壳的新窗口只放行同源的 window.open，而同窗口跳转在 will-navigate 里本来就放行（同一个来源）。
// 相对当前页解析，网页版（任意子路径）与桌面版（katana://app/）都对得上。
const TRAINING_PAGE = 'training/quickread.html'
const openTraining = () => window.location.assign(new URL(TRAINING_PAGE, window.location.href))

// 「菜单」照 ATAS X 8.0.15 的主菜单顺序（2026-10-19 实测，#397；Help › Logs 是 2026-10-11 实测，#232）：
//   连接 · 工作区 › · 布局 › · 我的（#724，KATANA 自有：做过的脚本、模板、工作区）· 学习 › · 版本信息块（ATAS 的位置是账号信息块）· 告警 · 设置 › · 帮助 › · 关于。
// 「布局 ›」原先是顶栏上的一颗 ⊞ 按钮，跟看板工具条上「编辑布局」的 ⊞ 长得一样，用户 2026-11-12 定只留一个：挪进菜单，跟在工作区后面。
// 没有内容的项不放入口（#155）：ATAS 的 Language（#382 没做完）、Settings 里的快捷键 / 时区 / 通用设置（还没有）先不放。
// 我们没有浮动窗口，「告警」「日志」都在当前格子里开成普通面板（#235）。

export function MainMenu({
  controller,
  workspaceId,
  workspaces,
  archiveStatus,
  onCreate,
  onLoad,
  onRemoveWorkspace,
  onOpenInNewWindow,
  openDialog,
  onOpenPanel,
  onOpenHelp,
  onLayout,
}: {
  controller: ConsoleController
  workspaceId: string
  workspaces: readonly ConsoleWorkspace[]
  archiveStatus: 'saved' | 'unsaved' | 'invalid'
  onCreate: () => string | null
  onLoad: (id: string) => void
  /** 删掉一个工作区（跟标签栏的关闭同一个）：删不成的结果里写原因；删正在看的那个时先切走再删。「我的」里删工作区用。 */
  onRemoveWorkspace: (id: string) => Promise<ActionResult>
  onOpenInNewWindow: (id: string) => void
  openDialog: (dialog: ShellDialog) => void
  /** 在当前格子里开一个面板（告警、日志）。 */
  onOpenPanel: (kind: 'alerts' | 'logs') => void
  /** 在应用里打开帮助文档（地址写法见 panels/help/help-address.ts）：快速上手、帮助文档。 */
  onOpenHelp: (address: string) => void
  /** 把当前工作区按预设分格（布局 ›）。 */
  onLayout: (preset: LayoutPresetId) => void
}) {
  const elsewhere = useSyncExternalStore(controller.locks.subscribe, controller.locks.elsewhere)
  const [managerOpen, setManagerOpen] = useState(false)
  const [managerSession, setManagerSession] = useState(0)
  const [mineOpen, setMineOpen] = useState(false)
  const [mineSession, setMineSession] = useState(0)
  const { t, i18n } = useLingui()
  return (
    <>
      <Menu.Root modal={false}>
        <Menu.Trigger
          className="kc-menu-trigger"
          aria-label={archiveStatus === 'invalid' ? t`打开菜单，存档需恢复` : t`打开菜单`}
          title={t({ message: '菜单', context: 'tooltip' })}
        >
          <BrandMark />
          <span className="kc-brand-word" aria-hidden="true">
            KATANA
          </span>
          {archiveStatus === 'invalid' && <span className="kc-menu-alert-dot" aria-hidden="true" />}
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner side="bottom" align="start" sideOffset={2} className="kc-menu-positioner">
            <Menu.Popup className="k-pop kc-main-menu" aria-label={t`主菜单`}>
              <Menu.Item className="k-pop-item" onClick={() => openDialog({ type: 'connections' })}>
                {t`连接`}
              </Menu.Item>
              <WorkspaceMenu
                workspaces={workspaces}
                workspaceId={workspaceId}
                elsewhere={elsewhere}
                onRefresh={() => void controller.locks.refresh()}
                onLoad={onLoad}
                onOpenInNewWindow={onOpenInNewWindow}
                onManage={() => {
                  setManagerSession((value) => value + 1)
                  setManagerOpen(true)
                }}
              />
              <LayoutMenu onPick={onLayout} />
              <Menu.Item
                className="k-pop-item"
                onClick={() => {
                  setMineSession((value) => value + 1)
                  setMineOpen(true)
                }}
              >
                {t`我的`}
              </Menu.Item>
              <Menu.SubmenuRoot>
                <Menu.SubmenuTrigger className="k-pop-item">
                  {t`学习`}
                  <span aria-hidden="true">›</span>
                </Menu.SubmenuTrigger>
                <Menu.Portal>
                  <Menu.Positioner className="kc-menu-positioner" {...SUBMENU_POSITION}>
                    <Menu.Popup className="k-pop sub" aria-label={t`学习`}>
                      <Menu.Item className="k-pop-item" onClick={() => onOpenHelp('help:getting-started')}>
                        {t`快速上手`}
                      </Menu.Item>
                      <Menu.Item className="k-pop-item" onClick={openTraining}>
                        {t`训练场 · 看盘快问（demo）`}
                      </Menu.Item>
                    </Menu.Popup>
                  </Menu.Positioner>
                </Menu.Portal>
              </Menu.SubmenuRoot>
              <Menu.Separator className="k-pop-sep" />
              <MenuVersionInfo />
              <Menu.Separator className="k-pop-sep" />
              <Menu.Item className="k-pop-item" onClick={() => onOpenPanel('alerts')}>
                {t`提醒`}
              </Menu.Item>
              <Menu.SubmenuRoot>
                <Menu.SubmenuTrigger className="k-pop-item">
                  {t`设置`}
                  <span aria-hidden="true">›</span>
                </Menu.SubmenuTrigger>
                <Menu.Portal>
                  <Menu.Positioner className="kc-menu-positioner" {...SUBMENU_POSITION}>
                    <Menu.Popup className="k-pop sub" aria-label={t`设置`}>
                      {SETTINGS_PAGES.map((page) => (
                        <Menu.Item
                          key={page.id}
                          className="k-pop-item"
                          onClick={() => openDialog({ type: 'settings', page: page.id })}
                        >
                          {i18n._(page.title)}
                        </Menu.Item>
                      ))}
                    </Menu.Popup>
                  </Menu.Positioner>
                </Menu.Portal>
              </Menu.SubmenuRoot>
              <Menu.SubmenuRoot>
                <Menu.SubmenuTrigger className="k-pop-item">
                  {t`帮助`}
                  <span aria-hidden="true">›</span>
                </Menu.SubmenuTrigger>
                <Menu.Portal>
                  <Menu.Positioner className="kc-menu-positioner" {...SUBMENU_POSITION}>
                    <Menu.Popup className="k-pop sub" aria-label={t`帮助`}>
                      <Menu.Item className="k-pop-item" onClick={() => onOpenPanel('logs')}>
                        {t`日志`}
                      </Menu.Item>
                      <Menu.Item className="k-pop-item" onClick={() => onOpenHelp('help:')}>
                        {t`帮助文档`}
                      </Menu.Item>
                      <ExternalMenuItem href={CHANGELOG_URL}>{t`新功能`}</ExternalMenuItem>
                      <ExternalMenuItem href={NEW_ISSUE_URL}>{t`反馈问题`}</ExternalMenuItem>
                    </Menu.Popup>
                  </Menu.Positioner>
                </Menu.Portal>
              </Menu.SubmenuRoot>
              <Menu.Item className="k-pop-item" onClick={() => openDialog({ type: 'about' })}>
                {t`关于`}
              </Menu.Item>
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
