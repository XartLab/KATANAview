'use client'

import { useEffect, useRef, useState } from 'react'
import type { Workspace } from './dashboard'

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
  onAdd: () => void
  onClose: (id: string) => void
  onRename: (id: string, name: string) => void
}) {
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (editingId) inputRef.current?.select()
  }, [editingId])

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
      <button
        type="button"
        className="workspace-tab-add"
        aria-label="新建工作区"
        title="新建工作区"
        onClick={onAdd}
      >
        <md-icon aria-hidden="true">add</md-icon>
      </button>
    </div>
  )
}
