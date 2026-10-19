import { Menu } from '@base-ui/react/menu'
import { useState, type ChangeEvent } from 'react'
import { log } from '../logging/log'
import type { ShellDialog } from '../panels/kit/types'
import {
  decodeWorkspaceState,
  MAX_WORKSPACES,
  serializeWorkspaceState,
  type ConsoleWorkspace,
  type WorkspaceState,
} from '../workspace/model'
import type { ConsoleController } from '../workspace/store'
import { isBuilt } from '../panels/registry'
import { Button } from '../ui/Button'
import { ConsoleDialog } from '../ui/ConsoleDialog'
import { Led, LINK_GROUPS } from '../ui/Led'

// 训练场 demo（#395，决策记录 0009 的例外）：一个独立的静态页（public/training/），在同一个窗口里打开，页内「返回工作台」跳回来。
// 不是新窗口：桌面外壳的新窗口只放行同源的 window.open，而同窗口跳转在 will-navigate 里本来就放行（同一个来源）。
// 相对当前页解析，网页版（任意子路径）与桌面版（katana://app/）都对得上。
const TRAINING_PAGE = 'training/quickread.html'
const openTraining = () => window.location.assign(new URL(TRAINING_PAGE, window.location.href))

// 「菜单」照 ATAS X：连接 · 工作区 › 工作区管理 · 学习 › 训练场 · 帮助 › 日志（ATAS X 8.0.15 Menu › Help › Logs，2026-10-11 实测，#232；
// 我们没有浮动窗口，「日志」在当前格子里开成普通面板，#235）。工作区管理五个按钮：导入 · 导出 · 添加 · 加载 · 保存。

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
  const [selectedId, setSelectedId] = useState(workspaceId)
  const [message, setMessage] = useState('')
  const selected = workspaces.find((item) => item.id === selectedId) ?? workspaces[0]

  const exportWorkspace = () => {
    if (!selected) return
    const snapshot: WorkspaceState = { version: 1, activeWorkspaceId: selected.id, workspaces: [selected] }
    try {
      const url = URL.createObjectURL(new Blob([serializeWorkspaceState(snapshot)], { type: 'application/json' }))
      const link = document.createElement('a')
      link.href = url
      link.download = `${selected.name.replace(/[^\p{L}\p{N}_-]/gu, '_') || 'workspace'}.json`
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      setMessage(`已导出 ${selected.name}`)
      log.info('workspace', `导出工作区：${selected.name}`)
    } catch {
      setMessage('当前环境不允许下载文件')
      log.error('workspace', `导出工作区失败：${selected.name}，当前环境不允许下载文件`)
    }
  }
  const importFromFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const imported = decodeWorkspaceState(await file.text())
    const source =
      imported?.workspaces.find((item) => item.id === imported.activeWorkspaceId) ?? imported?.workspaces[0]
    const id = source ? controller.importWorkspaceTab(`ws-${crypto.randomUUID()}`, source) : null
    if (!id) {
      log.warn('workspace', `导入工作区失败：${file.name} 无法读取，或已达到 ${MAX_WORKSPACES} 个工作区上限`)
      setMessage(`文件无法读取，或已达到 ${MAX_WORKSPACES} 个工作区上限。原工作区未改动。`)
      return
    }
    setSelectedId(id)
    setMessage(`已导入 ${source!.name}`)
    onLoad(id)
  }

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
                          setSelectedId(workspaceId)
                          setMessage('')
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

      <ConsoleDialog
        open={managerOpen}
        onOpenChange={setManagerOpen}
        title="工作区"
        meta={`${workspaces.length} / ${MAX_WORKSPACES}`}
        description="管理本机工作区，导入或导出当前选择的工作区。"
        width={640}
        led={archiveStatus === 'invalid' ? 'warn' : 'off'}
        footer={
          <>
            {message && (
              <span className="kc-manager-message" role="status">
                {message}
              </span>
            )}
            <span className="k-spacer" />
            <label className="k-btn kc-file-button">
              导入…
              <input
                type="file"
                accept="application/json,.json"
                onChange={(event) => {
                  void importFromFile(event)
                }}
              />
            </label>
            <Button onClick={exportWorkspace} disabled={!selected}>
              导出…
            </Button>
            <Button
              onClick={() => {
                const id = onCreate()
                if (id) setSelectedId(id)
              }}
              disabled={workspaces.length >= MAX_WORKSPACES}
            >
              添加
            </Button>
            <Button
              onClick={() => {
                if (selected) {
                  onLoad(selected.id)
                  setManagerOpen(false)
                }
              }}
              disabled={!selected}
            >
              加载
            </Button>
            {archiveStatus === 'invalid' ? (
              <Button variant="danger" onClick={controller.resetArchive}>
                重置存档
              </Button>
            ) : (
              <Button
                variant="primary"
                onClick={() => setMessage(controller.saveArchive() ? '已保存到本机' : '保存失败：本机存储不可用')}
              >
                保存
              </Button>
            )}
          </>
        }
      >
        <div className="kc-manager-table" role="grid" aria-label="本机工作区">
          <div className="kc-manager-row is-head" role="row">
            <span role="columnheader">名称</span>
            <span role="columnheader">面板</span>
            <span role="columnheader">组</span>
            <span role="columnheader">最近</span>
            <span role="columnheader">状态</span>
          </div>
          {workspaces.map((item) => {
            const widgets = item.layout.panes.flatMap((pane) => pane.widgets)
            const used = new Set(widgets.map((widget) => widget.group))
            const groups = LINK_GROUPS.filter((group) => used.has(group))
            const unbuilt = widgets.filter((widget) => !isBuilt(widget.kind)).length
            return (
              <div
                key={item.id}
                role="row"
                tabIndex={0}
                aria-selected={selected?.id === item.id}
                className="kc-manager-row"
                onClick={() => setSelectedId(item.id)}
                onDoubleClick={() => {
                  onLoad(item.id)
                  setManagerOpen(false)
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    onLoad(item.id)
                    setManagerOpen(false)
                  }
                }}
              >
                <span role="gridcell">{item.name}</span>
                <span role="gridcell">
                  {widgets.length} · {item.layout.panes.length} 格
                </span>
                <span role="gridcell">{groups.length ? groups.join(' ') : '—'}</span>
                <span role="gridcell">{item.openedAt ? relativeTime(item.openedAt) : '—'}</span>
                <span role="gridcell">
                  {unbuilt ? <em className="kc-warn-text">{unbuilt} 个未实装</em> : <Led label="无异常" />}
                </span>
              </div>
            )
          })}
        </div>
      </ConsoleDialog>
    </>
  )
}

function relativeTime(at: number): string {
  const seconds = Math.max(0, Math.round((Date.now() - at) / 1000))
  if (seconds < 60) return '刚才'
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟前`
  const date = new Date(at)
  const today = new Date()
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  if (date.toDateString() === today.toDateString()) return time
  return `${date.getMonth() + 1}-${String(date.getDate()).padStart(2, '0')} ${time}`
}
