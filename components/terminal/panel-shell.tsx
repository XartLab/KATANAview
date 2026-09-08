'use client'

import { useId, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useDockedPanelChrome } from './panel-chrome'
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
  const docked = useDockedPanelChrome()
  const bodyClass = ['panel-body', bodyClassName, toolbar != null ? 'panel-body-with-toolbar' : '']
    .filter(Boolean)
    .join(' ')
  const panelClass = `panel panel-density-${density}${docked ? ' panel-docked' : ''}`

  // 停靠态（tasks.md:28）：容器头已拥有图标/标题/关闭，这里只把面板独有的
  // metadata / status / hint / headerSlot / headerExtra 投递进那一行——一个字段都不丢，
  // 尤其是 D-001 要求恒可见的 fixture / 数据源徽章（status）。标题保留为无障碍名。
  if (docked) {
    return (
      <section className={panelClass} role="region" aria-labelledby={titleId}>
        <h2 id={titleId} className="panel-title-a11y">
          {title}
        </h2>
        {docked.slot != null &&
          createPortal(
            <>
              {metadata != null && <span className="panel-header-meta no-drag">{metadata}</span>}
              {status != null && <span className="panel-header-status no-drag">{status}</span>}
              {hint != null && (
                <span className="panel-header-hint md-typescale-label-small">{hint}</span>
              )}
              {headerSlot != null && <div className="panel-header-slot no-drag">{headerSlot}</div>}
              {headerExtra != null && (
                <div className="panel-header-extra no-drag">{headerExtra}</div>
              )}
            </>,
            docked.slot,
          )}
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
