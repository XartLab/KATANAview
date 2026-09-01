'use client'

import { useId, type ReactNode } from 'react'

type PanelDensity = 'default' | 'compact' | 'dense'

/**
 * Shared visual boundary for terminal panels.
 *
 * The shell owns only presentation semantics: heading/ARIA wiring, density,
 * drag boundaries, and optional display slots. Domain state and callbacks stay
 * with the panel that renders them.
 */
export function PanelShell({
  icon,
  title,
  hint,
  metadata,
  status,
  headerSlot,
  headerExtra,
  toolbar,
  onClose,
  children,
  bodyClassName,
  density = 'default',
}: {
  icon: string
  title: ReactNode
  hint?: ReactNode
  /** Display-only metadata such as the currently selected instrument. */
  metadata?: ReactNode
  /** Display-only source/status indicator. */
  status?: ReactNode
  /** Additional header content; rendered inside the non-drag boundary. */
  headerSlot?: ReactNode
  /** Legacy header slot retained for existing panel callers. */
  headerExtra?: ReactNode
  /** Optional toolbar row rendered before the panel body content. */
  toolbar?: ReactNode
  onClose?: () => void
  children: ReactNode
  bodyClassName?: string
  density?: PanelDensity
}) {
  const titleId = useId()
  const bodyClass = ['panel-body', bodyClassName, toolbar != null ? 'panel-body-with-toolbar' : '']
    .filter(Boolean)
    .join(' ')
  const panelClass = `panel panel-density-${density}`

  return (
    <section className={panelClass} role="region" aria-labelledby={titleId}>
      <header className="panel-header panel-drag-handle">
        <md-icon aria-hidden="true">{icon}</md-icon>
        <h2 id={titleId} className="md-typescale-label-large panel-title">
          {title}
        </h2>
        {metadata != null && <span className="panel-header-meta no-drag">{metadata}</span>}
        {status != null && (
          <span className="panel-header-status no-drag" role="status">
            {status}
          </span>
        )}
        {hint != null && (
          <span className="panel-header-hint md-typescale-label-small">{hint}</span>
        )}
        {headerSlot != null && <div className="panel-header-slot no-drag">{headerSlot}</div>}
        {headerExtra != null && <div className="panel-header-extra no-drag">{headerExtra}</div>}
        {onClose && (
          <button
            type="button"
            className="panel-close no-drag"
            aria-label="关闭面板"
            onClick={onClose}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <md-icon aria-hidden="true">close</md-icon>
          </button>
        )}
      </header>
      <div className={bodyClass}>
        {toolbar != null && (
          <div className="panel-toolbar no-drag" role="toolbar" aria-label="面板工具栏">
            {toolbar}
          </div>
        )}
        {children}
      </div>
    </section>
  )
}
