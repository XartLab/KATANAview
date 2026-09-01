'use client'

import { useId, type ReactNode } from 'react'
import { TerminalPanelHeader } from './terminal-panel-header'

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
      <TerminalPanelHeader
        icon={icon}
        title={title}
        titleId={titleId}
        metadata={metadata}
        status={status}
        hint={hint}
        headerSlot={headerSlot}
        headerExtra={headerExtra}
        onClose={onClose}
      />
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
