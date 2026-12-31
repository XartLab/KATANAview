// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { plural } from '@lingui/core/macro'
import { useWorkspaceName } from '../../panels/kit/use-workspace-name'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, SearchField } from '@katana-ui/react'
import { DialogOverlay, raiseInDialog, useDialogOverlay } from '../../ui/DialogOverlay'
import { Star } from 'lucide-react'
import { useId, useState, type ChangeEvent } from 'react'
import { log } from '../../logging/log'
import { liveServices } from '../../workspace/backup/backup-sources'
import { browserStorage } from '../../workspace/backup/import-batches'
import type { Choice } from '../../workspace/backup/import-plan'
import { commitImport, previewImport } from '../../workspace/backup/import-session'
import { identifyFailureText } from '../settings/backup-texts'
import {
  MAX_WORKSPACES,
  serializeWorkspaceState,
  WORKSPACE_VERSION,
  type ConsoleWorkspace,
  type WorkspaceState,
} from '../../workspace/model'
import { usePackBoards } from '../../workspace/templates/pack-boards'
import type { ConsoleController } from '../../workspace/store'
import { isBuilt } from '../../panels/registry'
import { Button, buttonClass } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { Led, LINK_GROUPS } from '../../ui/Led'
import { formatHourMinute, formatMonthDayMinute, sameDay } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'

// 「菜单 › 工作区 › 工作区管理」：五个按钮：导入 · 导出 · 添加 · 加载 · 保存。每次打开由父组件换 key 重新挂载，选中行与提示从头来。
/** 「刚才」、「N 分钟前」或时刻：文字由组件用 t 写（这里不碰语言）。 */
function relativeTime(at: number): { just: true } | { minutes: number } | { text: string } {
  const seconds = Math.max(0, Math.round((Date.now() - at) / 1000))
  if (seconds < 60) return { just: true }
  if (seconds < 3600) return { minutes: Math.floor(seconds / 60) }
  if (sameDay(at, Date.now())) return { text: formatHourMinute(at) }
  return { text: formatMonthDayMinute(at) }
}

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
  const { t } = useLingui()
  const overlay = useDialogOverlay()
  useDisplayZone()
  const nameOf = useWorkspaceName()
  const boards = usePackBoards().filter((board) => board.workspace !== null)
  const ago = (at: number): string => {
    const shown = relativeTime(at)
    if ('just' in shown) return t`刚才`
    if ('minutes' in shown) return t`${shown.minutes} 分钟前`
    return shown.text
  }
  const [selectedId, setSelectedId] = useState(workspaceId)
  const [message, setMessage] = useState('')
  const [query, setQuery] = useState('')
  const tableId = useId()
  // 搜索按名称过滤（不分大小写）；收藏的排前面，其余保持原来的次序（Array.sort 是稳定排序，filter 已经是新数组）。
  const needle = query.trim().toLowerCase()
  const shown = workspaces
    .filter((item) => nameOf(item).toLowerCase().includes(needle))
    .sort((a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)))
  // 选中的行被搜索筛掉时，换成结果里的第一行；没有结果就没有选中，导出与加载置灰。
  const selected = shown.find((item) => item.id === selectedId) ?? shown[0]

  const exportWorkspace = () => {
    if (!selected) return
    const snapshot: WorkspaceState = {
      version: WORKSPACE_VERSION,
      activeWorkspaceId: selected.id,
      workspaces: [selected],
    }
    try {
      const url = URL.createObjectURL(new Blob([serializeWorkspaceState(snapshot)], { type: 'application/json' }))
      const link = document.createElement('a')
      link.href = url
      link.download = `${nameOf(selected).replace(/[^\p{L}\p{N}_-]/gu, '_') || 'workspace'}.json`
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      setMessage(t`已导出 ${nameOf(selected)}`)
      log.info('workspace', `导出工作区：${nameOf(selected)}`)
    } catch {
      setMessage(t`当前环境不允许下载文件`)
      log.error('workspace', `导出工作区失败：${nameOf(selected)}，当前环境不允许下载文件`)
    }
  }
  // 扩展带来的看板模板（#2058）：选一份就按它新建一个工作区，跟导入同一条路（面板换新 id）；每项标出来源。
  const createFromBoard = (workspace: ConsoleWorkspace) => {
    const id = controller.importWorkspaceTab(`ws-${crypto.randomUUID()}`, workspace)
    if (!id) {
      setMessage(t`已达到 ${plural(MAX_WORKSPACES, { other: '# 个工作区' })}上限。原工作区未改动。`)
      return
    }
    setSelectedId(id)
    setMessage(t`已按模板新建 ${workspace.name}`)
    onLoad(id)
  }
  // 导入走导入中心的同一套模型（#2925）：认文件、按名字比同名，同名的「都留」（另起「名字 (2)」），记进导入记录、可以整批撤回。
  const importFromFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const context = { controller, services: liveServices, storage: browserStorage }
    const shown = await previewImport(context, file.name, new Uint8Array(await file.arrayBuffer()))
    if (!shown.ok || shown.preview.kind !== 'workspace') {
      setMessage(shown.ok ? t`不是工作区文件` : identifyFailureText(shown.reason, shown.version))
      return
    }
    const rows = shown.preview.categories.flatMap((category) => category.rows)
    const both = Object.fromEntries(rows.map((row): [string, Choice] => [row.id, 'both']))
    const { batch } = await commitImport(context, shown.preview, both, Date.now())
    const entry = batch.entries[0]
    if (!entry?.ref) {
      const reason = batch.failed[0]?.message ?? t`文件里没有能导入的工作区`
      log.warn('workspace', `导入工作区失败：${file.name}，${reason}`)
      setMessage(reason)
      return
    }
    const { ref, label } = entry
    setSelectedId(ref)
    setMessage(t`已导入 ${label}`)
    onLoad(ref)
  }

  return (
    <ConsoleDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t`工作区`}
      meta={`${workspaces.length} / ${MAX_WORKSPACES}`}
      description={t({ message: '管理本机工作区，导入或导出当前选择的工作区。', context: 'tooltip' })}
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
          <label className={buttonClass({ className: 'kc-file-button' })}>
            {t`导入…`}
            <input
              type="file"
              accept="application/json,.json"
              onChange={(event) => {
                void importFromFile(event)
              }}
            />
          </label>
          {boards.length > 0 && (
            <DropdownMenu modal={false} onOpenChange={overlay.locate}>
              <DropdownMenuTrigger
                ref={overlay.trigger}
                className={buttonClass({})}
                disabled={workspaces.length >= MAX_WORKSPACES}
              >
                {t`从模板新建…`}
              </DropdownMenuTrigger>
              <DialogOverlay dialog={overlay.dialog}>
                <DropdownMenuContent ref={raiseInDialog} side="top" align="end" aria-label={t`看板模板`}>
                  {boards.map((board) => (
                    <DropdownMenuItem key={board.key} onSelect={() => createFromBoard(board.workspace!)}>
                      {board.name} · {board.builtin ? t`内置` : `${board.pack} ${board.version ?? ''}`}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DialogOverlay>
            </DropdownMenu>
          )}
          <Button onClick={exportWorkspace} disabled={!selected}>
            {t`导出…`}
          </Button>
          <Button
            onClick={() => {
              const id = onCreate()
              if (id) setSelectedId(id)
            }}
            disabled={workspaces.length >= MAX_WORKSPACES}
          >
            {t`添加`}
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
            {t`加载`}
          </Button>
          {archiveStatus === 'invalid' ? (
            <Button variant="danger" onClick={controller.resetArchive}>
              {t`重置存档`}
            </Button>
          ) : (
            <Button
              variant="primary"
              onClick={() => setMessage(controller.saveArchive() ? t`已保存到本机` : t`保存失败：本机存储不可用`)}
            >
              {t`保存`}
            </Button>
          )}
        </>
      }
    >
      <div className="kc-manager-search">
        <SearchField
          size="sm"
          label={t`搜索工作区`}
          placeholder={t({ message: '按名称搜索', context: 'tooltip' })}
          labels={{ clear: t`清空搜索` }}
          aria-controls={tableId}
          value={query}
          onValueChange={setQuery}
        />
      </div>
      <div id={tableId} className="kc-manager-table" role="grid" aria-label={t`本机工作区`}>
        <div className="kc-manager-row is-head" role="row">
          <span role="columnheader">{t`名称`}</span>
          <span role="columnheader">{t`面板`}</span>
          <span role="columnheader">{t`组`}</span>
          <span role="columnheader">{t`最近`}</span>
          <span role="columnheader">{t`状态`}</span>
        </div>
        {shown.map((item) => {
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
                if (event.key === 'Enter' && event.target === event.currentTarget) {
                  onLoad(item.id)
                  onOpenChange(false)
                }
              }}
            >
              <span role="gridcell" className="kc-manager-name">
                <button
                  type="button"
                  className={`kc-ss-fav kc-manager-star${item.favorite ? ' is-on' : ''}`}
                  aria-pressed={Boolean(item.favorite)}
                  aria-label={t`收藏${nameOf(item)}`}
                  title={
                    item.favorite
                      ? t({ message: '取消收藏', context: 'tooltip' })
                      : t({ message: '收藏', context: 'tooltip' })
                  }
                  onClick={(event) => {
                    event.stopPropagation()
                    controller.toggleWorkspaceFavorite(item.id)
                  }}
                  onDoubleClick={(event) => event.stopPropagation()}
                >
                  <Star />
                </button>
                {nameOf(item)}
              </span>
              <span role="gridcell">{t`${widgets.length} · ${plural(item.layout.panes.length, { other: '# 格' })}`}</span>
              <span role="gridcell">{groups.length ? groups.join(' ') : '—'}</span>
              <span role="gridcell">{item.openedAt ? ago(item.openedAt) : '—'}</span>
              <span role="gridcell">
                {unbuilt ? (
                  <em className="kc-warn-text">{t`${plural(unbuilt, { other: '# 个未实装' })}`}</em>
                ) : (
                  <Led bare label={t`无异常`} />
                )}
              </span>
            </div>
          )
        })}
      </div>
      {shown.length === 0 && (
        <p className="kc-manager-empty" role="status">
          {t`没有匹配的工作区`}
        </p>
      )}
    </ConsoleDialog>
  )
}
