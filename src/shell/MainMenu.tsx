import { Dialog } from '@base-ui/react/dialog'
import { Menu } from '@base-ui/react/menu'
import { useState, type ChangeEvent } from 'react'
import type { ShellDialog } from '../panels/kit/types'
import { decodeWorkspaceState, MAX_WORKSPACES, serializeWorkspaceState, type ConsoleWorkspace, type WorkspaceState } from '../workspace/model'
import type { ConsoleController } from '../workspace/store'

// 「菜单」照 ATAS X：连接 · 工作区 › 工作区管理 · 学习。工作区管理五个按钮：导入 · 导出 · 添加 · 加载 · 保存。

export function MainMenu({ controller, workspaceId, workspaces, archiveStatus, onCreate, onLoad, openDialog }: {
  controller: ConsoleController
  workspaceId: string
  workspaces: readonly ConsoleWorkspace[]
  archiveStatus: 'saved' | 'unsaved' | 'invalid'
  onCreate: () => string | null
  onLoad: (id: string) => void
  openDialog: (dialog: ShellDialog) => void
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
    } catch { setMessage('当前环境不允许下载文件') }
  }
  const importFromFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const imported = decodeWorkspaceState(await file.text())
    const source = imported?.workspaces.find((item) => item.id === imported.activeWorkspaceId) ?? imported?.workspaces[0]
    const id = source ? controller.importWorkspaceTab(`ws-${crypto.randomUUID()}`, source) : null
    if (!id) { setMessage(`文件无法读取，或已达到 ${MAX_WORKSPACES} 个工作区上限。原工作区未改动。`); return }
    setSelectedId(id)
    setMessage(`已导入 ${source!.name}`)
    onLoad(id)
  }

  return <>
    <Menu.Root modal={false}>
      <Menu.Trigger className="kc-menu-trigger" aria-label={archiveStatus === 'invalid' ? '打开菜单，存档需恢复' : '打开菜单'} title="菜单">
        <span className="kc-menu-mark" aria-hidden="true">K/</span><span>菜单</span>
        {archiveStatus === 'invalid' && <span className="kc-menu-alert-dot" aria-hidden="true" />}
      </Menu.Trigger>
      <Menu.Portal><Menu.Positioner side="bottom" align="start" sideOffset={2} className="kc-menu-positioner">
        <Menu.Popup className="console-mode kc-action-popup kc-main-menu" aria-label="主菜单">
          <Menu.Item className="kc-action-item" onClick={() => openDialog({ type: 'connections' })}>连接</Menu.Item>
          <Menu.SubmenuRoot>
            <Menu.SubmenuTrigger className="kc-action-item">工作区<span aria-hidden="true">›</span></Menu.SubmenuTrigger>
            <Menu.Portal><Menu.Positioner side="right" align="start" sideOffset={2} className="kc-menu-positioner">
              <Menu.Popup className="console-mode kc-action-popup" aria-label="工作区">
                <Menu.Item className="kc-action-item" onClick={() => { setSelectedId(workspaceId); setMessage(''); setManagerOpen(true) }}>工作区管理</Menu.Item>
              </Menu.Popup>
            </Menu.Positioner></Menu.Portal>
          </Menu.SubmenuRoot>
          <Menu.Item className="kc-action-item" onClick={() => openDialog({ type: 'unbuilt', name: '学习', reference: 'ATAS X 菜单 › 学习' })}>学习</Menu.Item>
        </Menu.Popup>
      </Menu.Positioner></Menu.Portal>
    </Menu.Root>

    <Dialog.Root open={managerOpen} onOpenChange={setManagerOpen}>
      <Dialog.Portal>
        <Dialog.Backdrop className="console-mode kc-dialog-backdrop" />
        <Dialog.Popup className="console-mode kc-dialog kc-manager">
          <header className="kc-dialog-head"><Dialog.Title>工作区</Dialog.Title><Dialog.Close className="kc-icon-button" aria-label="关闭工作区管理">×</Dialog.Close></header>
          <Dialog.Description className="kc-visually-hidden">管理本机工作区，导入或导出当前选择的工作区。</Dialog.Description>
          <div className="kc-manager-list" role="listbox" aria-label="本机工作区">
            {workspaces.map((item) => <button type="button" key={item.id} role="option" aria-selected={selected?.id === item.id} onClick={() => setSelectedId(item.id)} onDoubleClick={() => { onLoad(item.id); setManagerOpen(false) }}>{item.name}</button>)}
          </div>
          {message && <p className="kc-manager-message" role="status">{message}</p>}
          <footer className="kc-dialog-actions">
            <label className="kc-button kc-file-button">导入…<input type="file" accept="application/json,.json" onChange={(event) => { void importFromFile(event) }} /></label>
            <button type="button" className="kc-button" onClick={exportWorkspace} disabled={!selected}>导出…</button>
            <button type="button" className="kc-button" onClick={() => { const id = onCreate(); if (id) setSelectedId(id) }} disabled={workspaces.length >= MAX_WORKSPACES}>添加</button>
            <button type="button" className="kc-button" onClick={() => { if (selected) { onLoad(selected.id); setManagerOpen(false) } }} disabled={!selected}>加载</button>
            {archiveStatus === 'invalid'
              ? <button type="button" className="kc-button" onClick={controller.resetArchive}>重置存档</button>
              : <button type="button" className="kc-button is-primary" onClick={() => setMessage(controller.saveArchive() ? '已保存到本机' : '保存失败：本机存储不可用')}>保存</button>}
          </footer>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  </>
}
