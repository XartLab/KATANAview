import { Menu } from '@base-ui/react/menu'
import { ExternalLink } from 'lucide-react'
import type { ConsoleWorkspace } from '../workspace/model'

/**
 * 「菜单 › 工作区 ›」：直接列出所有工作区，当前的打 ✓，点一下切换；最后一条线下面是「工作区管理…」。
 * 照 ATAS X 的 Workspaces 子菜单（点击即切换，后面是 Workspace management，2026-10-19 实测，#397）。
 * 「在新窗口打开」：每行右端一个只在悬停 / 键盘走到这一行时出现的小图标，跟自选里的收藏星、新小部件里的钉子同一个做法（行 + 紧挨着的第二个菜单项）；
 * 不用修饰键点击（藏着没人知道）。
 */
export function WorkspaceMenu({
  workspaces,
  workspaceId,
  onLoad,
  onOpenInNewWindow,
  onManage,
}: {
  workspaces: readonly ConsoleWorkspace[]
  workspaceId: string
  onLoad: (id: string) => void
  onOpenInNewWindow: (id: string) => void
  onManage: () => void
}) {
  return (
    <Menu.SubmenuRoot>
      <Menu.SubmenuTrigger className="k-pop-item">
        工作区<span aria-hidden="true">›</span>
      </Menu.SubmenuTrigger>
      <Menu.Portal>
        <Menu.Positioner side="right" align="start" sideOffset={2} className="kc-menu-positioner">
          <Menu.Popup className="k-pop kc-workspace-menu" aria-label="工作区">
            {workspaces.map((item) => (
              <div key={item.id} className="kc-menu-row kc-workspace-row">
                <Menu.CheckboxItem
                  className="k-pop-item"
                  checked={item.id === workspaceId}
                  closeOnClick
                  onCheckedChange={() => onLoad(item.id)}
                >
                  <Menu.CheckboxItemIndicator className="k-pop-check" keepMounted>
                    {item.id === workspaceId ? '✓' : ''}
                  </Menu.CheckboxItemIndicator>
                  <span className="k-pop-label">{item.name}</span>
                </Menu.CheckboxItem>
                <Menu.Item
                  className="kc-pin-item kc-workspace-new-window"
                  aria-label={`在新窗口打开：${item.name}`}
                  title="在新窗口打开"
                  onClick={() => onOpenInNewWindow(item.id)}
                >
                  <ExternalLink />
                </Menu.Item>
              </div>
            ))}
            <Menu.Separator className="k-pop-sep" />
            <Menu.Item className="k-pop-item" onClick={onManage}>
              工作区管理…
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.SubmenuRoot>
  )
}
