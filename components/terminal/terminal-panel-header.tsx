'use client'

import { useId, type ReactNode } from 'react'

export type TerminalPanelHeaderProps = {
  icon: string
  title: ReactNode
  titleId?: string
  metadata?: ReactNode
  status?: ReactNode
  hint?: ReactNode
  headerSlot?: ReactNode
  headerExtra?: ReactNode
  onClose?: () => void
  tabs?: ReactNode
}

/**
 * KATANA-owned panel header. Third-party primitives stay below this boundary;
 * callers provide domain values while this component owns their stable order,
 * focus boundary, and accessible naming.
 */
export function TerminalPanelHeader({
  icon,
  title,
  titleId,
  metadata,
  status,
  hint,
  headerSlot,
  headerExtra,
  onClose,
  tabs,
}: TerminalPanelHeaderProps) {
  const generatedTitleId = useId()
  const resolvedTitleId = titleId ?? generatedTitleId

  return (
    <header className="panel-header panel-drag-handle">
      <div className="panel-header-main">
        <md-icon aria-hidden="true">{icon}</md-icon>
        <h2 id={resolvedTitleId} className="md-typescale-label-large panel-title">
          {title}
        </h2>
        {metadata != null && <span className="panel-header-meta no-drag">{metadata}</span>}
        {status != null && <span className="panel-header-status no-drag">{status}</span>}
        {hint != null && <span className="panel-header-hint md-typescale-label-small">{hint}</span>}
        {headerSlot != null && <div className="panel-header-slot no-drag">{headerSlot}</div>}
        {headerExtra != null && <div className="panel-header-extra no-drag">{headerExtra}</div>}
        {onClose && (
          <button
            type="button"
            className="panel-close no-drag"
            aria-label="关闭面板"
            onClick={onClose}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <md-icon aria-hidden="true">close</md-icon>
          </button>
        )}
      </div>
      {tabs != null && <div className="panel-header-tabs no-drag">{tabs}</div>}
    </header>
  )
}

export function TerminalPanelTabs({ children, label = '面板标签页' }: { children: ReactNode; label?: string }) {
  return (
    <nav className="pc-tabbar panel-drag-handle" role="tablist" aria-label={label}>
      {children}
    </nav>
  )
}
