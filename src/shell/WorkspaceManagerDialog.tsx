// SPDX-License-Identifier: AGPL-3.0-only
import { useWorkspaceName } from '../panels/kit/use-workspace-name'
import { useState, type ChangeEvent } from 'react'
import { log } from '../logging/log'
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
import { formatHourMinute, formatMonthDayMinute, sameDay } from '../time/format'
import { useDisplayZone } from '../time/use-display-zone'

// 「菜单 › 工作区 › 工作区管理」：五个按钮：导入 · 导出 · 添加 · 加载 · 保存。每次打开由父组件换 key 重新挂载，选中行与提示从头来。
export function WorkspaceManagerDialog({
  open,
  onOpenChange,
  controller,
  workspaceId,
  workspaces,
  archiveStatus,
  onCreate,
  onLoad,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  controller: ConsoleController
  workspaceId: string
  workspaces: readonly ConsoleWorkspace[]
  archiveStatus: 'saved' | 'unsaved' | 'invalid'
  onCreate: () => string | null
  onLoad: (id: string) => void
}) {
  useDisplayZone()
  const nameOf = useWorkspaceName()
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
      link.download = `${nameOf(selected).replace(/[^\p{L}\p{N}_-]/gu, '_') || 'workspace'}.json`
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      setMessage(`已导出 ${nameOf(selected)}`)
      log.info('workspace', `导出工作区：${nameOf(selected)}`)
    } catch {
      setMessage('当前环境不允许下载文件')
      log.error('workspace', `导出工作区失败：${nameOf(selected)}，当前环境不允许下载文件`)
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
    setMessage(`已导入 ${nameOf(source!)}`)
    onLoad(id)
  }

  return (
    <ConsoleDialog
      open={open}
      onOpenChange={onOpenChange}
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
                onOpenChange(false)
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
                onOpenChange(false)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  onLoad(item.id)
                  onOpenChange(false)
                }
              }}
            >
              <span role="gridcell">{nameOf(item)}</span>
              <span role="gridcell">
                {widgets.length} · {item.layout.panes.length} 格
              </span>
              <span role="gridcell">{groups.length ? groups.join(' ') : '—'}</span>
              <span role="gridcell">{item.openedAt ? relativeTime(item.openedAt) : '—'}</span>
              <span role="gridcell">
                {unbuilt ? <em className="kc-warn-text">{unbuilt} 个未实装</em> : <Led bare label="无异常" />}
              </span>
            </div>
          )
        })}
      </div>
    </ConsoleDialog>
  )
}

function relativeTime(at: number): string {
  const seconds = Math.max(0, Math.round((Date.now() - at) / 1000))
  if (seconds < 60) return '刚才'
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟前`
  if (sameDay(at, Date.now())) return formatHourMinute(at)
  return formatMonthDayMinute(at)
}
