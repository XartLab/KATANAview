'use client'

import type { MouseEvent, ReactNode } from 'react'

export function PanelShell({
  icon,
  title,
  hint,
  headerExtra,
  onClose,
  children,
  bodyClassName,
}: {
  icon: string
  title: ReactNode
  hint?: ReactNode
  headerExtra?: ReactNode
  onClose?: () => void
  children: ReactNode
  bodyClassName?: string
}) {
  return (
    <div className="panel">
      <header className="panel-header panel-drag-handle">
        <md-icon aria-hidden="true">{icon}</md-icon>
        <h2 className="md-typescale-label-large panel-title">{title}</h2>
        {hint != null && (
          <span className="panel-header-hint md-typescale-label-small">{hint}</span>
        )}
        {headerExtra}
        {onClose && (
          <button
            type="button"
            className="panel-close no-drag"
            aria-label="关闭面板"
            onClick={onClose}
            onMouseDown={(e: MouseEvent<HTMLButtonElement>) => e.stopPropagation()}
          >
            <md-icon aria-hidden="true">close</md-icon>
          </button>
        )}
      </header>
      <div className={`panel-body ${bodyClassName ?? ''}`}>{children}</div>
    </div>
  )
}
