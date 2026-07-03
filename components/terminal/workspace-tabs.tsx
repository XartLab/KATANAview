'use client'

import { useEffect, useRef, useState } from 'react'
import type { Workspace } from './dashboard'
import { BLANK_TEMPLATE, WORKSPACE_TEMPLATES, type WorkspaceTemplate } from '@/lib/workspace-templates'

export function WorkspaceTabs({
  workspaces,
  activeId,
  onSwitch,
  onAdd,
  onClose,
  onRename,
}: {
  workspaces: Workspace[]
  activeId: string
  onSwitch: (id: string) => void
  onAdd: (template?: WorkspaceTemplate) => void
  onClose: (id: string) => void
  onRename: (id: string, name: string) => void
}) {
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (editingId) inputRef.current?.select()
  }, [editingId])

  useEffect(() => {
    if (!menuOpen) return
    function onDocClick(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false)
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    const timer = setTimeout(() => {
      document.addEventListener('mousedown', onDocClick)
      document.addEventListener('keydown', onKey)
    }, 0)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('mousedown', onDocClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])

  function pickTemplate(tpl: WorkspaceTemplate) {
    onAdd(tpl)
    setMenuOpen(false)
  }

  function startRename(ws: Workspace) {
    setEditingId(ws.id)
    setDraft(ws.name)
  }

  function commitRename() {
    if (editingId) {
      const name = draft.trim()
      if (name) onRename(editingId, name)
    }
    setEditingId(null)
  }

  return (
    <div className="workspace-tabs" role="tablist" aria-label="工作区">
      {workspaces.map((ws) => (
        <div
          key={ws.id}
          role="tab"
          aria-selected={ws.id === activeId}
          className={`workspace-tab${ws.id === activeId ? ' is-active' : ''}`}
          onClick={() => ws.id !== activeId && onSwitch(ws.id)}
          onDoubleClick={() => startRename(ws)}
        >
          {editingId === ws.id ? (
            <input
              ref={inputRef}
              autoFocus
              className="workspace-tab-input no-drag"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitRename()
                else if (e.key === 'Escape') setEditingId(null)
              }}
              onClick={(e) => e.stopPropagation()}
            />
          ) : (
            <span className="workspace-tab-label">{ws.name}</span>
          )}
          {workspaces.length > 1 && (
            <button
              type="button"
              className="workspace-tab-close no-drag"
              aria-label={`关闭 ${ws.name}`}
              onClick={(e) => {
                e.stopPropagation()
                onClose(ws.id)
              }}
            >
              <md-icon aria-hidden="true">close</md-icon>
            </button>
          )}
        </div>
      ))}
      <div className="ws-template-wrap" ref={menuRef}>
        <button
          type="button"
          className="workspace-tab-add"
          aria-label="新建工作区"
          title="新建工作区"
          onClick={() => setMenuOpen((v) => !v)}
        >
          <md-icon aria-hidden="true">add</md-icon>
        </button>
        {menuOpen && (
          <div className="ws-template-menu no-drag" role="menu" aria-label="新建工作区模板">
            <div className="ws-template-group-label">空白</div>
            <button
              type="button"
              className="ws-template-row"
              role="menuitem"
              onClick={() => pickTemplate(BLANK_TEMPLATE)}
            >
              <md-icon aria-hidden="true">{BLANK_TEMPLATE.icon}</md-icon>
              <span className="ws-template-row-main">
                <span className="ws-template-row-name">{BLANK_TEMPLATE.name}</span>
                <span className="ws-template-row-desc">{BLANK_TEMPLATE.desc}</span>
              </span>
            </button>
            <div className="ws-template-group-label">模板</div>
            {WORKSPACE_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                className="ws-template-row"
                role="menuitem"
                onClick={() => pickTemplate(tpl)}
              >
                <md-icon aria-hidden="true">{tpl.icon}</md-icon>
                <span className="ws-template-row-main">
                  <span className="ws-template-row-name">{tpl.name}</span>
                  <span className="ws-template-row-desc">{tpl.desc}</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
